import {
  BadRequestException,
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { TicketCategory, TicketPriority } from '@prisma/client';
import { HelpdeskService } from './helpdesk.service';
import {
  CreateTicketDto,
  UpdateTicketDto,
  AssignTicketDto,
  UpdateTicketStatusDto,
  EscalateTicketDto,
  ResolveTicketDto,
  CloseTicketDto,
  ReopenTicketDto,
  CreateTicketCommentDto,
  CreateKBArticleDto,
  UpdateKBArticleDto,
  KBHelpfulDto,
  LogSearchClickDto,
  CreateTicketRoutingRuleDto,
  UpdateTicketRoutingRuleDto,
} from './dto';
import { CurrentUser, Roles } from '../../common/decorators';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';

const TICKET_CATEGORIES = Object.values(TicketCategory);
const TICKET_PRIORITIES = Object.values(TicketPriority);

@ApiTags('Helpdesk')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN')
@Controller('helpdesk')
export class HelpdeskController {
  constructor(private readonly helpdeskService: HelpdeskService) {}

  private parseTicketCategory(category?: string) {
    if (!category) {
      return undefined;
    }
    return TICKET_CATEGORIES.find(value => value === category.trim().toUpperCase());
  }

  private parseTicketPriority(priority?: string) {
    if (!priority) {
      return undefined;
    }
    return TICKET_PRIORITIES.find(value => value === priority.trim().toUpperCase());
  }

  // ===== Tickets =====

  @Post('tickets')
  @ApiOperation({ summary: 'Create a new support ticket' })
  @ApiResponse({ status: 201, description: 'Ticket created successfully' })
  createTicket(@Body() dto: CreateTicketDto, @CurrentUser() user: AuthenticatedUser) {
    return this.helpdeskService.createTicket(
      dto,
      this.requireEmployeeId(user),
      this.toActorContext(user)
    );
  }

  @Post('tickets/routing-rules')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Create auto-assignment/escalation routing rule' })
  @ApiResponse({ status: 201, description: 'Routing rule created' })
  createTicketRoutingRule(
    @Body() dto: CreateTicketRoutingRuleDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.helpdeskService.createTicketRoutingRule(
      dto,
      this.requireEmployeeId(user),
      this.toActorContext(user)
    );
  }

  @Get('tickets/routing-rules')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'List ticket routing rules' })
  @ApiResponse({ status: 200, description: 'Routing rules list' })
  @ApiQuery({ name: 'category', required: false })
  @ApiQuery({ name: 'priority', required: false })
  @ApiQuery({ name: 'isActive', required: false, type: Boolean })
  findTicketRoutingRules(
    @Query('category') category?: string,
    @Query('priority') priority?: string,
    @Query('isActive') isActive?: string,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.helpdeskService.findTicketRoutingRules(
      {
        category: this.parseTicketCategory(category),
        priority: this.parseTicketPriority(priority),
        isActive: isActive === undefined ? undefined : isActive === 'true',
      },
      this.toActorContext(user)
    );
  }

  @Patch('tickets/routing-rules/:id')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Update ticket routing rule' })
  @ApiResponse({ status: 200, description: 'Routing rule updated' })
  updateTicketRoutingRule(
    @Param('id') id: string,
    @Body() dto: UpdateTicketRoutingRuleDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.helpdeskService.updateTicketRoutingRule(id, dto, this.toActorContext(user));
  }

  @Post('tickets/process-automation')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Run SLA/escalation automation immediately' })
  @ApiResponse({ status: 200, description: 'Ticket automation run result' })
  processTicketAutomation(@CurrentUser() user: AuthenticatedUser) {
    return this.helpdeskService.runTicketAutomation(this.toActorContext(user));
  }

  @Get('tickets')
  @ApiOperation({ summary: 'List all tickets with filters' })
  @ApiResponse({ status: 200, description: 'List of tickets' })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'category', required: false })
  @ApiQuery({ name: 'priority', required: false })
  @ApiQuery({ name: 'assigneeId', required: false })
  @ApiQuery({ name: 'requesterId', required: false })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'skip', required: false })
  @ApiQuery({ name: 'take', required: false })
  findAllTickets(
    @Query('status') status?: string,
    @Query('category') category?: string,
    @Query('priority') priority?: string,
    @Query('assigneeId') assigneeId?: string,
    @Query('requesterId') requesterId?: string,
    @Query('search') search?: string,
    @Query('skip') skip?: number,
    @Query('take') take?: number,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.helpdeskService.findAllTickets(
      {
        status,
        category,
        priority,
        assigneeId,
        requesterId,
        search,
        skip,
        take,
      },
      this.toActorContext(user)
    );
  }

  @Get('tickets/my')
  @ApiOperation({ summary: 'Get tickets created by an employee' })
  @ApiResponse({ status: 200, description: 'List of my tickets' })
  getMyTickets(@CurrentUser() user: AuthenticatedUser) {
    return this.helpdeskService.getMyTickets(
      this.requireEmployeeId(user),
      this.toActorContext(user)
    );
  }

  @Get('tickets/assigned')
  @ApiOperation({ summary: 'Get tickets assigned to an employee' })
  @ApiResponse({ status: 200, description: 'List of assigned tickets' })
  getAssignedTickets(@CurrentUser() user: AuthenticatedUser) {
    return this.helpdeskService.getAssignedTickets(
      this.requireEmployeeId(user),
      this.toActorContext(user)
    );
  }

  @Get('tickets/:id')
  @ApiOperation({ summary: 'Get a ticket by ID with comments' })
  @ApiResponse({ status: 200, description: 'Ticket details with comments' })
  findOneTicket(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.helpdeskService.findOneTicket(id, this.toActorContext(user));
  }

  @Patch('tickets/:id')
  @ApiOperation({ summary: 'Update a ticket' })
  @ApiResponse({ status: 200, description: 'Ticket updated' })
  updateTicket(
    @Param('id') id: string,
    @Body() dto: UpdateTicketDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.helpdeskService.updateTicket(id, dto, this.toActorContext(user));
  }

  @Patch('tickets/:id/assign')
  @ApiOperation({ summary: 'Assign a ticket to an employee' })
  @ApiResponse({ status: 200, description: 'Ticket assigned' })
  assignTicket(
    @Param('id') id: string,
    @Body() dto: AssignTicketDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.helpdeskService.assignTicket(id, dto, this.toActorContext(user));
  }

  @Patch('tickets/:id/status')
  @ApiOperation({ summary: 'Update ticket status' })
  @ApiResponse({ status: 200, description: 'Ticket status updated' })
  updateTicketStatus(
    @Param('id') id: string,
    @Body() dto: UpdateTicketStatusDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.helpdeskService.updateTicketStatus(id, dto, this.toActorContext(user));
  }

  @Patch('tickets/:id/escalate')
  @ApiOperation({ summary: 'Escalate a ticket' })
  @ApiResponse({ status: 200, description: 'Ticket escalated' })
  escalateTicket(
    @Param('id') id: string,
    @Body() dto: EscalateTicketDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.helpdeskService.escalateTicket(id, dto, this.toActorContext(user));
  }

  @Patch('tickets/:id/resolve')
  @ApiOperation({ summary: 'Resolve a ticket' })
  @ApiResponse({ status: 200, description: 'Ticket resolved' })
  resolveTicket(
    @Param('id') id: string,
    @Body() dto: ResolveTicketDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.helpdeskService.resolveTicket(id, dto, this.toActorContext(user));
  }

  @Patch('tickets/:id/close')
  @ApiOperation({ summary: 'Close a ticket with satisfaction rating' })
  @ApiResponse({ status: 200, description: 'Ticket closed' })
  closeTicket(
    @Param('id') id: string,
    @Body() dto: CloseTicketDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.helpdeskService.closeTicket(id, dto, this.toActorContext(user));
  }

  @Patch('tickets/:id/reopen')
  @ApiOperation({ summary: 'Reopen a resolved or closed ticket' })
  @ApiResponse({ status: 200, description: 'Ticket reopened' })
  reopenTicket(
    @Param('id') id: string,
    @Body() dto: ReopenTicketDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.helpdeskService.reopenTicket(id, dto, this.toActorContext(user));
  }

  // ===== Ticket Comments =====

  @Post('tickets/:ticketId/comments')
  @ApiOperation({ summary: 'Add a comment to a ticket' })
  @ApiResponse({ status: 201, description: 'Comment added' })
  addComment(
    @Param('ticketId') ticketId: string,
    @Body() dto: CreateTicketCommentDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.helpdeskService.addComment(
      ticketId,
      dto,
      this.requireEmployeeId(user),
      this.toActorContext(user)
    );
  }

  @Get('tickets/:ticketId/comments')
  @ApiOperation({ summary: 'Get comments for a ticket' })
  @ApiResponse({ status: 200, description: 'List of comments' })
  @ApiQuery({ name: 'includeInternal', required: false, type: Boolean })
  getComments(
    @Param('ticketId') ticketId: string,
    @Query('includeInternal') includeInternal?: string,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.helpdeskService.getComments(
      ticketId,
      includeInternal === 'true',
      this.toActorContext(user)
    );
  }

  // ===== Knowledge Base =====

  @Post('kb')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Create a knowledge base article' })
  @ApiResponse({ status: 201, description: 'Article created' })
  createKBArticle(@Body() dto: CreateKBArticleDto, @CurrentUser() user: AuthenticatedUser) {
    return this.helpdeskService.createKBArticle(
      dto,
      this.requireEmployeeId(user),
      this.toActorContext(user)
    );
  }

  @Get('kb/categories')
  @ApiOperation({ summary: 'Get knowledge base categories with article counts' })
  @ApiResponse({ status: 200, description: 'List of categories with counts' })
  getKBCategories(@CurrentUser() user?: AuthenticatedUser) {
    return this.helpdeskService.getKBCategories(this.toActorContext(user));
  }

  @Get('kb')
  @ApiOperation({ summary: 'List published knowledge base articles' })
  @ApiResponse({ status: 200, description: 'List of articles' })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'category', required: false })
  @ApiQuery({ name: 'faqOnly', required: false })
  @ApiQuery({ name: 'includeDraft', required: false })
  @ApiQuery({ name: 'skip', required: false })
  @ApiQuery({ name: 'take', required: false })
  findAllKBArticles(
    @Query('search') search?: string,
    @Query('category') category?: string,
    @Query('faqOnly') faqOnly?: string,
    @Query('includeDraft') includeDraft?: string,
    @Query('skip') skip?: number,
    @Query('take') take?: number,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.helpdeskService.findAllKBArticles(
      {
        search,
        category,
        faqOnly: faqOnly === 'true',
        includeDraft: includeDraft === 'true',
        skip,
        take,
      },
      this.toActorContext(user)
    );
  }

  @Get('kb/faqs')
  @ApiOperation({ summary: 'Get published FAQ articles' })
  @ApiResponse({ status: 200, description: 'FAQ article list' })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'take', required: false })
  getFaqArticles(
    @Query('search') search?: string,
    @Query('take') take?: number,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.helpdeskService.getFAQArticles(
      search,
      take ? Number(take) : 20,
      this.toActorContext(user)
    );
  }

  @Get('kb/self-service')
  @ApiOperation({ summary: 'Get self-service answers for a user query' })
  @ApiResponse({ status: 200, description: 'Ranked self-service answers' })
  @ApiQuery({ name: 'query', required: true })
  @ApiQuery({ name: 'take', required: false })
  getSelfServiceAnswers(
    @Query('query') query: string,
    @Query('take') take?: number,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.helpdeskService.getSelfServiceAnswers(
      query,
      take ? Number(take) : 5,
      this.toActorContext(user)
    );
  }

  @Get('kb/analytics')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Get knowledge base usage analytics' })
  @ApiResponse({ status: 200, description: 'Knowledge base analytics' })
  getKBAnalytics(@CurrentUser() user: AuthenticatedUser) {
    return this.helpdeskService.getKBAnalytics(this.toActorContext(user));
  }

  @Get('kb/search-analytics')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({
    summary: 'Get KB search analytics (top queries, zero-result rate, click-through)',
  })
  @ApiResponse({ status: 200, description: 'Search analytics data' })
  @ApiQuery({
    name: 'days',
    required: false,
    type: Number,
    description: 'Lookback period in days (default 30)',
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    description: 'Max results per section (default 20)',
  })
  getSearchAnalytics(
    @Query('days') days?: string,
    @Query('limit') limit?: string,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.helpdeskService.getSearchAnalytics(
      {
        days: days ? Number(days) : undefined,
        limit: limit ? Number(limit) : undefined,
      },
      this.toActorContext(user)
    );
  }

  @Get('kb/content-gaps')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Identify content gaps in the knowledge base' })
  @ApiResponse({ status: 200, description: 'Content gap analysis' })
  @ApiQuery({
    name: 'days',
    required: false,
    type: Number,
    description: 'Lookback period in days (default 30)',
  })
  @ApiQuery({
    name: 'minOccurrences',
    required: false,
    type: Number,
    description: 'Minimum query occurrences to include (default 2)',
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    description: 'Max results per section (default 30)',
  })
  getContentGaps(
    @Query('days') days?: string,
    @Query('minOccurrences') minOccurrences?: string,
    @Query('limit') limit?: string,
    @CurrentUser() user?: AuthenticatedUser
  ) {
    return this.helpdeskService.getContentGaps(
      {
        days: days ? Number(days) : undefined,
        minOccurrences: minOccurrences ? Number(minOccurrences) : undefined,
        limit: limit ? Number(limit) : undefined,
      },
      this.toActorContext(user)
    );
  }

  @Post('kb/search-click')
  @ApiOperation({ summary: 'Log a click on a search result article' })
  @ApiResponse({ status: 200, description: 'Search click logged' })
  logSearchClick(@Body() dto: LogSearchClickDto, @CurrentUser() user: AuthenticatedUser) {
    return this.helpdeskService.logSearchClick(dto, this.toActorContext(user));
  }

  @Get('kb/:id')
  @ApiOperation({ summary: 'Get a knowledge base article by ID (increments view count)' })
  @ApiResponse({ status: 200, description: 'Article details' })
  findOneKBArticle(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.helpdeskService.findOneKBArticle(id, this.toActorContext(user));
  }

  @Patch('kb/:id')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Update a knowledge base article' })
  @ApiResponse({ status: 200, description: 'Article updated' })
  updateKBArticle(
    @Param('id') id: string,
    @Body() dto: UpdateKBArticleDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.helpdeskService.updateKBArticle(id, dto, this.toActorContext(user));
  }

  @Delete('kb/:id')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Delete a knowledge base article' })
  @ApiResponse({ status: 200, description: 'Article deleted' })
  deleteKBArticle(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.helpdeskService.deleteKBArticle(id, this.toActorContext(user));
  }

  @Post('kb/:id/helpful')
  @ApiOperation({ summary: 'Mark a knowledge base article as helpful or not helpful' })
  @ApiResponse({ status: 200, description: 'Feedback recorded' })
  markKBArticleHelpful(
    @Param('id') id: string,
    @Body() dto: KBHelpfulDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.helpdeskService.markKBArticleHelpful(id, dto, this.toActorContext(user));
  }

  // ===== Dashboard =====

  @Get('dashboard')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER')
  @ApiOperation({ summary: 'Get helpdesk dashboard statistics' })
  @ApiResponse({ status: 200, description: 'Dashboard statistics' })
  getDashboard(@CurrentUser() user: AuthenticatedUser) {
    return this.helpdeskService.getDashboardStats(this.toActorContext(user));
  }

  private requireEmployeeId(user: AuthenticatedUser): string {
    const employeeId = user?.employee?.id;
    if (!employeeId) {
      throw new BadRequestException('Employee profile is required for this operation');
    }
    return employeeId;
  }

  private toActorContext(user?: AuthenticatedUser): {
    employeeId?: string;
    roleCode?: string;
    companyId?: string;
  } {
    const role = user?.role as { code?: string; name?: string } | undefined;
    return {
      employeeId: user?.employee?.id,
      roleCode: role?.code ?? role?.name,
      companyId: user?.employee?.companyId ?? user?.companyId,
    };
  }
}
