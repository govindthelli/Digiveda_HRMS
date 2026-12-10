import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { CreateOnDutyDto, DecideOnDutyDto } from './dto/on-duty.dto';
import { OnDutyService } from './on-duty.service';

@ApiTags('On duty')
@ApiBearerAuth()
@Controller('attendance/on-duty')
export class OnDutyController {
  constructor(private readonly onDuty: OnDutyService) {}

  @Post()
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('attendance.onduty.read')
  @ApiOperation({ summary: 'Ask for on-duty days' })
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateOnDutyDto) {
    return this.onDuty.create(dto, user);
  }

  @Get()
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('attendance.onduty.read')
  @ApiOperation({ summary: 'List on-duty requests in scope' })
  list(@CurrentUser() user: AuthenticatedUser, @Query('status') status?: string) {
    return this.onDuty.list(user, status);
  }

  @Patch(':id/approve')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('attendance.onduty.decide')
  @ApiOperation({ summary: 'Approve an on-duty request' })
  approve(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DecideOnDutyDto
  ) {
    return this.onDuty.decide(id, user, true, dto);
  }

  @Patch(':id/reject')
  @UseGuards(RolesGuard)
  @Roles('MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('attendance.onduty.decide')
  @ApiOperation({ summary: 'Reject an on-duty request' })
  reject(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DecideOnDutyDto
  ) {
    return this.onDuty.decide(id, user, false, dto);
  }

  @Patch(':id/cancel')
  @UseGuards(RolesGuard)
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN')
  @RequirePermission('attendance.onduty.read')
  @ApiOperation({ summary: 'Cancel your own waiting on-duty request' })
  cancel(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.onDuty.cancel(id, user);
  }
}
