import {
  Controller,
  DefaultValuePipe,
  Get,
  NotFoundException,
  ParseIntPipe,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { AuthenticatedRequest } from '@common/interfaces/authenticated-request.interface';
import { Roles } from '../../common/decorators/roles.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { PrismaService } from '../../common/prisma';
import { PayrollService } from './payroll.service';

@ApiTags('Payroll (Legacy)')
@ApiBearerAuth()
@UseGuards(RolesGuard)
@Controller('payslips')
export class PayrollLegacyController {
  constructor(
    private readonly payrollService: PayrollService,
    private readonly prisma: PrismaService
  ) {}

  @Get()
  @Roles('EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN')
  @RequirePermission('payroll.payslip.read')
  @ApiOperation({ summary: 'Legacy route: get my payslips (APPROVED and PAID runs only)' })
  @ApiQuery({ name: 'year', required: false, type: Number })
  async getMyPayslipsLegacy(
    @Request() req: AuthenticatedRequest,
    @Query('year', new DefaultValuePipe(0), ParseIntPipe) year?: number
  ) {
    const employeeId = await this.getEmployeeIdFromUser(req.user.id);
    return this.payrollService.findEmployeePayslips(employeeId, year || undefined, {
      releasedOnly: true,
    });
  }

  private async getEmployeeIdFromUser(userId: string): Promise<string> {
    const employee = await this.prisma.employee.findFirst({
      where: { userId },
    });
    if (!employee) {
      throw new NotFoundException('Employee record not found for user');
    }
    return employee.id;
  }
}
