import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { HandoffStatus, LiveChatAgentStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma';
import { RealtimeService } from '../realtime/realtime.service';
import {
  RegisterAgentDto,
  UpdateAgentStatusDto,
  UpdateAgentProfileDto,
  RequestHandoffDto,
  AcceptHandoffDto,
  TransferHandoffDto,
  ResolveHandoffDto,
  AgentSendMessageDto,
} from './dto';

interface LiveChatActorContext {
  userId: string;
  employeeId: string;
  companyId: string;
  roleCode?: string;
}

@Injectable()
export class LiveChatService {
  private readonly logger = new Logger(LiveChatService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtimeService: RealtimeService
  ) {}

  // ============================================
  // AGENT MANAGEMENT
  // ============================================

  async registerAgent(dto: RegisterAgentDto, actor: LiveChatActorContext) {
    const existing = await this.prisma.liveChatAgent.findUnique({
      where: { employeeId: actor.employeeId },
    });

    // Authorization: only an admin/manager may PROVISION a new live-chat agent.
    // A non-admin (bare EMPLOYEE) must never be able to self-register as an agent
    // — doing so would let them go ONLINE and drain the handoff queue, reading
    // other employees' private chatbot history (compensation/leave data). The
    // "explicit support-agent entitlement" is therefore an existing agent record
    // previously created by an admin (admin-approved allowlist). A non-admin may
    // only UPDATE their own pre-provisioned record, never create one.
    // (CWE-862 Missing Authorization / CWE-639 — OWASP A01:2021.)
    this.assertCanProvisionAgent(actor, existing !== null);

    if (existing) {
      return this.prisma.liveChatAgent.update({
        where: { id: existing.id },
        data: {
          maxConcurrentChats: dto.maxConcurrentChats ?? existing.maxConcurrentChats,
          departments: dto.departments ?? existing.departments,
          skills: dto.skills ?? existing.skills,
        },
        include: { employee: { select: { firstName: true, lastName: true } } },
      });
    }

    return this.prisma.liveChatAgent.create({
      data: {
        employeeId: actor.employeeId,
        companyId: actor.companyId,
        maxConcurrentChats: dto.maxConcurrentChats ?? 5,
        departments: dto.departments ?? [],
        skills: dto.skills ?? [],
        status: 'OFFLINE',
      },
      include: { employee: { select: { firstName: true, lastName: true } } },
    });
  }

  async updateAgentStatus(dto: UpdateAgentStatusDto, actor: LiveChatActorContext) {
    const agent = await this.findAgentOrThrow(actor.employeeId);

    const updated = await this.prisma.liveChatAgent.update({
      where: { id: agent.id },
      data: {
        status: dto.status,
        lastActiveAt: new Date(),
      },
      include: { employee: { select: { firstName: true, lastName: true, userId: true } } },
    });

    // Notify company about agent availability change
    this.realtimeService.emitToCompany(actor.companyId, 'livechat:agent-status', {
      agentEmployeeId: actor.employeeId,
      status: dto.status,
      timestamp: new Date().toISOString(),
    });

    // If coming online, auto-assign any pending handoffs
    if (dto.status === 'ONLINE') {
      await this.autoAssignPendingHandoffs(actor.companyId);
    }

    return updated;
  }

  async updateAgentProfile(dto: UpdateAgentProfileDto, actor: LiveChatActorContext) {
    const agent = await this.findAgentOrThrow(actor.employeeId);

    return this.prisma.liveChatAgent.update({
      where: { id: agent.id },
      data: {
        ...(dto.maxConcurrentChats !== undefined && { maxConcurrentChats: dto.maxConcurrentChats }),
        ...(dto.departments !== undefined && { departments: dto.departments }),
        ...(dto.skills !== undefined && { skills: dto.skills }),
      },
      include: { employee: { select: { firstName: true, lastName: true } } },
    });
  }

  async getAgentProfile(actor: LiveChatActorContext) {
    return this.prisma.liveChatAgent.findUnique({
      where: { employeeId: actor.employeeId },
      include: { employee: { select: { firstName: true, lastName: true } } },
    });
  }

  async listAgents(companyId: string, actor: LiveChatActorContext) {
    this.assertAdmin(actor);

    return this.prisma.liveChatAgent.findMany({
      where: { companyId },
      include: {
        employee: {
          select: { firstName: true, lastName: true, employeeCode: true, userId: true },
        },
      },
      orderBy: { status: 'asc' },
    });
  }

  async getOnlineAgents(actor: LiveChatActorContext) {
    // LiveChatAgent is not auto-scoped by the tenant middleware, so derive the
    // company strictly from the caller's JWT-bound context — it must never be
    // caller-controlled. This keeps the roster self-scoped even if a future
    // caller were to pass an arbitrary companyId.
    return this.prisma.liveChatAgent.findMany({
      where: {
        companyId: actor.companyId,
        status: { in: ['ONLINE', 'BUSY'] },
      },
      include: {
        employee: { select: { firstName: true, lastName: true } },
      },
    });
  }

  // ============================================
  // HANDOFF REQUEST (User or Bot triggers)
  // ============================================

  async requestHandoff(
    dto: RequestHandoffDto,
    actor: LiveChatActorContext,
    triggerType: string = 'user_request',
    triggerIntent?: string,
    botConfidence?: number
  ) {
    // Find the conversation
    const conversation = await this.prisma.chatbotConversation.findUnique({
      where: { sessionId: dto.sessionId },
      include: { messages: { orderBy: { timestamp: 'desc' }, take: 1 } },
    });

    if (!conversation) {
      throw new NotFoundException('Conversation not found');
    }

    // Verify ownership
    if (conversation.employeeId !== actor.employeeId) {
      throw new ForbiddenException('You can only request handoff for your own conversations');
    }

    // Check if already handed off
    if (
      conversation.handoffStatus &&
      !['RESOLVED', 'ABANDONED'].includes(conversation.handoffStatus)
    ) {
      throw new BadRequestException('This conversation already has an active handoff');
    }

    // Determine priority
    const priority = this.calculatePriority(triggerType, triggerIntent);

    // Create handoff record
    const handoff = await this.prisma.chatbotHandoff.create({
      data: {
        conversationId: conversation.id,
        status: 'PENDING',
        priority,
        reason: dto.reason ?? 'User requested human agent',
        triggerType,
        triggerIntent: triggerIntent as any,
        botConfidence: botConfidence != null ? new Prisma.Decimal(botConfidence) : null,
      },
    });

    // Update conversation state
    await this.prisma.chatbotConversation.update({
      where: { id: conversation.id },
      data: { handoffStatus: 'PENDING' },
    });

    // Save system message in conversation
    await this.prisma.chatbotMessage.create({
      data: {
        conversationId: conversation.id,
        role: 'system',
        content: 'You have been connected to the queue for a live agent. Please wait...',
        intent: 'HUMAN_HANDOFF',
        metadata: { type: 'handoff_requested', handoffId: handoff.id },
      },
    });

    // Notify user via WebSocket
    this.realtimeService.emitToUser(actor.userId, 'livechat:handoff-queued', {
      sessionId: dto.sessionId,
      handoffId: handoff.id,
      position: await this.getQueuePosition(handoff.id, conversation.companyId),
      timestamp: new Date().toISOString(),
    });

    // Notify available agents
    await this.notifyAvailableAgents(conversation.companyId, handoff.id, dto.sessionId);

    // Try auto-assign
    await this.autoAssignHandoff(handoff.id, conversation.companyId);

    return {
      handoffId: handoff.id,
      status: handoff.status,
      message: 'Your request has been queued. A live agent will be with you shortly.',
      queuePosition: await this.getQueuePosition(handoff.id, conversation.companyId),
    };
  }

  /**
   * Called by chatbot service when auto-handoff is triggered
   */
  async createAutoHandoff(
    conversationId: string,
    employeeId: string,
    companyId: string,
    userId: string,
    triggerType: string,
    triggerIntent?: string,
    botConfidence?: number,
    reason?: string
  ) {
    const conversation = await this.prisma.chatbotConversation.findUnique({
      where: { id: conversationId },
    });

    if (!conversation) return null;

    if (
      conversation.handoffStatus &&
      !['RESOLVED', 'ABANDONED'].includes(conversation.handoffStatus)
    ) {
      return null; // Already has active handoff
    }

    const priority = this.calculatePriority(triggerType, triggerIntent);

    const handoff = await this.prisma.chatbotHandoff.create({
      data: {
        conversationId,
        status: 'PENDING',
        priority,
        reason: reason ?? `Auto-escalation: ${triggerType}`,
        triggerType,
        triggerIntent: triggerIntent as any,
        botConfidence: botConfidence != null ? new Prisma.Decimal(botConfidence) : null,
      },
    });

    await this.prisma.chatbotConversation.update({
      where: { id: conversationId },
      data: { handoffStatus: 'PENDING' },
    });

    await this.prisma.chatbotMessage.create({
      data: {
        conversationId,
        role: 'system',
        content:
          "I'm connecting you with a live agent who can better assist you. Please hold on...",
        intent: 'HUMAN_HANDOFF',
        metadata: { type: 'auto_handoff', handoffId: handoff.id, triggerType },
      },
    });

    this.realtimeService.emitToUser(userId, 'livechat:handoff-queued', {
      sessionId: conversation.sessionId,
      handoffId: handoff.id,
      position: await this.getQueuePosition(handoff.id, companyId),
      timestamp: new Date().toISOString(),
    });

    await this.notifyAvailableAgents(companyId, handoff.id, conversation.sessionId);
    await this.autoAssignHandoff(handoff.id, companyId);

    return handoff;
  }

  // ============================================
  // AGENT ACCEPTS HANDOFF
  // ============================================

  async acceptHandoff(dto: AcceptHandoffDto, actor: LiveChatActorContext) {
    const agent = await this.findAgentOrThrow(actor.employeeId);

    if (agent.status === 'OFFLINE') {
      throw new BadRequestException('You must be online to accept chats');
    }

    if (agent.activeChats >= agent.maxConcurrentChats) {
      throw new BadRequestException('You have reached your maximum concurrent chat limit');
    }

    const handoff = await this.prisma.chatbotHandoff.findUnique({
      where: { id: dto.handoffId },
      include: { conversation: true },
    });

    if (!handoff) {
      throw new NotFoundException('Handoff request not found');
    }

    // ChatbotHandoff/ChatbotMessage have no companyId of their own; enforce tenant
    // isolation via the owning conversation so an agent cannot operate on another
    // company's handoff (treated as not-found to avoid existence leakage).
    this.assertHandoffInTenant(handoff.conversation?.companyId, actor.companyId);

    if (!['PENDING', 'QUEUED', 'ASSIGNED'].includes(handoff.status)) {
      throw new BadRequestException(`Cannot accept handoff in status: ${handoff.status}`);
    }

    // If assigned to someone else, check
    if (
      handoff.status === 'ASSIGNED' &&
      handoff.assignedAgentId &&
      handoff.assignedAgentId !== actor.employeeId
    ) {
      throw new BadRequestException('This handoff is assigned to another agent');
    }

    const now = new Date();

    // Atomically claim the handoff and a capacity slot so two agents cannot
    // both accept the same PENDING/QUEUED/ASSIGNED handoff (double-assignment)
    // and so activeChats cannot exceed maxConcurrentChats under concurrency.
    // The conditional updateMany guards (status / activeChats in WHERE) ensure
    // only one concurrent caller wins; otherwise the transaction throws and the
    // loser sees a clear error instead of silently corrupting counters.
    const updatedHandoff = await this.prisma.$transaction(async tx => {
      // Claim the handoff: only succeeds if it is still in a claimable status.
      const claim = await tx.chatbotHandoff.updateMany({
        where: {
          id: handoff.id,
          status: { in: ['PENDING', 'QUEUED', 'ASSIGNED'] },
        },
        data: {
          status: 'ACTIVE',
          assignedAgentId: actor.employeeId,
          assignedAt: handoff.assignedAt ?? now,
          acceptedAt: now,
        },
      });

      if (claim.count !== 1) {
        throw new BadRequestException('This handoff has already been accepted by another agent');
      }

      // Claim a capacity slot atomically (only if still below max).
      const slot = await tx.liveChatAgent.updateMany({
        where: {
          id: agent.id,
          activeChats: { lt: agent.maxConcurrentChats },
        },
        data: {
          activeChats: { increment: 1 },
          lastActiveAt: now,
        },
      });

      if (slot.count !== 1) {
        // No free slot under concurrency — abort so the handoff claim rolls back.
        throw new BadRequestException('You have reached your maximum concurrent chat limit');
      }

      // Flip to BUSY if this fills the agent (re-read to use the committed count).
      const refreshedAgent = await tx.liveChatAgent.findUnique({ where: { id: agent.id } });
      if (
        refreshedAgent &&
        refreshedAgent.status !== 'BUSY' &&
        refreshedAgent.activeChats >= refreshedAgent.maxConcurrentChats
      ) {
        await tx.liveChatAgent.update({
          where: { id: agent.id },
          data: { status: 'BUSY' },
        });
      }

      // Update conversation
      await tx.chatbotConversation.update({
        where: { id: handoff.conversationId },
        data: {
          handoffStatus: 'ACTIVE',
          currentAgentId: actor.employeeId,
        },
      });

      return tx.chatbotHandoff.findUniqueOrThrow({
        where: { id: handoff.id },
        include: {
          conversation: {
            include: {
              messages: { orderBy: { timestamp: 'asc' } },
              employee: { select: { firstName: true, lastName: true, userId: true } },
            },
          },
          assignedAgent: { select: { firstName: true, lastName: true } },
        },
      });
    });

    // System message
    await this.prisma.chatbotMessage.create({
      data: {
        conversationId: handoff.conversationId,
        role: 'system',
        content: `You are now connected with ${updatedHandoff.assignedAgent?.firstName ?? 'an agent'}. How can they help you?`,
        metadata: { type: 'agent_connected', agentEmployeeId: actor.employeeId },
      },
    });

    // Notify user that agent has joined
    const userUserId = updatedHandoff.conversation.employee?.userId;
    if (userUserId) {
      this.realtimeService.emitToUser(userUserId, 'livechat:agent-connected', {
        sessionId: updatedHandoff.conversation.sessionId,
        handoffId: handoff.id,
        agentName: `${updatedHandoff.assignedAgent?.firstName ?? 'Agent'}`,
        timestamp: now.toISOString(),
      });
    }

    return {
      handoff: updatedHandoff,
      conversationHistory: updatedHandoff.conversation.messages,
    };
  }

  // ============================================
  // AGENT SENDS MESSAGE
  // ============================================

  async agentSendMessage(handoffId: string, dto: AgentSendMessageDto, actor: LiveChatActorContext) {
    const handoff = await this.prisma.chatbotHandoff.findUnique({
      where: { id: handoffId },
      include: {
        conversation: {
          include: {
            employee: { select: { userId: true, firstName: true } },
          },
        },
      },
    });

    if (!handoff) throw new NotFoundException('Handoff not found');
    this.assertHandoffInTenant(handoff.conversation?.companyId, actor.companyId);
    if (handoff.status !== 'ACTIVE') {
      throw new BadRequestException('This handoff is not active');
    }
    if (handoff.assignedAgentId !== actor.employeeId) {
      throw new ForbiddenException('You are not the assigned agent for this handoff');
    }

    // Save agent message
    const message = await this.prisma.chatbotMessage.create({
      data: {
        conversationId: handoff.conversationId,
        role: dto.isInternalNote ? 'internal_note' : 'agent',
        content: dto.content,
        metadata: {
          agentEmployeeId: actor.employeeId,
          handoffId,
          isInternalNote: dto.isInternalNote ?? false,
        },
      },
    });

    // Send to user via WebSocket (unless internal note)
    if (!dto.isInternalNote) {
      const userUserId = handoff.conversation.employee?.userId;
      if (userUserId) {
        this.realtimeService.emitToUser(userUserId, 'livechat:message', {
          sessionId: handoff.conversation.sessionId,
          handoffId,
          messageId: message.id,
          role: 'agent',
          content: dto.content,
          timestamp: message.timestamp.toISOString(),
        });
      }
    }

    // Update agent last active
    await this.prisma.liveChatAgent.update({
      where: { employeeId: actor.employeeId },
      data: { lastActiveAt: new Date() },
    });

    return message;
  }

  /**
   * User sends message during live chat (called from chatbot service)
   */
  async userSendMessage(conversationId: string, content: string, userId: string) {
    const conversation = await this.prisma.chatbotConversation.findUnique({
      where: { id: conversationId },
      include: {
        handoffs: {
          where: { status: 'ACTIVE' },
          take: 1,
          include: {
            assignedAgent: { select: { userId: true } },
          },
        },
      },
    });

    if (!conversation || conversation.handoffStatus !== 'ACTIVE') return false;

    const activeHandoff = conversation.handoffs[0];
    if (!activeHandoff?.assignedAgent?.userId) return false;

    // Forward to agent via WebSocket
    this.realtimeService.emitToUser(activeHandoff.assignedAgent.userId, 'livechat:message', {
      sessionId: conversation.sessionId,
      handoffId: activeHandoff.id,
      role: 'user',
      content,
      timestamp: new Date().toISOString(),
    });

    return true;
  }

  // ============================================
  // TRANSFER HANDOFF
  // ============================================

  async transferHandoff(handoffId: string, dto: TransferHandoffDto, actor: LiveChatActorContext) {
    const handoff = await this.prisma.chatbotHandoff.findUnique({
      where: { id: handoffId },
      include: {
        conversation: {
          include: { employee: { select: { userId: true } } },
        },
        assignedAgent: { select: { firstName: true, lastName: true } },
      },
    });

    if (!handoff) throw new NotFoundException('Handoff not found');
    this.assertHandoffInTenant(handoff.conversation?.companyId, actor.companyId);
    if (handoff.status !== 'ACTIVE') {
      throw new BadRequestException('Can only transfer active handoffs');
    }
    if (handoff.assignedAgentId !== actor.employeeId) {
      throw new ForbiddenException('You are not the assigned agent');
    }

    // Validate target agent
    const targetAgent = await this.prisma.liveChatAgent.findUnique({
      where: { employeeId: dto.targetAgentEmployeeId },
      include: { employee: { select: { firstName: true, lastName: true, userId: true } } },
    });

    // Tenant scoping: LiveChatAgent has no DB RLS policy and is not in
    // MULTI_TENANT_MODELS, so we must explicitly assert the target agent
    // belongs to the actor's company. Treat a foreign-tenant agent as
    // not-found so we do not leak its existence.
    if (!targetAgent || targetAgent.companyId !== actor.companyId) {
      throw new NotFoundException('Target agent not found');
    }
    if (targetAgent.status === 'OFFLINE') {
      throw new BadRequestException('Target agent is offline');
    }
    if (targetAgent.activeChats >= targetAgent.maxConcurrentChats) {
      throw new BadRequestException('Target agent is at capacity');
    }

    const now = new Date();

    // Mark current handoff as transferred
    await this.prisma.chatbotHandoff.update({
      where: { id: handoffId },
      data: { status: 'TRANSFERRED', resolvedAt: now },
    });

    // Create new handoff for target agent
    const newHandoff = await this.prisma.chatbotHandoff.create({
      data: {
        conversationId: handoff.conversationId,
        status: 'ACTIVE',
        priority: handoff.priority,
        reason: dto.reason ?? `Transferred from ${handoff.assignedAgent?.firstName ?? 'agent'}`,
        triggerType: 'transfer',
        assignedAgentId: dto.targetAgentEmployeeId,
        assignedAt: now,
        acceptedAt: now,
        transferredFromHandoffId: handoffId,
      },
    });

    // Update conversation
    await this.prisma.chatbotConversation.update({
      where: { id: handoff.conversationId },
      data: { currentAgentId: dto.targetAgentEmployeeId },
    });

    // Decrement old agent, increment new agent.
    // Freeing a slot on the transferring agent must re-evaluate BUSY -> ONLINE
    // (mirrors resolveHandoff/abandonHandoff) so auto-assignment can route new
    // chats to them again instead of leaving them stranded in BUSY.
    //
    // Do the slot accounting atomically with conditional updateMany guards so
    // concurrent transfer/resolve/abandon events on the same agent cannot
    // under/over-count activeChats (mirrors the acceptHandoff hardening):
    //   - decrement only WHERE activeChats > 0
    //   - increment the target only WHERE activeChats < maxConcurrentChats
    // then recompute status from the committed counts.
    const oldAgent = await this.prisma.liveChatAgent.findUnique({
      where: { employeeId: actor.employeeId },
    });
    await this.prisma.$transaction(async tx => {
      if (oldAgent) {
        await tx.liveChatAgent.updateMany({
          where: { id: oldAgent.id, activeChats: { gt: 0 } },
          data: { activeChats: { decrement: 1 }, lastActiveAt: now },
        });
        const refreshedOld = await tx.liveChatAgent.findUnique({ where: { id: oldAgent.id } });
        if (
          refreshedOld &&
          refreshedOld.status === 'BUSY' &&
          refreshedOld.activeChats < refreshedOld.maxConcurrentChats
        ) {
          await tx.liveChatAgent.update({
            where: { id: oldAgent.id },
            data: { status: 'ONLINE' },
          });
        }
      }

      await tx.liveChatAgent.updateMany({
        where: { id: targetAgent.id, activeChats: { lt: targetAgent.maxConcurrentChats } },
        data: { activeChats: { increment: 1 }, lastActiveAt: now },
      });
      const refreshedTarget = await tx.liveChatAgent.findUnique({ where: { id: targetAgent.id } });
      if (
        refreshedTarget &&
        refreshedTarget.status !== 'BUSY' &&
        refreshedTarget.activeChats >= refreshedTarget.maxConcurrentChats
      ) {
        await tx.liveChatAgent.update({
          where: { id: targetAgent.id },
          data: { status: 'BUSY' },
        });
      }
    });

    // System message
    await this.prisma.chatbotMessage.create({
      data: {
        conversationId: handoff.conversationId,
        role: 'system',
        content: `You have been transferred to ${targetAgent.employee.firstName}. They will continue assisting you.`,
        metadata: {
          type: 'transfer',
          fromAgentEmployeeId: actor.employeeId,
          toAgentEmployeeId: dto.targetAgentEmployeeId,
          newHandoffId: newHandoff.id,
        },
      },
    });

    // Notify user
    const userUserId = handoff.conversation.employee?.userId;
    if (userUserId) {
      this.realtimeService.emitToUser(userUserId, 'livechat:transferred', {
        sessionId: handoff.conversation.sessionId,
        newHandoffId: newHandoff.id,
        agentName: targetAgent.employee.firstName,
        timestamp: now.toISOString(),
      });
    }

    // Notify target agent
    if (targetAgent.employee.userId) {
      this.realtimeService.emitToUser(targetAgent.employee.userId, 'livechat:handoff-assigned', {
        handoffId: newHandoff.id,
        sessionId: handoff.conversation.sessionId,
        transferred: true,
        timestamp: now.toISOString(),
      });
    }

    return { newHandoffId: newHandoff.id, status: 'ACTIVE' };
  }

  // ============================================
  // RESOLVE HANDOFF
  // ============================================

  async resolveHandoff(handoffId: string, dto: ResolveHandoffDto, actor: LiveChatActorContext) {
    const handoff = await this.prisma.chatbotHandoff.findUnique({
      where: { id: handoffId },
      include: {
        conversation: {
          include: { employee: { select: { userId: true } } },
        },
      },
    });

    if (!handoff) throw new NotFoundException('Handoff not found');
    this.assertHandoffInTenant(handoff.conversation?.companyId, actor.companyId);
    if (handoff.status !== 'ACTIVE') {
      throw new BadRequestException('Can only resolve active handoffs');
    }
    if (handoff.assignedAgentId !== actor.employeeId) {
      throw new ForbiddenException('You are not the assigned agent');
    }

    const now = new Date();

    // Update handoff
    await this.prisma.chatbotHandoff.update({
      where: { id: handoffId },
      data: {
        status: 'RESOLVED',
        resolvedAt: now,
        resolutionNotes: dto.resolutionNotes,
      },
    });

    // Update conversation
    await this.prisma.chatbotConversation.update({
      where: { id: handoff.conversationId },
      data: {
        handoffStatus: 'RESOLVED',
        currentAgentId: null,
        ...(dto.returnToBot ? {} : { endedAt: now }),
      },
    });

    // Decrement agent active chats atomically with a conditional updateMany
    // guard (WHERE activeChats > 0) so concurrent resolve/transfer/abandon
    // events on the same agent cannot under-count, then recompute BUSY -> ONLINE
    // from the committed count (mirrors the acceptHandoff hardening).
    const agent = await this.prisma.liveChatAgent.findUnique({
      where: { employeeId: actor.employeeId },
    });
    if (agent) {
      await this.prisma.$transaction(async tx => {
        await tx.liveChatAgent.updateMany({
          where: { id: agent.id, activeChats: { gt: 0 } },
          data: { activeChats: { decrement: 1 }, lastActiveAt: now },
        });
        const refreshed = await tx.liveChatAgent.findUnique({ where: { id: agent.id } });
        if (
          refreshed &&
          refreshed.status === 'BUSY' &&
          refreshed.activeChats < refreshed.maxConcurrentChats
        ) {
          await tx.liveChatAgent.update({
            where: { id: agent.id },
            data: { status: 'ONLINE' },
          });
        }
      });
    }

    // System message
    const systemMessage = dto.returnToBot
      ? 'The live agent has resolved your query. You can continue chatting with the assistant.'
      : 'The live agent has resolved your query. This conversation has ended.';

    await this.prisma.chatbotMessage.create({
      data: {
        conversationId: handoff.conversationId,
        role: 'system',
        content: systemMessage,
        metadata: {
          type: 'handoff_resolved',
          handoffId,
          resolutionNotes: dto.resolutionNotes,
          returnToBot: dto.returnToBot ?? false,
        },
      },
    });

    // Notify user
    const userUserId = handoff.conversation.employee?.userId;
    if (userUserId) {
      this.realtimeService.emitToUser(userUserId, 'livechat:resolved', {
        sessionId: handoff.conversation.sessionId,
        handoffId,
        returnToBot: dto.returnToBot ?? false,
        timestamp: now.toISOString(),
      });
    }

    return { status: 'RESOLVED', returnToBot: dto.returnToBot ?? false };
  }

  // ============================================
  // AGENT QUEUE & DASHBOARD
  // ============================================

  async getAgentQueue(actor: LiveChatActorContext) {
    const agent = await this.findAgentOrThrow(actor.employeeId);

    // Get active handoffs assigned to this agent
    const activeHandoffs = await this.prisma.chatbotHandoff.findMany({
      where: {
        assignedAgentId: actor.employeeId,
        status: 'ACTIVE',
      },
      include: {
        conversation: {
          include: {
            employee: {
              select: { firstName: true, lastName: true, employeeCode: true },
            },
            messages: { orderBy: { timestamp: 'desc' }, take: 1 },
          },
        },
      },
      orderBy: { acceptedAt: 'asc' },
    });

    // Get pending handoffs in the company queue
    const pendingHandoffs = await this.prisma.chatbotHandoff.findMany({
      where: {
        status: { in: ['PENDING', 'QUEUED'] },
        conversation: { companyId: actor.companyId },
      },
      include: {
        conversation: {
          include: {
            employee: {
              select: { firstName: true, lastName: true, employeeCode: true },
            },
            messages: { orderBy: { timestamp: 'desc' }, take: 1 },
          },
        },
      },
      orderBy: [{ priority: 'desc' }, { queuedAt: 'asc' }],
    });

    return {
      agent: {
        status: agent.status,
        activeChats: agent.activeChats,
        maxConcurrentChats: agent.maxConcurrentChats,
      },
      activeConversations: activeHandoffs.map(h => ({
        handoffId: h.id,
        sessionId: h.conversation.sessionId,
        employee: h.conversation.employee,
        lastMessage: h.conversation.messages[0] ?? null,
        acceptedAt: h.acceptedAt,
        reason: h.reason,
      })),
      pendingQueue: pendingHandoffs.map(h => ({
        handoffId: h.id,
        sessionId: h.conversation.sessionId,
        employee: h.conversation.employee,
        lastMessage: h.conversation.messages[0] ?? null,
        queuedAt: h.queuedAt,
        priority: h.priority,
        reason: h.reason,
        triggerType: h.triggerType,
      })),
    };
  }

  async getHandoffDetails(handoffId: string, actor: LiveChatActorContext) {
    const handoff = await this.prisma.chatbotHandoff.findUnique({
      where: { id: handoffId },
      include: {
        conversation: {
          include: {
            employee: {
              select: {
                firstName: true,
                lastName: true,
                employeeCode: true,
                department: { select: { name: true } },
              },
            },
            messages: { orderBy: { timestamp: 'asc' } },
          },
        },
        assignedAgent: { select: { firstName: true, lastName: true } },
      },
    });

    if (!handoff) throw new NotFoundException('Handoff not found');

    // Enforce tenant isolation first: an admin/agent of another company must not
    // be able to read this handoff (ChatbotHandoff has no companyId of its own).
    // This also gates the isAdmin branch below to the actor's own company.
    this.assertHandoffInTenant(handoff.conversation?.companyId, actor.companyId);

    // Verify access: assigned agent, admin, or conversation owner
    const isAgent = handoff.assignedAgentId === actor.employeeId;
    const isOwner = handoff.conversation.employeeId === actor.employeeId;
    const isAdmin = this.isAdminRole(actor.roleCode);

    if (!isAgent && !isOwner && !isAdmin) {
      throw new ForbiddenException('Access denied');
    }

    return handoff;
  }

  async getLiveChatStats(companyId: string, actor: LiveChatActorContext) {
    this.assertAdmin(actor);

    const [
      totalAgents,
      onlineAgents,
      activeHandoffs,
      pendingHandoffs,
      resolvedToday,
      avgResolutionTime,
    ] = await Promise.all([
      this.prisma.liveChatAgent.count({ where: { companyId } }),
      this.prisma.liveChatAgent.count({
        where: { companyId, status: { in: ['ONLINE', 'BUSY'] } },
      }),
      this.prisma.chatbotHandoff.count({
        where: { status: 'ACTIVE', conversation: { companyId } },
      }),
      this.prisma.chatbotHandoff.count({
        where: { status: { in: ['PENDING', 'QUEUED'] }, conversation: { companyId } },
      }),
      this.prisma.chatbotHandoff.count({
        where: {
          status: 'RESOLVED',
          resolvedAt: { gte: new Date(new Date().setHours(0, 0, 0, 0)) },
          conversation: { companyId },
        },
      }),
      this.prisma.chatbotHandoff.findMany({
        where: {
          status: 'RESOLVED',
          resolvedAt: { not: null },
          acceptedAt: { not: null },
          conversation: { companyId },
        },
        select: { acceptedAt: true, resolvedAt: true },
        take: 100,
        orderBy: { resolvedAt: 'desc' },
      }),
    ]);

    // Calculate average resolution time in minutes
    let avgMinutes = 0;
    if (avgResolutionTime.length > 0) {
      const totalMs = avgResolutionTime.reduce((sum, h) => {
        if (h.resolvedAt && h.acceptedAt) {
          return sum + (h.resolvedAt.getTime() - h.acceptedAt.getTime());
        }
        return sum;
      }, 0);
      avgMinutes = Math.round(totalMs / avgResolutionTime.length / 60000);
    }

    return {
      totalAgents,
      onlineAgents,
      activeHandoffs,
      pendingHandoffs,
      resolvedToday,
      avgResolutionTimeMinutes: avgMinutes,
    };
  }

  // ============================================
  // ABANDON HANDOFF (user leaves)
  // ============================================

  async abandonHandoff(sessionId: string, actor: LiveChatActorContext) {
    const conversation = await this.prisma.chatbotConversation.findUnique({
      where: { sessionId },
      include: {
        handoffs: {
          where: { status: { in: ['PENDING', 'QUEUED', 'ASSIGNED', 'ACTIVE'] } },
          take: 1,
        },
      },
    });

    if (!conversation) throw new NotFoundException('Conversation not found');
    // Tenant isolation: the conversation owns the companyId; reject cross-tenant
    // sessions as not-found before any ownership check.
    this.assertHandoffInTenant(conversation.companyId, actor.companyId);
    if (conversation.employeeId !== actor.employeeId) {
      throw new ForbiddenException('Not your conversation');
    }

    const activeHandoff = conversation.handoffs[0];
    if (!activeHandoff) {
      throw new BadRequestException('No active handoff to abandon');
    }

    await this.prisma.chatbotHandoff.update({
      where: { id: activeHandoff.id },
      data: { status: 'ABANDONED', resolvedAt: new Date() },
    });

    await this.prisma.chatbotConversation.update({
      where: { id: conversation.id },
      data: { handoffStatus: 'ABANDONED', currentAgentId: null },
    });

    // Decrement agent active chats if assigned. Use a conditional updateMany
    // guard (WHERE activeChats > 0) inside a transaction so concurrent
    // resolve/transfer/abandon events on the same agent cannot under-count,
    // then recompute BUSY -> ONLINE from the committed count.
    if (activeHandoff.assignedAgentId && activeHandoff.status === 'ACTIVE') {
      const agent = await this.prisma.liveChatAgent.findUnique({
        where: { employeeId: activeHandoff.assignedAgentId },
      });
      if (agent) {
        await this.prisma.$transaction(async tx => {
          await tx.liveChatAgent.updateMany({
            where: { id: agent.id, activeChats: { gt: 0 } },
            data: { activeChats: { decrement: 1 } },
          });
          const refreshed = await tx.liveChatAgent.findUnique({ where: { id: agent.id } });
          if (
            refreshed &&
            refreshed.status === 'BUSY' &&
            refreshed.activeChats < refreshed.maxConcurrentChats
          ) {
            await tx.liveChatAgent.update({
              where: { id: agent.id },
              data: { status: 'ONLINE' },
            });
          }
        });
      }

      // Notify agent
      const agentEmployee = await this.prisma.employee.findUnique({
        where: { id: activeHandoff.assignedAgentId },
        select: { userId: true },
      });
      if (agentEmployee?.userId) {
        this.realtimeService.emitToUser(agentEmployee.userId, 'livechat:abandoned', {
          handoffId: activeHandoff.id,
          sessionId,
          timestamp: new Date().toISOString(),
        });
      }
    }

    return { status: 'ABANDONED' };
  }

  // ============================================
  // PRIVATE HELPERS
  // ============================================

  /**
   * Enforce tenant isolation for handoff/conversation-scoped operations.
   * ChatbotHandoff and ChatbotMessage carry no companyId of their own — the
   * owning ChatbotConversation does — so callers must pass the conversation's
   * companyId here. A mismatch (or a missing conversation company) is surfaced
   * as NotFound to avoid leaking the existence of another tenant's handoff.
   */
  private assertHandoffInTenant(
    conversationCompanyId: string | null | undefined,
    actorCompanyId: string
  ) {
    if (!conversationCompanyId || conversationCompanyId !== actorCompanyId) {
      throw new NotFoundException('Handoff not found');
    }
  }

  private async findAgentOrThrow(employeeId: string) {
    const agent = await this.prisma.liveChatAgent.findUnique({
      where: { employeeId },
    });
    if (!agent) {
      throw new NotFoundException('You are not registered as a live chat agent');
    }
    return agent;
  }

  private calculatePriority(triggerType: string, triggerIntent?: string): number {
    let priority = 0;
    if (triggerType === 'low_confidence') priority = 1;
    if (triggerType === 'intent_escalation') priority = 2;
    if (triggerType === 'user_request') priority = 3;
    if (triggerIntent === 'HELPDESK_REQUEST') priority = Math.max(priority, 2);
    return priority;
  }

  private async autoAssignHandoff(handoffId: string, companyId: string) {
    const handoff = await this.prisma.chatbotHandoff.findUnique({
      where: { id: handoffId },
    });

    if (!handoff || handoff.status !== 'PENDING') return;

    // Find available agent with least active chats (who has capacity)
    const agents = await this.prisma.liveChatAgent.findMany({
      where: { companyId, status: 'ONLINE' },
      include: { employee: { select: { userId: true } } },
      orderBy: { activeChats: 'asc' },
    });

    const agent = agents.find(a => a.activeChats < a.maxConcurrentChats);
    if (!agent) return; // No available agents — stays in queue

    await this.prisma.chatbotHandoff.update({
      where: { id: handoffId },
      data: {
        status: 'ASSIGNED',
        assignedAgentId: agent.employeeId,
        assignedAt: new Date(),
      },
    });

    await this.prisma.chatbotConversation.update({
      where: { id: handoff.conversationId },
      data: { handoffStatus: 'ASSIGNED' },
    });

    // Notify the assigned agent
    if (agent.employee.userId) {
      this.realtimeService.emitToUser(agent.employee.userId, 'livechat:handoff-assigned', {
        handoffId,
        timestamp: new Date().toISOString(),
      });
    }
  }

  private async autoAssignPendingHandoffs(companyId: string) {
    const pendingHandoffs = await this.prisma.chatbotHandoff.findMany({
      where: {
        status: { in: ['PENDING', 'QUEUED'] },
        conversation: { companyId },
      },
      orderBy: [{ priority: 'desc' }, { queuedAt: 'asc' }],
    });

    for (const handoff of pendingHandoffs) {
      await this.autoAssignHandoff(handoff.id, companyId);
    }
  }

  private async notifyAvailableAgents(companyId: string, handoffId: string, sessionId: string) {
    const agents = await this.prisma.liveChatAgent.findMany({
      where: {
        companyId,
        status: { in: ['ONLINE', 'AWAY'] },
      },
      include: { employee: { select: { userId: true } } },
    });

    for (const agent of agents) {
      if (agent.employee.userId) {
        this.realtimeService.emitToUser(agent.employee.userId, 'livechat:handoff-requested', {
          handoffId,
          sessionId,
          timestamp: new Date().toISOString(),
        });
      }
    }
  }

  private async getQueuePosition(handoffId: string, companyId: string): Promise<number> {
    const pending = await this.prisma.chatbotHandoff.findMany({
      where: {
        status: { in: ['PENDING', 'QUEUED'] },
        conversation: { companyId },
      },
      orderBy: [{ priority: 'desc' }, { queuedAt: 'asc' }],
      select: { id: true },
    });

    const position = pending.findIndex(h => h.id === handoffId);
    return position >= 0 ? position + 1 : pending.length + 1;
  }

  /**
   * Gate live-chat agent provisioning. Creating a brand-new agent record is an
   * administrative action (it grants the holder the ability to accept handoffs
   * and read requesters' private conversation history). Only privileged roles
   * may provision a new agent; a non-admin may at most UPDATE their own existing
   * (admin-approved) agent record. Throws Forbidden otherwise — this is the
   * enforcement the previously no-op `assertAdminOrAgent` was meant to provide.
   */
  private assertCanProvisionAgent(actor: LiveChatActorContext, hasExistingRecord: boolean) {
    const provisioningRoles = ['SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'ADMIN', 'MANAGER'];
    const isPrivileged = provisioningRoles.includes(actor.roleCode ?? '');
    if (!isPrivileged && !hasExistingRecord) {
      throw new ForbiddenException(
        'You are not authorized to register as a live chat agent. Ask an administrator to enable agent access for your account.'
      );
    }
  }

  private assertAdmin(actor: LiveChatActorContext) {
    if (!this.isAdminRole(actor.roleCode)) {
      throw new ForbiddenException('Admin access required');
    }
  }

  private isAdminRole(roleCode?: string): boolean {
    return ['SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'ADMIN'].includes(roleCode ?? '');
  }
}
