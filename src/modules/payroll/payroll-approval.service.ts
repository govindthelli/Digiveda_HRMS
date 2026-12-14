import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PayrollStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma';
import { decidePayrollTransition, PayrollFlowAction } from './payroll-approval-flow';
import { calendarDateKey } from './payroll-salary-period';

type Actor = { userId: string; roleCode: string; username?: string | null };

@Injectable()
export class PayrollApprovalService {
  constructor(private readonly prisma: PrismaService) {}

  submit(runId: string, actor: Actor, remarks?: string) {
    return this.transition(runId, actor, 'SUBMIT', remarks);
  }

  verify(runId: string, actor: Actor, remarks?: string) {
    return this.transition(runId, actor, 'HR_VERIFY', remarks);
  }

  finalApprove(runId: string, actor: Actor, remarks?: string) {
    return this.transition(runId, actor, 'FINAL_APPROVE', remarks);
  }

  reject(runId: string, actor: Actor, reason: string) {
    return this.transition(runId, actor, 'REJECT', reason);
  }

  unlock(runId: string, actor: Actor, reason: string) {
    return this.transition(runId, actor, 'UNLOCK', reason);
  }

  timeline(runId: string) {
    return this.prisma.payrollApprovalLog.findMany({
      where: { payrollRunId: runId },
      orderBy: { createdAt: 'asc' },
    });
  }

  private async assertPayslipsMatchLastWorkingDate(run: {
    id: string;
    companyId: string;
    cycleType?: string | null;
  }) {
    if ((run.cycleType ?? 'MONTHLY') !== 'MONTHLY') {
      return;
    }
    if (!this.prisma.payslip?.findMany || !this.prisma.company?.findUnique) {
      return;
    }
    const company = await this.prisma.company.findUnique({
      where: { id: run.companyId },
      select: { timezone: true },
    });
    const timeZone = company?.timezone || 'Asia/Kolkata';
    const payslips = (await this.prisma.payslip.findMany({
      where: { payrollRunId: run.id, reversedAt: null },
      select: {
        taxBreakdown: true,
        employee: { select: { employeeCode: true, lastWorkingDate: true } },
      },
    })) ?? [];
    const stale: string[] = [];
    for (const payslip of Array.isArray(payslips) ? payslips : []) {
      const breakdown = payslip.taxBreakdown;
      const recorded =
        breakdown && typeof breakdown === 'object' && 'employmentLastWorkingDate' in breakdown
          ? ((breakdown as { employmentLastWorkingDate?: string | null }).employmentLastWorkingDate ??
            null)
          : null;
      const current = payslip.employee?.lastWorkingDate
        ? calendarDateKey(new Date(payslip.employee.lastWorkingDate), timeZone)
        : null;
      if (recorded !== current) {
        stale.push(payslip.employee?.employeeCode || 'employee');
      }
    }
    if (stale.length > 0) {
      throw new BadRequestException(
        `Reprocess payroll before approval. Last working date changed after the payslip was calculated for: ${stale.join(', ')}`
      );
    }
  }

  private async transition(
    runId: string,
    actor: Actor,
    action: PayrollFlowAction,
    remarks?: string
  ) {
    const run = await this.prisma.payrollRun.findUnique({ where: { id: runId } });
    if (!run) {
      throw new NotFoundException('Payroll run not found');
    }
    if (action === 'SUBMIT' || action === 'HR_VERIFY' || action === 'FINAL_APPROVE') {
      await this.assertPayslipsMatchLastWorkingDate(run);
    }
    const decision = decidePayrollTransition({
      action,
      roleCode: actor.roleCode,
      status: run.status,
      actorId: actor.userId,
      submittedById: run.submittedById,
      hrApprovedById: run.hrApprovedById,
      reason: remarks,
    });
    const now = new Date();
    const data: Prisma.PayrollRunUpdateInput = {
      status: decision.toStatus as PayrollStatus,
      ...(action === 'SUBMIT' ? { submittedById: actor.userId } : {}),
      ...(action === 'HR_VERIFY'
        ? { hrApprovedById: actor.userId, inputsFrozenAt: now }
        : {}),
      ...(decision.toStatus === 'PROCESSED' ? { inputsFrozenAt: null, lockedAt: null } : {}),
      ...(decision.toStatus === 'APPROVED' ? { approvedAt: now, approvedById: actor.userId, lockedAt: now } : {}),
    };
    const [updated] = await this.prisma.$transaction([
      this.prisma.payrollRun.update({ where: { id: runId }, data }),
      this.prisma.payrollApprovalLog.create({
        data: {
          companyId: run.companyId,
          payrollRunId: runId,
          fromStatus: run.status,
          toStatus: decision.toStatus as PayrollStatus,
          actorId: actor.userId,
          actorUsername: actor.username || null,
          role: actor.roleCode,
          action,
          isOverride: decision.isOverride,
          remarks: remarks?.trim() || null,
        },
      }),
    ]);
    return updated;
  }
}
