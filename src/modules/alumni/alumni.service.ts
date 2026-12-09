import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import { NotificationsService } from '../notifications/notifications.service';
import {
  CreateAlumniProfileDto,
  SendAlumniCommunicationDto,
  SendBulkAlumniCommunicationDto,
  UpdateAlumniProfileDto,
} from './dto';
import { AlumniStatus, Prisma } from '@prisma/client';

// Server-side page-size cap so a client-supplied `take` cannot request an
// unbounded result set, and a hard ceiling on a single broadcast so one request
// cannot fan out to every alumni in the tenant.
const MAX_PAGE_SIZE = 100;
const MAX_BROADCAST_RECIPIENTS = 500;

@Injectable()
export class AlumniService {
  constructor(
    private prisma: PrismaService,
    private notificationsService: NotificationsService
  ) {}

  // Clamp a client-supplied page size to [1, MAX_PAGE_SIZE]; default to the cap
  // when unspecified or invalid.
  private clampTake(take?: number): number {
    if (take === undefined || Number.isNaN(take) || take <= 0) {
      return MAX_PAGE_SIZE;
    }
    return Math.min(Math.floor(take), MAX_PAGE_SIZE);
  }

  async create(dto: CreateAlumniProfileDto, companyId?: string | null) {
    const resignation = await this.prisma.resignation.findUnique({
      where: { id: dto.resignationId },
      include: {
        employee: {
          select: {
            id: true,
            companyId: true,
            workEmail: true,
            personalEmail: true,
          },
        },
        exitInterview: {
          select: { isRehireEligible: true },
        },
      },
    });

    // Resignation has no companyId column; scope through the employee relation so
    // an HR user cannot create an alumni profile against another tenant's resignation.
    if (!resignation || (companyId && resignation.employee?.companyId !== companyId)) {
      throw new NotFoundException(`Resignation with ID ${dto.resignationId} not found`);
    }

    if (resignation.status !== 'ACCEPTED') {
      throw new BadRequestException('Alumni profile can be created only for accepted resignations');
    }

    return this.prisma.alumniProfile.upsert({
      where: { resignationId: dto.resignationId },
      create: {
        resignationId: dto.resignationId,
        employeeId: resignation.employeeId,
        networkOptIn: dto.networkOptIn ?? true,
        communicationEmail:
          dto.communicationEmail ||
          resignation.employee.workEmail ||
          resignation.employee.personalEmail ||
          null,
        rehireEligible: dto.rehireEligible ?? resignation.exitInterview?.isRehireEligible ?? true,
        status: dto.status || AlumniStatus.ACTIVE,
        notes: dto.notes,
      },
      update: {
        networkOptIn: dto.networkOptIn,
        communicationEmail: dto.communicationEmail,
        rehireEligible: dto.rehireEligible,
        status: dto.status,
        notes: dto.notes,
      },
    });
  }

  async findAll(params: {
    skip?: number;
    take?: number;
    status?: AlumniStatus;
    rehireEligible?: boolean;
    search?: string;
    companyId?: string | null;
  }) {
    const { skip, status, rehireEligible, search, companyId } = params;
    const take = this.clampTake(params.take);
    const where: Prisma.AlumniProfileWhereInput = {};
    if (status) where.status = status;
    if (rehireEligible !== undefined) where.rehireEligible = rehireEligible;
    // AlumniProfile has no companyId; scope through resignation -> employee.
    if (companyId) where.resignation = { employee: { companyId } };
    if (search) {
      where.OR = [
        { communicationEmail: { contains: search, mode: 'insensitive' } },
        {
          resignation: {
            employee: {
              firstName: { contains: search, mode: 'insensitive' },
            },
          },
        },
        {
          resignation: {
            employee: {
              lastName: { contains: search, mode: 'insensitive' },
            },
          },
        },
        {
          resignation: {
            employee: {
              employeeCode: { contains: search, mode: 'insensitive' },
            },
          },
        },
      ];
    }

    const [data, total] = await Promise.all([
      this.prisma.alumniProfile.findMany({
        where,
        skip,
        take,
        include: {
          resignation: {
            include: {
              employee: {
                select: {
                  id: true,
                  firstName: true,
                  lastName: true,
                  employeeCode: true,
                  department: true,
                },
              },
              exitInterview: {
                select: {
                  isRehireEligible: true,
                  rehireComments: true,
                },
              },
            },
          },
        },
        orderBy: { joinedAt: 'desc' },
      }),
      this.prisma.alumniProfile.count({ where }),
    ]);

    return { data, total, skip, take };
  }

