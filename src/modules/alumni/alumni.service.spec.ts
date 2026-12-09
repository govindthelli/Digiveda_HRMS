import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AlumniStatus } from '@prisma/client';
import { AlumniService } from './alumni.service';

describe('AlumniService', () => {
  let service: AlumniService;
  let prisma: any;
  let notificationsService: any;

  beforeEach(() => {
    prisma = {
      resignation: {
        findUnique: jest.fn(),
      },
      alumniProfile: {
        findMany: jest.fn(),
        findUnique: jest.fn(),
        upsert: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
      },
      alumniCommunication: {
        create: jest.fn(),
        createMany: jest.fn(),
        findMany: jest.fn(),
      },
    };
    notificationsService = {
      sendSystemNotification: jest.fn().mockResolvedValue({
        emailSent: 1,
        smsSent: 0,
        pushSent: 0,
        errors: [],
      }),
    };
    service = new AlumniService(prisma, notificationsService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('rejects alumni profile creation for non-accepted resignations', async () => {
    prisma.resignation.findUnique.mockResolvedValue({
      id: 'resignation-1',
      employeeId: 'employee-1',
      status: 'SUBMITTED',
      employee: { workEmail: 'employee@example.com', personalEmail: null },
      exitInterview: { isRehireEligible: true },
    });

    await expect(service.create({ resignationId: 'resignation-1' })).rejects.toBeInstanceOf(
      BadRequestException
    );
    expect(prisma.alumniProfile.upsert).not.toHaveBeenCalled();
  });

  it('blocks creating an alumni profile against a resignation in another company', async () => {
    prisma.resignation.findUnique.mockResolvedValue({
      id: 'resignation-1',
      employeeId: 'employee-1',
      status: 'ACCEPTED',
      employee: { companyId: 'other-company', workEmail: 'e@example.com', personalEmail: null },
      exitInterview: { isRehireEligible: true },
    });

    await expect(
      service.create({ resignationId: 'resignation-1' }, 'company-1')
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.alumniProfile.upsert).not.toHaveBeenCalled();
  });

  it('rejects one-to-one communication for opted-out alumni', async () => {
    prisma.alumniProfile.findUnique.mockResolvedValue({
      id: 'alumni-1',
      networkOptIn: false,
      resignation: {
        employee: {
          workEmail: 'alumni@example.com',
          personalEmail: null,
          mobileWork: null,
          mobilePersonal: null,
        },
      },
    });

    await expect(
      service.sendCommunication('alumni-1', {
        subject: 'Hello',
        message: 'Message',
      })
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(notificationsService.sendSystemNotification).not.toHaveBeenCalled();
  });

  it('broadcasts only active opted-in alumni by default and writes communication history', async () => {
    prisma.alumniProfile.findMany.mockResolvedValue([
      {
        id: 'alumni-1',
        communicationEmail: 'alumni1@example.com',
        resignation: {
          employee: {
            workEmail: 'work1@example.com',
            personalEmail: null,
            mobileWork: '111',
            mobilePersonal: null,
          },
        },
      },
      {
        id: 'alumni-2',
        communicationEmail: null,
        resignation: {
          employee: {
            workEmail: null,
            personalEmail: 'alumni2@example.com',
            mobileWork: null,
            mobilePersonal: '222',
          },
        },
      },
    ]);
    prisma.alumniCommunication.createMany.mockResolvedValue({ count: 2 });
    prisma.alumniProfile.updateMany.mockResolvedValue({ count: 2 });

    const result = await service.sendBulkCommunication(
      {
        subject: 'Alumni meetup',
        message: 'Join us',
        channel: 'BOTH',
      },
      'hr-user'
    );

    expect(prisma.alumniProfile.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: AlumniStatus.ACTIVE,
          networkOptIn: true,
        }),
      })
    );
    expect(notificationsService.sendSystemNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        emailRecipients: ['alumni1@example.com', 'alumni2@example.com'],
        smsRecipients: ['111', '222'],
        // Broadcast: Bcc batches, so alumni do not see each other's addresses.
        deliveryMode: 'BULK',
      })
    );
    expect(prisma.alumniCommunication.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({ alumniProfileId: 'alumni-1', sentById: 'hr-user' }),
        expect.objectContaining({ alumniProfileId: 'alumni-2', sentById: 'hr-user' }),
      ],
    });
    expect(result).toEqual(
      expect.objectContaining({
        targetedProfiles: 2,
        emailRecipients: 2,
        smsRecipients: 2,
        communicationsCreated: 2,
      })
    );
  });

  it('throws not found for missing alumni profile lookup', async () => {
    prisma.alumniProfile.findUnique.mockResolvedValue(null);

    await expect(service.findOne('missing')).rejects.toBeInstanceOf(NotFoundException);
  });
});
