import { BadRequestException, NotFoundException } from '@nestjs/common';
import { LiveChatService } from './live-chat.service';

/**
 * Focused unit tests locking in the M18 live-chat security & correctness fixes:
 *  - F1: transfer frees a slot on the old agent -> BUSY recalculated to ONLINE
 *  - F2: acceptHandoff claims atomically (conditional updateMany) and rejects
 *        a concurrently-claimed handoff instead of double-assigning
 *  - F3: transferHandoff rejects a cross-tenant target agent (NotFound, no leak)
 *  - F4: getOnlineAgents scopes strictly by the actor's JWT companyId
 */
describe('LiveChatService (security fixes)', () => {
  let service: LiveChatService;
  let prisma: any;
  let realtime: any;

  const actor = {
    userId: 'user-1',
    employeeId: 'agent-1',
    companyId: 'company-1',
    roleCode: 'EMPLOYEE',
  };

  beforeEach(() => {
    prisma = {
      liveChatAgent: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
      },
      chatbotHandoff: {
        findUnique: jest.fn(),
        findUniqueOrThrow: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
        create: jest.fn(),
      },
      chatbotConversation: {
        update: jest.fn(),
      },
      chatbotMessage: {
        create: jest.fn(),
      },
      employee: {
        findUnique: jest.fn(),
      },
      // Runs the callback with the prisma mock acting as the tx client.
      $transaction: jest.fn(async (arg: any) => {
        if (Array.isArray(arg)) return Promise.all(arg);
        return arg(prisma);
      }),
    };

    realtime = {
      emitToUser: jest.fn(),
      emitToCompany: jest.fn(),
    };

    service = new LiveChatService(prisma, realtime as never);
  });

  // ===== Finding 4 =====
  describe('getOnlineAgents', () => {
    it('scopes the query strictly by the actor company (never caller-controlled)', async () => {
      prisma.liveChatAgent.findMany.mockResolvedValue([]);

      await service.getOnlineAgents(actor as never);

      expect(prisma.liveChatAgent.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ companyId: 'company-1' }),
        })
      );
    });
  });

  // ===== Finding 2 =====
  describe('acceptHandoff (atomic claim)', () => {
    const baseAgent = {
      id: 'lca-1',
      employeeId: 'agent-1',
      companyId: 'company-1',
      status: 'ONLINE',
      activeChats: 0,
      maxConcurrentChats: 5,
    };
    const baseHandoff = {
      id: 'ho-1',
      status: 'PENDING',
      conversationId: 'conv-1',
      assignedAgentId: null,
      assignedAt: null,
      conversation: { id: 'conv-1', sessionId: 'sess-1', companyId: 'company-1' },
    };

    it('rejects when the handoff was concurrently claimed (updateMany count 0)', async () => {
      prisma.liveChatAgent.findUnique.mockResolvedValue({ ...baseAgent });
      prisma.chatbotHandoff.findUnique.mockResolvedValue({ ...baseHandoff });
      // Atomic claim loses the race -> 0 rows affected.
      prisma.chatbotHandoff.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        service.acceptHandoff({ handoffId: 'ho-1' } as never, actor as never)
      ).rejects.toBeInstanceOf(BadRequestException);

      // Must NOT have incremented the agent's capacity slot after losing the claim.
      expect(prisma.liveChatAgent.updateMany).not.toHaveBeenCalled();
    });

    it('rejects when no capacity slot can be claimed atomically', async () => {
      prisma.liveChatAgent.findUnique.mockResolvedValue({ ...baseAgent });
      prisma.chatbotHandoff.findUnique.mockResolvedValue({ ...baseHandoff });
      prisma.chatbotHandoff.updateMany.mockResolvedValue({ count: 1 });
      // Capacity guard loses -> 0 rows affected.
      prisma.liveChatAgent.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        service.acceptHandoff({ handoffId: 'ho-1' } as never, actor as never)
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('claims handoff + slot atomically and connects the agent on success', async () => {
      prisma.liveChatAgent.findUnique
        .mockResolvedValueOnce({ ...baseAgent }) // findAgentOrThrow
        .mockResolvedValueOnce({ ...baseAgent, activeChats: 1 }); // refreshedAgent in tx
      prisma.chatbotHandoff.findUnique.mockResolvedValue({ ...baseHandoff });
      prisma.chatbotHandoff.updateMany.mockResolvedValue({ count: 1 });
      prisma.liveChatAgent.updateMany.mockResolvedValue({ count: 1 });
      prisma.chatbotConversation.update.mockResolvedValue({});
      prisma.chatbotHandoff.findUniqueOrThrow.mockResolvedValue({
        ...baseHandoff,
        status: 'ACTIVE',
        assignedAgent: { firstName: 'Agent', lastName: 'X' },
        conversation: {
          ...baseHandoff.conversation,
          employee: { userId: 'cust-user' },
          messages: [],
        },
      });

      const result = await service.acceptHandoff({ handoffId: 'ho-1' } as never, actor as never);

      expect(prisma.$transaction).toHaveBeenCalled();
      expect(prisma.chatbotHandoff.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: 'ho-1',
            status: { in: ['PENDING', 'QUEUED', 'ASSIGNED'] },
          }),
        })
      );
      expect(prisma.liveChatAgent.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: 'lca-1',
            activeChats: { lt: 5 },
          }),
        })
      );
      expect(result.handoff.status).toBe('ACTIVE');
    });
  });

  // ===== Findings 1 & 3 =====
  describe('transferHandoff', () => {
    const oldAgentBusy = {
      id: 'lca-old',
      employeeId: 'agent-1',
      companyId: 'company-1',
      status: 'BUSY',
      activeChats: 5,
      maxConcurrentChats: 5,
    };
    const activeHandoff = {
      id: 'ho-1',
      status: 'ACTIVE',
      conversationId: 'conv-1',
      assignedAgentId: 'agent-1',
      priority: 3,
      assignedAgent: { firstName: 'Old', lastName: 'Agent' },
      conversation: {
        id: 'conv-1',
        sessionId: 'sess-1',
        companyId: 'company-1',
        employee: { userId: 'cust-user' },
      },
    };

    it('rejects a cross-tenant target agent as not found (F3)', async () => {
      prisma.chatbotHandoff.findUnique.mockResolvedValue({ ...activeHandoff });
      prisma.liveChatAgent.findUnique.mockResolvedValue({
        id: 'lca-foreign',
        employeeId: 'agent-foreign',
        companyId: 'company-2', // different tenant
        status: 'ONLINE',
        activeChats: 0,
        maxConcurrentChats: 5,
        employee: { firstName: 'F', lastName: 'A', userId: 'u' },
      });

      await expect(
        service.transferHandoff(
          'ho-1',
          { targetAgentEmployeeId: 'agent-foreign' } as never,
          actor as never
        )
      ).rejects.toBeInstanceOf(NotFoundException);

      // Must not have created a new handoff or mutated counters for the foreign agent.
      expect(prisma.chatbotHandoff.create).not.toHaveBeenCalled();
    });

    it('resets the transferring agent BUSY -> ONLINE when a slot frees up (F1)', async () => {
      const targetAgent = {
        id: 'lca-tgt',
        employeeId: 'agent-2',
        companyId: 'company-1',
        status: 'ONLINE',
        activeChats: 0,
        maxConcurrentChats: 5,
        employee: { firstName: 'Tgt', lastName: 'A', userId: 'tgt-user' },
      };
      prisma.chatbotHandoff.findUnique.mockResolvedValue({ ...activeHandoff });
      // Call order: target agent lookup, old agent lookup, then the in-transaction
      // re-reads (refreshedOld with a decremented count, refreshedTarget).
      prisma.liveChatAgent.findUnique
        .mockResolvedValueOnce({ ...targetAgent })
        .mockResolvedValueOnce({ ...oldAgentBusy })
        .mockResolvedValueOnce({ ...oldAgentBusy, activeChats: 4 })
        .mockResolvedValueOnce({ ...targetAgent, activeChats: 1 });
      prisma.chatbotHandoff.update.mockResolvedValue({});
      prisma.chatbotHandoff.create.mockResolvedValue({ id: 'ho-2' });
      prisma.chatbotConversation.update.mockResolvedValue({});
      prisma.liveChatAgent.updateMany.mockResolvedValue({ count: 1 });
      prisma.liveChatAgent.update.mockResolvedValue({});
      prisma.chatbotMessage.create.mockResolvedValue({});

      await service.transferHandoff(
        'ho-1',
        { targetAgentEmployeeId: 'agent-2' } as never,
        actor as never
      );

      // The old agent's slot is freed atomically via a conditional updateMany guard.
      expect(prisma.liveChatAgent.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ id: 'lca-old', activeChats: { gt: 0 } }),
          data: expect.objectContaining({ activeChats: { decrement: 1 } }),
        })
      );
      // After the committed re-read shows free capacity, it flips back to ONLINE.
      expect(prisma.liveChatAgent.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'lca-old' },
          data: expect.objectContaining({ status: 'ONLINE' }),
        })
      );
    });

    it('rejects transfer of a handoff whose conversation belongs to another tenant (SEC-034)', async () => {
      prisma.chatbotHandoff.findUnique.mockResolvedValue({
        ...activeHandoff,
        conversation: { ...activeHandoff.conversation, companyId: 'company-2' },
      });

      await expect(
        service.transferHandoff(
          'ho-1',
          { targetAgentEmployeeId: 'agent-2' } as never,
          actor as never
        )
      ).rejects.toBeInstanceOf(NotFoundException);

      // Must not have created a new handoff for a foreign-tenant conversation.
      expect(prisma.chatbotHandoff.create).not.toHaveBeenCalled();
    });
  });

  // ===== SEC-034: handoff/conversation tenant isolation =====
  describe('getHandoffDetails (tenant isolation)', () => {
    const adminActor = {
      userId: 'user-admin',
      employeeId: 'admin-1',
      companyId: 'company-1',
      roleCode: 'HR_ADMIN',
    };

    it('rejects an admin from another tenant as not found (no existence leak)', async () => {
      prisma.chatbotHandoff.findUnique.mockResolvedValue({
        id: 'ho-1',
        status: 'ACTIVE',
        assignedAgentId: 'agent-9',
        conversation: {
          id: 'conv-1',
          sessionId: 'sess-1',
          companyId: 'company-2', // foreign tenant
          employeeId: 'emp-9',
          employee: { firstName: 'F', lastName: 'A', employeeCode: 'E9' },
          messages: [],
        },
        assignedAgent: { firstName: 'A', lastName: 'B' },
      });

      await expect(service.getHandoffDetails('ho-1', adminActor as never)).rejects.toBeInstanceOf(
        NotFoundException
      );
    });

    it('returns the handoff for an admin of the owning tenant', async () => {
      const handoff = {
        id: 'ho-1',
        status: 'ACTIVE',
        assignedAgentId: 'agent-9',
        conversation: {
          id: 'conv-1',
          sessionId: 'sess-1',
          companyId: 'company-1',
          employeeId: 'emp-9',
          employee: { firstName: 'F', lastName: 'A', employeeCode: 'E9' },
          messages: [],
        },
        assignedAgent: { firstName: 'A', lastName: 'B' },
      };
      prisma.chatbotHandoff.findUnique.mockResolvedValue(handoff);

      await expect(service.getHandoffDetails('ho-1', adminActor as never)).resolves.toBe(handoff);
    });
  });
});
