import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { AdminConfigService } from '../../admin-config/admin-config.service';
import { isScheduledReportLedgerSwitchOn, LEDGER_LIMITS } from './scheduled-delivery.config';

/** Which path sends a company's scheduled reports right now. */
export type SchedulePipeline = 'LEDGER' | 'LEGACY' | 'SETTLING';

/**
 * Feature flag for the delivery ledger (D6): a global emergency switch (env) plus a
 * per-company flag (Company.settings.reports.scheduledDeliveryLedger, via AdminConfigService).
 * Enforced on the backend by both schedulers:
 * - ReportsService.executeDueSchedules (existing path) handles a company only when this says LEGACY.
 * - ScheduledReportLedgerService claims runs only for companies where this says LEDGER.
 * For FLAG_SETTLE minutes after a company flag changes, neither path takes new runs for that
 * company (SETTLING); due schedules stay due and go out once the window ends.
 */
@Injectable()
export class ScheduledReportDeliveryFlagService {
  private readonly logger = new Logger(ScheduledReportDeliveryFlagService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly adminConfig: AdminConfigService
  ) {}

  isGlobalSwitchOn(): boolean {
    return isScheduledReportLedgerSwitchOn();
  }

  async getCompanyFlag(companyId: string) {
    return this.adminConfig.getScheduledReportDeliveryLedger(companyId);
  }

  async setCompanyFlag(companyId: string, enabled: boolean, changedById: string | null) {
    return this.adminConfig.setScheduledReportDeliveryLedger(companyId, enabled, changedById);
  }

  pipelineFor(flag: { enabled: boolean; changedAt: Date | null }, now: Date): SchedulePipeline {
    if (!this.isGlobalSwitchOn()) return 'LEGACY';
    const settling =
      flag.changedAt !== null &&
      now.getTime() - flag.changedAt.getTime() < LEDGER_LIMITS.flagSettleMs;
    if (settling) return 'SETTLING';
    return flag.enabled ? 'LEDGER' : 'LEGACY';
  }

  /** Per-tick cache avoids one company lookup per schedule. */
  async resolvePipeline(
    companyId: string,
    now: Date,
    cache?: Map<string, SchedulePipeline>
  ): Promise<SchedulePipeline> {
    if (!this.isGlobalSwitchOn()) return 'LEGACY';
    const cached = cache?.get(companyId);
    if (cached) return cached;
    let pipeline: SchedulePipeline;
    try {
      pipeline = this.pipelineFor(await this.getCompanyFlag(companyId), now);
    } catch (error) {
      // Unknown flag state: send nothing this tick rather than risk both paths sending.
      this.logger.warn(
        `Could not read the delivery-ledger flag for company ${companyId}; skipping its schedules this tick. ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      pipeline = 'SETTLING';
    }
    cache?.set(companyId, pipeline);
    return pipeline;
  }

  /** Companies whose new runs go to the ledger now (flag on, settled, global switch on). */
  async listLedgerCompanyIds(now: Date): Promise<string[]> {
    if (!this.isGlobalSwitchOn()) return [];
    const companies = await this.adminConfig.listCompaniesWithScheduledReportDeliveryLedger();
    return companies
      .filter(
        company =>
          this.pipelineFor({ enabled: true, changedAt: company.changedAt }, now) === 'LEDGER'
      )
      .map(company => company.companyId);
  }

  /**
   * True when the ledger already claimed this schedule's period. The existing path checks
   * this just before sending, so it never sends a period the ledger owns.
   */
  async hasLedgerRun(scheduleId: string, periodKey: string): Promise<boolean> {
    const run = await this.prisma.runAsSystem(() =>
      this.prisma.scheduledReportRun.findFirst({
        where: { scheduleId, periodKey },
        select: { id: true },
      })
    );
    return Boolean(run);
  }
}
