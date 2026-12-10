import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { InboxQueryDto, UpdateNotificationPreferencesDto } from './dto';
import { NotificationInboxService } from './notification-inbox.service';

const INBOX_ROLES = [
  'EMPLOYEE',
  'MANAGER',
  'HR_MANAGER',
  'HR_ADMIN',
  'ADMIN',
  'FINANCE_ADMIN',
  'FINANCE_MANAGER',
  'L&D_MANAGER',
  'SUPER_ADMIN',
] as const;

@ApiTags('Notifications')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Roles(...INBOX_ROLES)
@Controller('notifications')
export class NotificationInboxController {
  constructor(private readonly inbox: NotificationInboxService) {}

  @Get()
  @RequirePermission('notification.inbox.read')
  @ApiOperation({ summary: "List the current user's in-app notifications" })
  listMine(@CurrentUser() user: AuthenticatedUser, @Query() query: InboxQueryDto) {
    return this.inbox.listMine(user, query);
  }

  @Get('unread-count')
  @RequirePermission('notification.inbox.read')
  @ApiOperation({ summary: 'Unread in-app notification count' })
  unreadCount(@CurrentUser() user: AuthenticatedUser) {
    return this.inbox.unreadCount(user);
  }

  @Get('preferences')
  @RequirePermission('notification.preference.update')
  @ApiOperation({ summary: 'Get notification channel preferences' })
  getPreferences(@CurrentUser() user: AuthenticatedUser) {
    return this.inbox.getPreferences(user);
  }

  @Put('preferences')
  @RequirePermission('notification.preference.update')
  @ApiOperation({ summary: 'Update notification channel preferences' })
  updatePreferences(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateNotificationPreferencesDto
  ) {
    return this.inbox.updatePreferences(user, dto);
  }

  @Get('templates')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @RequirePermission('notification.template.manage')
  @ApiOperation({ summary: 'List notification templates' })
  listTemplates(@CurrentUser() user: AuthenticatedUser) {
    return this.inbox.listTemplates(user);
  }

  @Patch(':id/read')
  @RequirePermission('notification.inbox.read')
  @ApiOperation({ summary: 'Mark one notification as read' })
  markRead(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.inbox.markRead(user, id);
  }

  @Post('mark-all-read')
  @RequirePermission('notification.inbox.read')
  @ApiOperation({ summary: 'Mark all notifications as read' })
  markAllRead(@CurrentUser() user: AuthenticatedUser) {
    return this.inbox.markAllRead(user);
  }
}
