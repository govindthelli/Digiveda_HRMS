import { BadRequestException, Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ChatbotService } from './chatbot.service';
import { SendMessageDto, RateConversationDto, SubmitRequestDto } from './dto';
import { CurrentUser, Roles } from '../../common/decorators';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AnalyticsAccessGuard } from '../../common/guards/analytics-access.guard';
import { AnalyticsFeatureAccess } from '../../common/decorators/analytics-feature.decorator';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';

@ApiTags('HR Chatbot')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard, AnalyticsAccessGuard)
@AnalyticsFeatureAccess('chatbot')
@Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN')
@Controller('chatbot')
export class ChatbotController {
  constructor(private readonly chatbotService: ChatbotService) {}

  @Post('message')
  @ApiOperation({ summary: 'Send a message to the HR chatbot' })
  sendMessage(@Body() dto: SendMessageDto, @CurrentUser() user: AuthenticatedUser) {
    return this.chatbotService.sendMessage(dto, this.toActorContext(user));
  }

  @Get('conversation/:sessionId')
  @ApiOperation({ summary: 'Get conversation messages by session ID' })
  getConversation(@Param('sessionId') sessionId: string, @CurrentUser() user: AuthenticatedUser) {
    return this.chatbotService.getConversation(sessionId, this.toActorContext(user));
  }

  @Get('history')
  @ApiOperation({ summary: 'Get conversation history for the current user' })
  getHistory(@CurrentUser() user: AuthenticatedUser) {
    return this.chatbotService.getConversationHistory(this.toActorContext(user));
  }

  @Post('conversation/:sessionId/rate')
  @ApiOperation({ summary: 'Rate a conversation' })
  rateConversation(
    @Param('sessionId') sessionId: string,
    @Body() dto: RateConversationDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.chatbotService.rateConversation(sessionId, dto, this.toActorContext(user));
  }

  @Post('conversation/:sessionId/end')
  @ApiOperation({ summary: 'End a conversation' })
  endConversation(@Param('sessionId') sessionId: string, @CurrentUser() user: AuthenticatedUser) {
    return this.chatbotService.endConversation(sessionId, this.toActorContext(user));
  }

  @Post('request-submission')
  @ApiOperation({ summary: 'Submit an HR/helpdesk request from chatbot' })
  submitRequest(@Body() dto: SubmitRequestDto, @CurrentUser() user: AuthenticatedUser) {
    return this.chatbotService.submitRequest(dto, this.toActorContext(user));
  }

  @Get('stats/:companyId')
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Get chatbot usage statistics' })
  getChatbotStats(@Param('companyId') companyId: string, @CurrentUser() user: AuthenticatedUser) {
    return this.chatbotService.getChatbotStats(companyId, this.toActorContext(user));
  }

  private toActorContext(user: AuthenticatedUser) {
    const employeeId = user?.employee?.id;
    if (!employeeId) {
      throw new BadRequestException('Employee profile is required for chatbot operations');
    }

    const companyId = String(user?.employee?.companyId || user?.companyId || '').trim();
    if (!companyId) {
      throw new BadRequestException('Company context is required for chatbot operations');
    }

    const role = user?.role as { code?: string; name?: string } | undefined;
    return {
      employeeId,
      companyId,
      roleCode: role?.code ?? role?.name ?? null,
    };
  }
}
