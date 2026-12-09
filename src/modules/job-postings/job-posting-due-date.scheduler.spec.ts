import { DistributedJobLockUnavailableError } from '../../common/services/distributed-job-lock.service';
import { JobPostingDueDateScheduler } from './job-posting-due-date.scheduler';

describe('JobPostingDueDateScheduler', () => {
  const now = new Date('2026-11-27T18:30:00.000Z');

  it('runs the pass without a lock only when ENABLE_DEV_RUNNERS=true', async () => {
    const previous = process.env.ENABLE_DEV_RUNNERS;
    process.env.ENABLE_DEV_RUNNERS = 'true';
    const jobPostings = {
      closeDuePostings: jest.fn().mockResolvedValue({ closed: 1, postingIds: ['posting-1'] }),
      recordAutoCloseSkipped: jest.fn(),
    };
    const locks = {
      runExclusive: jest.fn().mockRejectedValue(
        new DistributedJobLockUnavailableError('Redis is not configured', 'acquire', false)
      ),
    };
    const scheduler = new JobPostingDueDateScheduler(jobPostings as any, locks as any);

    try {
      await scheduler.runPass(now);
    } finally {
      if (previous === undefined) delete process.env.ENABLE_DEV_RUNNERS;
      else process.env.ENABLE_DEV_RUNNERS = previous;
    }

    expect(jobPostings.closeDuePostings).toHaveBeenCalledWith(now, { lock: 'unlocked-dev' });
    expect(jobPostings.recordAutoCloseSkipped).not.toHaveBeenCalled();
  });

  it('records a skipped run when the lock is unavailable and the flag is off', async () => {
    const previous = process.env.ENABLE_DEV_RUNNERS;
    delete process.env.ENABLE_DEV_RUNNERS;
    const jobPostings = {
      closeDuePostings: jest.fn(),
      recordAutoCloseSkipped: jest.fn(),
    };
    const locks = {
      runExclusive: jest.fn().mockRejectedValue(
        new DistributedJobLockUnavailableError('Redis is not configured', 'acquire', false)
      ),
    };
    const scheduler = new JobPostingDueDateScheduler(jobPostings as any, locks as any);

    try {
      await scheduler.runPass(now);
    } finally {
      if (previous === undefined) delete process.env.ENABLE_DEV_RUNNERS;
      else process.env.ENABLE_DEV_RUNNERS = previous;
    }

    expect(jobPostings.closeDuePostings).not.toHaveBeenCalled();
    expect(jobPostings.recordAutoCloseSkipped).toHaveBeenCalledWith(
      'Distributed background job locking is unavailable during acquire: Redis is not configured'
    );
  });

  it('ignores ENABLE_DEV_RUNNERS when NODE_ENV is production', async () => {
    const previousFlag = process.env.ENABLE_DEV_RUNNERS;
    const previousEnv = process.env.NODE_ENV;
    process.env.ENABLE_DEV_RUNNERS = 'true';
    process.env.NODE_ENV = 'production';
    const jobPostings = {
      closeDuePostings: jest.fn(),
      recordAutoCloseSkipped: jest.fn(),
    };
    const locks = {
      runExclusive: jest.fn().mockRejectedValue(
        new DistributedJobLockUnavailableError('Redis is not configured', 'acquire', false)
      ),
    };
    const scheduler = new JobPostingDueDateScheduler(jobPostings as any, locks as any);

    try {
      await scheduler.runPass(now);
    } finally {
      if (previousFlag === undefined) delete process.env.ENABLE_DEV_RUNNERS;
      else process.env.ENABLE_DEV_RUNNERS = previousFlag;
      if (previousEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previousEnv;
    }

    expect(jobPostings.closeDuePostings).not.toHaveBeenCalled();
    expect(jobPostings.recordAutoCloseSkipped).toHaveBeenCalled();
  });
});
