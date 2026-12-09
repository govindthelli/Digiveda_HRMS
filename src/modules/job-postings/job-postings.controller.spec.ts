import { JobPostingsController } from './job-postings.controller';

describe('JobPostingsController', () => {
  let controller: JobPostingsController;
  let service: {
    applyFromCareerPortal: jest.Mock;
    confirmCareerPortalApplication: jest.Mock;
  };

  beforeEach(() => {
    service = {
      applyFromCareerPortal: jest.fn(),
      confirmCareerPortalApplication: jest.fn(),
    };

    controller = new JobPostingsController(service as any);
  });

  it('forwards public application requests with request metadata', async () => {
    const dto = { firstName: 'Jane', lastName: 'Doe', email: 'jane@example.com' };
    const request = {
      ip: '::ffff:203.0.113.10',
      headers: { 'user-agent': 'Jest Agent' },
      socket: { remoteAddress: null },
    };

    await controller.applyFromCareerPortal('platform-engineer', dto as any, request as any);

    expect(service.applyFromCareerPortal).toHaveBeenCalledWith(
      'platform-engineer',
      dto,
      {
        ipAddress: '203.0.113.10',
        userAgent: 'Jest Agent',
      },
      false
    );
  });

  it('delegates verification token confirmation', async () => {
    await controller.verifyCareerPortalApplication('token-123');

    expect(service.confirmCareerPortalApplication).toHaveBeenCalledWith('token-123');
  });
});