  async findOne(id: string, companyId?: string | null) {
    const profile = await this.prisma.alumniProfile.findUnique({
      where: { id },
      include: {
        resignation: {
          include: {
            employee: true,
            exitInterview: true,
          },
        },
        communications: {
          orderBy: { sentAt: 'desc' },
        },
      },
    });

    if (!profile || (companyId && profile.resignation?.employee?.companyId !== companyId)) {
      throw new NotFoundException(`Alumni profile with ID ${id} not found`);
    }

    return profile;
  }

  async findByResignation(resignationId: string, companyId?: string | null) {
    const profile = await this.prisma.alumniProfile.findUnique({
      where: { resignationId },
      include: {
        resignation: {
          include: {
            employee: true,
            exitInterview: true,
          },
        },
        communications: {
          orderBy: { sentAt: 'desc' },
        },
      },
    });

    if (!profile || (companyId && profile.resignation?.employee?.companyId !== companyId)) {
      throw new NotFoundException(`Alumni profile for resignation ${resignationId} not found`);
    }

    return profile;
  }

  async update(id: string, dto: UpdateAlumniProfileDto, companyId?: string | null) {
    await this.findOne(id, companyId);
    return this.prisma.alumniProfile.update({
      where: { id },
      data: {
        networkOptIn: dto.networkOptIn,
        communicationEmail: dto.communicationEmail,
        rehireEligible: dto.rehireEligible,
        status: dto.status,
        notes: dto.notes,
      },
    });
  }

  async sendCommunication(
    id: string,
    dto: SendAlumniCommunicationDto,
    sentById?: string,
    companyId?: string | null
  ) {
    const profile = await this.prisma.alumniProfile.findUnique({
      where: { id },
      include: {
        resignation: {
          include: {
            employee: {
              select: {
                companyId: true,
                workEmail: true,
                personalEmail: true,
                mobileWork: true,
                mobilePersonal: true,
              },
            },
          },
        },
      },
    });

    if (!profile || (companyId && profile.resignation?.employee?.companyId !== companyId)) {
      throw new NotFoundException(`Alumni profile with ID ${id} not found`);
    }

    if (!profile.networkOptIn) {
      throw new BadRequestException('Alumni member has opted out of communication');
    }

    const channel = this.resolveChannel(dto.channel);
    const emailRecipient =
      profile.communicationEmail ||
      profile.resignation.employee.workEmail ||
      profile.resignation.employee.personalEmail ||
      undefined;
    const phoneRecipient =
      profile.resignation.employee.mobileWork ||
      profile.resignation.employee.mobilePersonal ||
      undefined;

    const dispatchResult = await this.notificationsService.sendSystemNotification({
      subject: dto.subject,
      message: dto.message,
      emailRecipients: channel.email && emailRecipient ? [emailRecipient] : [],
      smsRecipients: channel.sms && phoneRecipient ? [phoneRecipient] : [],
    });

    const communication = await this.prisma.alumniCommunication.create({
      data: {
        alumniProfileId: id,
        subject: dto.subject,
        message: dto.message,
        channel: dto.channel || 'EMAIL',
        sentById,
        deliveryMeta: dispatchResult as Prisma.JsonObject,
      },
    });

    await this.prisma.alumniProfile.update({
      where: { id },
      data: { lastContactedAt: new Date() },
    });

    return {
      communication,
      dispatchResult,
    };
  }

  async getCommunications(id: string, companyId?: string | null) {
    await this.findOne(id, companyId);
    return this.prisma.alumniCommunication.findMany({
      where: { alumniProfileId: id },
      orderBy: { sentAt: 'desc' },
    });
  }

