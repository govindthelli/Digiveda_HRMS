import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Roles } from '../../common/decorators';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { LiveChatService } from './live-chat.service';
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

@ApiTags('Live Chat')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN')
@Controller('live-chat')
export class LiveChatController {
  constructor(private readonly liveChatService: LiveChatService) {}

  // ===== Agent Management =====

  // Agent-management and agent-operation routes must NOT be reachable by a bare
  // EMPLOYEE. The class-level @Roles still includes EMPLOYEE for legitimate user
  // routes (handoff/request, handoff/abandon, handoff/:id as the conversation
  // owner); these method-level @Roles override it for the agent surface so an
  // ordinary employee can no longer self-enroll as an agent and drain the
  // handoff queue to read other employees' private chat history.
  // (Defense-in-depth alongside service-side assertCanProvisionAgent — A01:2021.)
  @Post('agents/register')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Register as a live chat agent or update registration' })
  @ApiResponse({ status: 201, description: 'Agent registered' })
  registerAgent(@Body() dto: RegisterAgentDto, @CurrentUser() user: AuthenticatedUser) {
    return this.liveChatService.registerAgent(dto, this.toActorContext(user));
  }

  @Patch('agents/status')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Update agent online/offline status' })
  @ApiResponse({ status: 200, description: 'Agent status updated' })
  updateAgentStatus(@Body() dto: UpdateAgentStatusDto, @CurrentUser() user: AuthenticatedUser) {
    return this.liveChatService.updateAgentStatus(dto, this.toActorContext(user));
  }

  @Patch('agents/profile')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Update agent profile (max chats, departments, skills)' })
  @ApiResponse({ status: 200, description: 'Agent profile updated' })
  updateAgentProfile(@Body() dto: UpdateAgentProfileDto, @CurrentUser() user: AuthenticatedUser) {
    return this.liveChatService.updateAgentProfile(dto, this.toActorContext(user));
  }

  @Get('agents/me')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Get my agent profile' })
  @ApiResponse({ status: 200, description: 'Agent profile' })
  getMyAgentProfile(@CurrentUser() user: AuthenticatedUser) {
    return this.liveChatService.getAgentProfile(this.toActorContext(user));
  }

  @Get('agents')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'ADMIN')
  @ApiOperation({ summary: 'List all live chat agents (admin)' })
  @ApiResponse({ status: 200, description: 'List of agents' })
  listAgents(@CurrentUser() user: AuthenticatedUser) {
    const actor = this.toActorContext(user);
    return this.liveChatService.listAgents(actor.companyId, actor);
  }

  @Get('agents/online')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Get online agents count' })
  @ApiResponse({ status: 200, description: 'Online agents' })
  getOnlineAgents(@CurrentUser() user: AuthenticatedUser) {
    const actor = this.toActorContext(user);
    return this.liveChatService.getOnlineAgents(actor);
  }

  // ===== Handoff Flow =====

  @Post('handoff/request')
  @ApiOperation({ summary: 'Request handoff to a live agent from chatbot' })
  @ApiResponse({ status: 201, description: 'Handoff requested' })
  requestHandoff(@Body() dto: RequestHandoffDto, @CurrentUser() user: AuthenticatedUser) {
    return this.liveChatService.requestHandoff(dto, this.toActorContext(user));
  }

  @Post('handoff/accept')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Accept a pending handoff (agent)' })
  @ApiResponse({ status: 200, description: 'Handoff accepted with conversation history' })
  acceptHandoff(@Body() dto: AcceptHandoffDto, @CurrentUser() user: AuthenticatedUser) {
    return this.liveChatService.acceptHandoff(dto, this.toActorContext(user));
  }

  @Post('handoff/:id/message')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Send a message to user in live chat (agent)' })
  @ApiResponse({ status: 201, description: 'Message sent' })
  agentSendMessage(
    @Param('id') handoffId: string,
    @Body() dto: AgentSendMessageDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.liveChatService.agentSendMessage(handoffId, dto, this.toActorContext(user));
  }

  @Post('handoff/:id/transfer')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Transfer active handoff to another agent' })
  @ApiResponse({ status: 200, description: 'Handoff transferred' })
  transferHandoff(
    @Param('id') handoffId: string,
    @Body() dto: TransferHandoffDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.liveChatService.transferHandoff(handoffId, dto, this.toActorContext(user));
  }

  @Post('handoff/:id/resolve')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Resolve a live chat handoff (agent)' })
  @ApiResponse({ status: 200, description: 'Handoff resolved' })
  resolveHandoff(
    @Param('id') handoffId: string,
    @Body() dto: ResolveHandoffDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.liveChatService.resolveHandoff(handoffId, dto, this.toActorContext(user));
  }

  @Get('handoff/:id')
  @ApiOperation({ summary: 'Get handoff details with full conversation' })
  @ApiResponse({ status: 200, description: 'Handoff details' })
  getHandoffDetails(@Param('id') handoffId: string, @CurrentUser() user: AuthenticatedUser) {
    return this.liveChatService.getHandoffDetails(handoffId, this.toActorContext(user));
  }

  // ===== Agent Queue & Dashboard =====

  @Get('queue')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Get agent queue (active chats + pending handoffs)' })
  @ApiResponse({ status: 200, description: 'Agent queue data' })
  getAgentQueue(@CurrentUser() user: AuthenticatedUser) {
    return this.liveChatService.getAgentQueue(this.toActorContext(user));
  }

  @Get('stats')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'ADMIN')
  @ApiOperation({ summary: 'Get live chat statistics (admin)' })
  @ApiResponse({ status: 200, description: 'Live chat stats' })
  getLiveChatStats(@CurrentUser() user: AuthenticatedUser) {
    const actor = this.toActorContext(user);
    return this.liveChatService.getLiveChatStats(actor.companyId, actor);
  }

  // ===== User Actions =====

  @Delete('handoff/abandon/:sessionId')
  @ApiOperation({ summary: 'Abandon a pending/active handoff (user)' })
  @ApiResponse({ status: 200, description: 'Handoff abandoned' })
  abandonHandoff(@Param('sessionId') sessionId: string, @CurrentUser() user: AuthenticatedUser) {
    return this.liveChatService.abandonHandoff(sessionId, this.toActorContext(user));
  }

  // ===== Helper =====

  private toActorContext(user: AuthenticatedUser) {
    const employeeId = user?.employee?.id;
    const companyId = (user?.employee?.companyId ?? user?.companyId) as string;
    const role = user?.role as { code?: string; name?: string } | undefined;

    if (!employeeId || !companyId) {
      throw new BadRequestException('Employee profile with company is required');
    }

    return {
      userId: user.id,
      employeeId,
      companyId,
      roleCode: role?.code ?? role?.name,
    };
  }
}
