import { Body, Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import {
  CreateEmailContentTemplateDto,
  PreviewEmailTemplateDto,
  UpdateEmailContentTemplateDto,
} from './dto/email-content-template.dto';
import { EmailService } from './email.service';

type AuthenticatedUser = {
  id: string;
  email?: string;
};

@ApiTags('Email')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard, PermissionsGuard)
@Controller('email')
export class EmailController {
  constructor(private readonly emailService: EmailService) {}

  @Post('test-connection')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @RequirePermission('admin-config:update')
  @ApiOperation({
    summary: 'Verify the configured SMTP connection without sending a message',
  })
  testConnection(@CurrentUser() user: AuthenticatedUser) {
    return this.emailService.verifyAdminConnection(user.id);
  }

  @Post('send-test')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @RequirePermission('admin-config:update')
  @ApiOperation({
    summary: 'Send a test message to the signed-in administrator email',
  })
  sendTest(@CurrentUser() user: AuthenticatedUser) {
    return this.emailService.sendAdminTest(user.id, user.email);
  }

  @Get('templates')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @RequirePermission('admin-config:update')
  @ApiOperation({ summary: 'List catalog email templates' })
  listTemplates() {
    return this.emailService.listContentTemplates();
  }

  @Post('templates')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @RequirePermission('admin-config:update')
  @ApiOperation({ summary: 'Add a catalog email template' })
  createTemplate(@Body() dto: CreateEmailContentTemplateDto) {
    return this.emailService.createContentTemplate(dto);
  }

  @Patch('templates/:templateKey')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @RequirePermission('admin-config:update')
  @ApiOperation({ summary: 'Update a catalog email template' })
  updateTemplate(
    @Param('templateKey') templateKey: string,
    @Body() dto: UpdateEmailContentTemplateDto
  ) {
    return this.emailService.updateContentTemplate(templateKey, dto);
  }

  @Post('templates/:templateKey/preview')
  @Roles('SUPER_ADMIN', 'ADMIN', 'HR_ADMIN')
  @RequirePermission('admin-config:update')
  @ApiOperation({ summary: 'Render a template with sample variables and do not send it' })
  previewTemplate(@Param('templateKey') templateKey: string, @Body() dto: PreviewEmailTemplateDto) {
    return this.emailService.previewContentTemplate(templateKey, dto.variables);
  }
}
