import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import {
  DistributedJobLockService,
  DistributedJobLockUnavailableError,
} from '../../common/services/distributed-job-lock.service';
import { isDevRunnerEnabled } from './dev-runner';
import { JobPostingsService } from './job-postings.service';

/**
 * Daily due-date pass. Uses the same Nest scheduler and distributed lock as the
 * portal worker, but it is not inside the every-minute portal loop. Portal sending
 * can be switched off without skipping this close.
 *
 * 00:15 IST is after the due date has ended. The due date itself stays open all day.
 */
@Injectable()
export class JobPostingDueDateScheduler {
  private readonly logger = new Logger(JobPostingDueDateScheduler.name);

  constructor(
    private readonly jobPostings: JobPostingsService,
    private readonly locks: DistributedJobLockService
  ) {}

  @Cron('15 0 * * *', { timeZone: 'Asia/Kolkata' })
  async runDaily(): Promise<void> {
    await this.runPass(new Date());
  }

  /**
   * The Redis lock stays required. A missing lock runs the pass only when
   * ENABLE_DEV_RUNNERS=true. Otherwise the skip is stored on each company
   * that has auto-close on.
   */
  async runPass(now: Date): Promise<void> {
    try {
      const outcome = await this.locks.runExclusive(
        'job-posting-due-date-close',
        () => this.jobPostings.closeDuePostings(now, { lock: 'redis' }),
        15 * 60 * 1000
      );
      if (!outcome.executed) {
        this.logger.debug('Job posting due-date pass skipped because another worker holds the lock');
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'unknown error';
      const unlockedDev = error instanceof DistributedJobLockUnavailableError && isDevRunnerEnabled();
      if (unlockedDev) {
        this.logger.warn(`Redis lock unavailable (${message}). Running the due-date pass without a lock because ENABLE_DEV_RUNNERS=true.`);
        await this.jobPostings.closeDuePostings(now, { lock: 'unlocked-dev' });
        return;
      }
      this.logger.warn(`Job posting due-date pass skipped: ${message}`);
      await this.jobPostings.recordAutoCloseSkipped(message);
    }
  }
}
