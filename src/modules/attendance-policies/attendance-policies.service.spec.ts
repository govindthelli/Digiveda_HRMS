import { NotFoundException } from '@nestjs/common';
import { AttendancePoliciesService } from './attendance-policies.service';

describe('AttendancePoliciesService', () => {
  const prisma = {
    attendancePolicy: {
      upsert: jest.fn(),
      findUnique: jest.fn(),
    },
    attendanceAlert: {
      findUnique: jest.fn(),
      update: jest.fn(),
    },
  };

  let service: AttendancePoliciesService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new AttendancePoliciesService(prisma as any);
  });

  it('normalizes late reason categories and mappings before upserting a policy', async () => {
    prisma.attendancePolicy.upsert.mockResolvedValue({ id: 'policy-1' });

    await service.upsertPolicy({
      companyId: 'company-1',
      lateReasonCategories: ['Traffic Delay', 'medical emergency'],
      lateReasonCategoryMappings: {
        'client visit': 'Business Travel',
      },
    } as any);

    expect(prisma.attendancePolicy.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          latePenaltyRules: expect.objectContaining({
            allowedReasonCategories: ['TRAFFIC_DELAY', 'MEDICAL_EMERGENCY'],
            reasonCategoryMappings: {
              CLIENT_VISIT: 'BUSINESS_TRAVEL',
            },
          }),
        }),
      })
    );
  });

  it('rejects resolving an unknown attendance alert', async () => {
    prisma.attendanceAlert.findUnique.mockResolvedValue(null);

    await expect(service.resolveAlert('missing', 'emp-1')).rejects.toBeInstanceOf(
      NotFoundException
    );
  });
});
