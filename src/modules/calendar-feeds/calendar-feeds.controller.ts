import {
  Controller,
  Get,
  Post,
  Delete,
  Param,
  Query,
  Body,
  Request,
  Res,
  UseGuards,
  ParseUUIDPipe,
  NotFoundException,
} from '@nestjs/common';
import { Response } from 'express';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiResponse } from '@nestjs/swagger';
import { CalendarFeedsService } from './calendar-feeds.service';
import { CreateCalendarFeedDto } from './dto';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedRequest } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma';

@ApiTags('Calendar Feeds')
@Controller('calendar-feeds')
export class CalendarFeedsController {
  constructor(
    private readonly calendarFeedsService: CalendarFeedsService,
    private readonly prisma: PrismaService
  ) {}

  // ============================================
  // PUBLIC ENDPOINT — .ics feed (no JWT required)
  // ============================================

  @Get('feed.ics')
  @Public()
  @ApiOperation({
    summary: 'Get iCal feed via subscription token (no auth required)',
    description:
      'Used by calendar apps (Google Calendar, Outlook, Apple Calendar) to subscribe. Pass the token received when creating a feed.',
  })
  @ApiResponse({ status: 200, description: 'iCalendar data stream' })
  @ApiResponse({ status: 404, description: 'Invalid or revoked token' })
  async getFeed(@Query('token') token: string, @Res() res: Response) {
    const icalContent = await this.calendarFeedsService.getFeed(token);

    res.set({
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': 'inline; filename="calendar.ics"',
      'Cache-Control': 'no-cache, no-store, must-revalidate',
    });
    res.send(icalContent);
  }

  // ============================================
  // AUTHENTICATED ENDPOINTS — token management
  // ============================================

  @Post()
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Create a new calendar feed subscription URL',
    description:
      'Generates a secure token and returns a feed URL that can be subscribed to in any calendar app. The raw token is only shown once.',
  })
  @ApiResponse({ status: 201, description: 'Feed token created with subscription URL' })
  async createFeedToken(@Request() req: AuthenticatedRequest, @Body() dto: CreateCalendarFeedDto) {
    const { employeeId, companyId } = await this.resolveEmployee(req.user.id);
    return this.calendarFeedsService.createFeedToken(employeeId, companyId, dto);
  }

  @Get()
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List my calendar feed tokens' })
  async listFeedTokens(@Request() req: AuthenticatedRequest) {
    const { employeeId } = await this.resolveEmployee(req.user.id);
    return this.calendarFeedsService.listFeedTokens(employeeId);
  }

  @Post(':id/revoke')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Revoke a calendar feed token (deactivates without deleting)' })
  async revokeFeedToken(
    @Request() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) tokenId: string
  ) {
    const { employeeId } = await this.resolveEmployee(req.user.id);
    return this.calendarFeedsService.revokeFeedToken(tokenId, employeeId);
  }

  @Delete(':id')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Permanently delete a calendar feed token' })
  async deleteFeedToken(
    @Request() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) tokenId: string
  ) {
    const { employeeId } = await this.resolveEmployee(req.user.id);
    return this.calendarFeedsService.deleteFeedToken(tokenId, employeeId);
  }

  // ============================================
  // HELPERS
  // ============================================

  private async resolveEmployee(userId: string) {
    const employee = await this.prisma.employee.findFirst({
      where: { userId },
      select: { id: true, companyId: true },
    });
    if (!employee) {
      throw new NotFoundException('Employee record not found for user');
    }
    return { employeeId: employee.id, companyId: employee.companyId };
  }
}
