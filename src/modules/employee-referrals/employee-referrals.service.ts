import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CandidateSource, Prisma, ReferralStatus } from '@prisma/client';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  assertRecordInTenant,
  resolveTenantScopeCompanyId,
} from '../../common/utils/tenant-scope.util';
import { NotificationsService } from '../notifications/notifications.service';
import {
  CreateReferralDto,
  FilterReferralsDto,
  ProcessRewardDto,
  UpdateReferralMilestoneDto,
  UpdateReferralStatusDto,
  UpsertReferralPolicyDto,
} from './dto';

@Injectable()
export class EmployeeReferralsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService
  ) {}

  async create(referrerId: string, dto: CreateReferralDto) {
    const existing = await this.prisma.employeeReferral.findUnique({
      where: {
        referrerId_candidateId: {
          referrerId,
          candidateId: dto.candidateId,
        },
      },
    });

    if (existing) {
      throw new ConflictException('You have already referred this candidate');
    }

    const existingCandidateReferral = await this.prisma.employeeReferral.findFirst({
      where: { candidateId: dto.candidateId },
      select: { id: true, referrerId: true, status: true },
    });

    if (existingCandidateReferral) {
      throw new ConflictException('Candidate is already present in referral pipeline');
    }

    const referrer = await this.prisma.employee.findUnique({
      where: { id: referrerId },
      select: { id: true, companyId: true, firstName: true, lastName: true, workEmail: true },
    });
    if (!referrer) {
      throw new NotFoundException('Referrer employee not found');
    }

    // Tenant scope is anchored to the referrer's own company (resolved
    // server-side from the authenticated employee). Both the candidate whose
    // source attribution we overwrite and the optional requisition we attach
    // to MUST belong to that company; otherwise this is a cross-tenant IDOR
    // (CWE-639) — an employee referring against another tenant's requisition
    // or hijacking the source of an arbitrary global candidate.
    const referrerCompanyId = referrer.companyId;

    const candidate = await this.prisma.candidate.findUnique({
      where: { id: dto.candidateId },
      select: { id: true, companyId: true },
    });
    if (!candidate) {
      throw new NotFoundException('Candidate not found');
    }
    assertRecordInTenant(referrerCompanyId, candidate.companyId);

    if (dto.requisitionId) {
      const requisition = await this.prisma.jobRequisition.findUnique({
        where: { id: dto.requisitionId },
        select: { id: true, companyId: true },
      });
      if (!requisition) {
        throw new NotFoundException('Requisition not found');
      }
      assertRecordInTenant(referrerCompanyId, requisition.companyId);
    }

    const activePolicy = await this.getActivePolicy(referrer.companyId);
    const referralCode = await this.generateReferralCode(referrerId);
    const milestones = this.initializeMilestones(activePolicy?.milestoneRules);

    await this.prisma.candidate.update({
      where: { id: dto.candidateId },
      data: { source: CandidateSource.REFERRAL, sourceDetail: referralCode },
    });

    const referral = await this.prisma.employeeReferral.create({
      data: {
        referrerId,
        candidateId: dto.candidateId,
        requisitionId: dto.requisitionId,
        status: ReferralStatus.SUBMITTED,
        referralCode,
        rewardTier: this.resolveRewardTier(activePolicy?.tierRules, 0),
        currentMilestone: milestones[0]?.name || 'SUBMITTED',
        milestones: this.toJsonValue(milestones),
        policySnapshot: this.toJsonValue(activePolicy || null),
        statusHistory: this.toJsonValue([
          {
            status: ReferralStatus.SUBMITTED,
            changedAt: new Date().toISOString(),
            remarks: 'Referral submitted',
          },
        ]),
      },
      include: {
        referrer: { select: { id: true, firstName: true, lastName: true, workEmail: true } },
        candidate: { select: { id: true, firstName: true, lastName: true, email: true } },
        requisition: { select: { id: true, title: true, requisitionCode: true } },
      },
    });

    await this.sendReferralNotification(referrer.workEmail, {
      subject: 'Referral submitted successfully',
      message: `Referral ${referral.referralCode || referral.id} has been submitted for ${referral.candidate.firstName} ${referral.candidate.lastName}.`,
    });

    return referral;
  }

  /**
   * Resolve the company scope a request must use. Non-super-admin actors are
   * bound to their own company and may not read another company's referral
   * data; super-admins may target any company (or all, when omitted).
   */
  private resolveCompanyScope(
    requestedCompanyId?: string,
    actor?: AuthenticatedUser
  ): string | null {
    const actorCompanyId = resolveTenantScopeCompanyId(actor);
    const requested =
      typeof requestedCompanyId === 'string' && requestedCompanyId.trim()
        ? requestedCompanyId.trim()
        : null;

    if (actorCompanyId) {
      if (requested && requested !== actorCompanyId) {
        throw new ForbiddenException('Cross-company referral access is not allowed');
      }
      return actorCompanyId;
    }

    // Super-admin / unscoped client: honour the requested company verbatim.
    return requested;
  }

  async findAll(filters: FilterReferralsDto, actor?: AuthenticatedUser) {
    const companyId = this.resolveCompanyScope(filters.companyId, actor);
    const where: Prisma.EmployeeReferralWhereInput = {};
    if (filters.referrerId) where.referrerId = filters.referrerId;
    if (filters.status) where.status = filters.status;
    if (companyId) where.referrer = { companyId };

    return this.prisma.employeeReferral.findMany({
      where,
      include: {
        referrer: {
          select: { id: true, firstName: true, lastName: true, workEmail: true, companyId: true },
        },
        candidate: { select: { id: true, firstName: true, lastName: true, email: true } },
        requisition: { select: { id: true, title: true, requisitionCode: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findMyReferrals(referrerId: string) {
    return this.findAll({ referrerId });
  }

  async findOne(id: string, actor?: AuthenticatedUser) {
    const referral = await this.prisma.employeeReferral.findUnique({
      where: { id },
      include: {
        referrer: {
          select: { id: true, firstName: true, lastName: true, workEmail: true, companyId: true },
        },
        candidate: true,
        requisition: true,
      },
    });

    if (!referral) {
      throw new NotFoundException('Referral not found');
    }

    this.assertReferralInActorScope(referral.referrer?.companyId, actor);

    return referral;
  }

  private assertReferralInActorScope(
    referralCompanyId: string | null | undefined,
    actor?: AuthenticatedUser
  ) {
    const companyId = resolveTenantScopeCompanyId(actor);
    if (!companyId) {
      return;
    }

    if ((referralCompanyId || null) !== companyId) {
      // Do not leak existence of cross-tenant referrals.
      throw new NotFoundException('Referral not found');
    }
  }

  async updateStatus(id: string, dto: UpdateReferralStatusDto, actor?: AuthenticatedUser) {
    const referral = await this.findOne(id, actor);
    const statusHistory = this.toArray(referral.statusHistory);
    statusHistory.push({
      status: dto.status,
      changedAt: new Date().toISOString(),
      remarks: dto.remarks,
    });

    const updated = await this.prisma.employeeReferral.update({
      where: { id },
      data: {
        status: dto.status,
        currentMilestone: this.statusToMilestone(dto.status),
        statusHistory: this.toJsonValue(statusHistory),
      },
      include: {
        referrer: { select: { workEmail: true } },
        candidate: { select: { firstName: true, lastName: true } },
      },
    });

    await this.sendReferralNotification(updated.referrer.workEmail, {
      subject: 'Referral status updated',
      message: `Referral status for ${updated.candidate.firstName} ${updated.candidate.lastName} is now ${dto.status}.`,
    });

    return updated;
  }

  async updateMilestone(id: string, dto: UpdateReferralMilestoneDto, actor?: AuthenticatedUser) {
    const referral = await this.findOne(id, actor);
    const milestones = this.toArray(referral.milestones);
    const now = new Date().toISOString();

    const milestone = milestones.find(item => item.name === dto.milestone);
    if (milestone) {
      milestone.completedAt = now;
      milestone.remarks = dto.remarks;
    } else {
      milestones.push({
        name: dto.milestone,
        completedAt: now,
        remarks: dto.remarks,
      });
    }

    return this.prisma.employeeReferral.update({
      where: { id },
      data: {
        currentMilestone: dto.milestone,
        milestones: this.toJsonValue(milestones),
      },
    });
  }

  async processReward(id: string, dto: ProcessRewardDto, actor?: AuthenticatedUser) {
    const referral = await this.findOne(id, actor);

    if (referral.status !== ReferralStatus.HIRED) {
      throw new ConflictException('Can only process reward for hired referrals');
    }

    const policySnapshot = this.toObject(referral.policySnapshot);
    const computedAmount =
      dto.bonusAmount ?? this.resolveBonusAmount(policySnapshot, referral.rewardTier);
    const statusHistory = this.toArray(referral.statusHistory);
    statusHistory.push({
      status: ReferralStatus.REWARDED,
      changedAt: new Date().toISOString(),
      remarks: `Reward processed: ${computedAmount}`,
    });

    const updated = await this.prisma.employeeReferral.update({
      where: { id },
      data: {
        bonusAmount: computedAmount,
        bonusPaidAt: new Date(),
        status: ReferralStatus.REWARDED,
        currentMilestone: 'BONUS_PAID',
        statusHistory: this.toJsonValue(statusHistory),
      },
      include: {
        referrer: { select: { workEmail: true } },
      },
    });

    await this.sendReferralNotification(updated.referrer.workEmail, {
      subject: 'Referral reward processed',
      message: `Referral reward of ${computedAmount} has been processed.`,
    });

    return updated;
  }

  async getLeaderboard(companyId?: string, actor?: AuthenticatedUser) {
    const scopedCompanyId = this.resolveCompanyScope(companyId, actor);
    const referrals = await this.prisma.employeeReferral.groupBy({
      by: ['referrerId'],
      where: {
        status: { in: [ReferralStatus.HIRED, ReferralStatus.REWARDED] },
        ...(scopedCompanyId ? { referrer: { companyId: scopedCompanyId } } : {}),
      },
      _count: { id: true },
      _sum: { bonusAmount: true },
      orderBy: [{ _count: { id: 'desc' } }],
      take: 20,
    });

    const referrerIds = referrals.map(item => item.referrerId);
    const employees = await this.prisma.employee.findMany({
      where: { id: { in: referrerIds } },
      select: { id: true, firstName: true, lastName: true, departmentId: true },
    });

    return referrals.map((entry, index) => ({
      rank: index + 1,
      employee: employees.find(employee => employee.id === entry.referrerId) || null,
      hiredCount: entry._count.id,
      totalReward: Number(entry._sum.bonusAmount || 0),
    }));
  }

  async getReferralReports(companyId?: string, actor?: AuthenticatedUser) {
    const scopedCompanyId = this.resolveCompanyScope(companyId, actor);
    const [byStatus, byMonth, rewardSummary] = await Promise.all([
      this.prisma.employeeReferral.groupBy({
        by: ['status'],
        where: scopedCompanyId ? { referrer: { companyId: scopedCompanyId } } : undefined,
        _count: { id: true },
      }),
      this.prisma.employeeReferral.findMany({
        where: scopedCompanyId ? { referrer: { companyId: scopedCompanyId } } : undefined,
        select: { createdAt: true, status: true },
      }),
      this.prisma.employeeReferral.aggregate({
        where: {
          ...(scopedCompanyId ? { referrer: { companyId: scopedCompanyId } } : {}),
          status: ReferralStatus.REWARDED,
        },
        _sum: { bonusAmount: true },
        _count: { id: true },
      }),
    ]);

    const monthly = new Map<string, { total: number; hired: number; rewarded: number }>();
    for (const referral of byMonth) {
      const key = `${referral.createdAt.getFullYear()}-${String(referral.createdAt.getMonth() + 1).padStart(2, '0')}`;
      const row = monthly.get(key) || { total: 0, hired: 0, rewarded: 0 };
      row.total += 1;
      if (referral.status === ReferralStatus.HIRED) row.hired += 1;
      if (referral.status === ReferralStatus.REWARDED) row.rewarded += 1;
      monthly.set(key, row);
    }

    return {
      byStatus: byStatus.map(item => ({ status: item.status, count: item._count.id })),
      monthlyTrend: Array.from(monthly.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([month, values]) => ({ month, ...values })),
      rewardSummary: {
        rewardedReferrals: rewardSummary._count.id,
        totalRewardPaid: Number(rewardSummary._sum.bonusAmount || 0),
      },
    };
  }

  async getPolicies(companyId?: string, actor?: AuthenticatedUser) {
    const scopedCompanyId = this.resolveCompanyScope(companyId, actor);
    return this.prisma.referralPolicy.findMany({
      where: scopedCompanyId ? { companyId: scopedCompanyId } : undefined,
      orderBy: [{ isActive: 'desc' }, { updatedAt: 'desc' }],
    });
  }

  async getPolicy(id: string, actor?: AuthenticatedUser) {
    const policy = await this.prisma.referralPolicy.findUnique({ where: { id } });
    if (!policy) {
      throw new NotFoundException('Referral policy not found');
    }

    const companyId = resolveTenantScopeCompanyId(actor);
    if (companyId && policy.companyId !== companyId) {
      throw new NotFoundException('Referral policy not found');
    }

    return policy;
  }

  async upsertPolicy(
    createdByEmployeeId: string | undefined,
    dto: UpsertReferralPolicyDto,
    actor?: AuthenticatedUser
  ) {
    // Prevent creating/replacing another company's referral policy.
    this.resolveCompanyScope(dto.companyId, actor);

    if (dto.isActive ?? true) {
      await this.prisma.referralPolicy.updateMany({
        where: { companyId: dto.companyId, isActive: true },
        data: { isActive: false },
      });
    }

    return this.prisma.referralPolicy.create({
      data: {
        companyId: dto.companyId,
        name: dto.name,
        description: dto.description,
        isActive: dto.isActive ?? true,
        bonusPolicy: this.toJsonValue(dto.bonusPolicy || {}),
        tierRules: this.toJsonValue(dto.tierRules || {}),
        milestoneRules: this.toJsonValue(dto.milestoneRules || {}),
        leaderboardEnabled: dto.leaderboardEnabled ?? true,
        createdByEmployeeId,
      },
    });
  }

  private async getActivePolicy(companyId: string) {
    return this.prisma.referralPolicy.findFirst({
      where: { companyId, isActive: true },
      orderBy: { updatedAt: 'desc' },
    });
  }

  private resolveRewardTier(tierRulesRaw: unknown, hiredCount: number): string {
    const tierRules = this.toObject(tierRulesRaw);
    const tierEntries = Object.entries(tierRules)
      .map(([name, threshold]) => ({ name, threshold: Number(threshold || 0) }))
      .filter(entry => Number.isFinite(entry.threshold))
      .sort((a, b) => a.threshold - b.threshold);

    let tier = 'DEFAULT';
    for (const entry of tierEntries) {
      if (hiredCount >= entry.threshold) {
        tier = entry.name;
      }
    }
    return tier;
  }

  private resolveBonusAmount(policySnapshot: Record<string, unknown>, rewardTier: string | null) {
    const bonusPolicy = this.toObject(policySnapshot.bonusPolicy);
    const tierBonus = this.toObject(bonusPolicy.tierBonus);
    if (rewardTier && typeof tierBonus[rewardTier] === 'number') {
      return Number(tierBonus[rewardTier]);
    }

    if (typeof bonusPolicy.defaultAmount === 'number') {
      return Number(bonusPolicy.defaultAmount);
    }
    return 0;
  }

  private initializeMilestones(milestoneRulesRaw: unknown) {
    const milestoneRules = this.toObject(milestoneRulesRaw);
    const milestones = Object.keys(milestoneRules).map(name => ({
      name,
      rule: milestoneRules[name],
      completedAt: null,
    }));

    if (milestones.length === 0) {
      return [
        { name: 'SUBMITTED', rule: 'Referral submitted', completedAt: null },
        { name: 'UNDER_REVIEW', rule: 'Referral reviewed', completedAt: null },
        { name: 'HIRED', rule: 'Candidate hired', completedAt: null },
        { name: 'BONUS_PAID', rule: 'Reward paid', completedAt: null },
      ];
    }

    return milestones;
  }

  private statusToMilestone(status: ReferralStatus) {
    switch (status) {
      case ReferralStatus.SUBMITTED:
        return 'SUBMITTED';
      case ReferralStatus.SCREENING:
      case ReferralStatus.UNDER_REVIEW:
        return 'UNDER_REVIEW';
      case ReferralStatus.SHORTLISTED:
      case ReferralStatus.INTERVIEWING:
        return 'INTERVIEWING';
      case ReferralStatus.HIRED:
        return 'HIRED';
      case ReferralStatus.REWARDED:
        return 'BONUS_PAID';
      case ReferralStatus.REJECTED:
      case ReferralStatus.NOT_SELECTED:
        return 'CLOSED';
      default:
        return status;
    }
  }

  private async generateReferralCode(referrerId: string) {
    const token = `${referrerId.slice(0, 4)}${Date.now().toString(36).toUpperCase()}`;
    return `REF-${token}`;
  }

  private async sendReferralNotification(
    email: string | null,
    payload: { subject: string; message: string }
  ) {
    if (!email) {
      return;
    }

    await this.notificationsService.sendSystemNotification({
      subject: payload.subject,
      message: payload.message,
      emailRecipients: [email],
    });
  }

  private toObject(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return {};
    }
    return { ...(value as Record<string, unknown>) };
  }

  private toArray(value: unknown): Array<Record<string, any>> {
    if (!Array.isArray(value)) {
      return [];
    }
    return value
      .filter((item): item is Record<string, any> =>
        Boolean(item && typeof item === 'object' && !Array.isArray(item))
      )
      .map(item => ({ ...item }));
  }

  private toJsonValue(
    value: unknown
  ): Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput | undefined {
    if (value === undefined) {
      return undefined;
    }
    if (value === null) {
      return Prisma.JsonNull;
    }
    return value as Prisma.InputJsonValue;
  }
}