  async sendBulkCommunication(
    dto: SendBulkAlumniCommunicationDto,
    sentById?: string,
    companyId?: string | null
  ) {
    const profileIds = Array.from(
      new Set((dto.profileIds || []).map(id => String(id || '').trim()).filter(Boolean))
    );
    const where: Prisma.AlumniProfileWhereInput = {
      status: dto.status || AlumniStatus.ACTIVE,
      networkOptIn: dto.includeOptedOut ? undefined : true,
      rehireEligible: dto.rehireEligible,
      id: profileIds.length > 0 ? { in: profileIds } : undefined,
      // Never broadcast across tenants.
      ...(companyId ? { resignation: { employee: { companyId } } } : {}),
    };

    const profiles = await this.prisma.alumniProfile.findMany({
      where,
      include: {
        resignation: {
          include: {
            employee: {
              select: {
                workEmail: true,
                personalEmail: true,
                mobileWork: true,
                mobilePersonal: true,
              },
            },
          },
        },
      },
      orderBy: { joinedAt: 'desc' },
      // Hard ceiling: a single broadcast cannot fan out to every alumni in the
      // tenant; larger audiences must be segmented (profileIds) or chunked.
      take: MAX_BROADCAST_RECIPIENTS,
    });

    const channel = this.resolveChannel(dto.channel);
    const emailRecipients = new Set<string>();
    const smsRecipients = new Set<string>();

    for (const profile of profiles) {
      const email =
        profile.communicationEmail ||
        profile.resignation.employee.workEmail ||
        profile.resignation.employee.personalEmail ||
        undefined;
      const phone =
        profile.resignation.employee.mobileWork ||
        profile.resignation.employee.mobilePersonal ||
        undefined;

      if (channel.email && email) {
        emailRecipients.add(email);
      }
      if (channel.sms && phone) {
        smsRecipients.add(phone);
      }
    }

    const dispatchResult =
      emailRecipients.size > 0 || smsRecipients.size > 0
        ? await this.notificationsService.sendSystemNotification({
            subject: dto.subject,
            message: dto.message,
            emailRecipients: Array.from(emailRecipients),
            smsRecipients: Array.from(smsRecipients),
            // Alumni broadcast: Bcc batches keep members' addresses hidden from each other.
            deliveryMode: 'BULK',
          })
        : {
            emailSent: 0,
            smsSent: 0,
            pushSent: 0,
            errors: [],
          };

    if (profiles.length > 0) {
      await this.prisma.alumniCommunication.createMany({
        data: profiles.map(profile => ({
          alumniProfileId: profile.id,
          subject: dto.subject,
          message: dto.message,
          channel: dto.channel || 'EMAIL',
          sentById,
          deliveryMeta: dispatchResult as Prisma.JsonObject,
        })),
      });

      await this.prisma.alumniProfile.updateMany({
        where: { id: { in: profiles.map(profile => profile.id) } },
        data: { lastContactedAt: new Date() },
      });
    }

    return {
      targetedProfiles: profiles.length,
      emailRecipients: emailRecipients.size,
      smsRecipients: smsRecipients.size,
      communicationsCreated: profiles.length,
      dispatchResult,
    };
  }

  async getRehireEligible(companyId?: string | null) {
    return this.prisma.alumniProfile.findMany({
      where: {
        rehireEligible: true,
        status: AlumniStatus.ACTIVE,
        ...(companyId ? { resignation: { employee: { companyId } } } : {}),
      },
      include: {
        resignation: {
          include: {
            employee: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                employeeCode: true,
              },
            },
          },
        },
      },
      orderBy: { updatedAt: 'desc' },
    });
  }

  private resolveChannel(channel?: string) {
    const normalized = String(channel || 'EMAIL')
      .trim()
      .toUpperCase();
    return {
      email: normalized === 'EMAIL' || normalized === 'BOTH',
      sms: normalized === 'SMS' || normalized === 'BOTH',
    };
  }
}
