import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  BenefitCategory,
  BenefitEnrollmentStatus,
  EsopExerciseStatus,
  FlexiDeclarationStatus,
  FlexiProofStatus,
  InsuranceClaimStatus,
  InsurancePolicyType,
  PerkEnrollmentStatus,
  PerkType,
  Prisma,
  RetirementContributionType,
} from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  GRATUITY_DAYS_FACTOR,
  STATUTORY_GRATUITY_CAP,
} from '../../common/utils/statutory-benefits.constants';
import {
  CreateBenefitEnrollmentDto,
  CreateBenefitPlanDto,
  CreateEsopExerciseRequestDto,
  CreateEsopGrantDto,
  CreateEsopVestingEventDto,
  CreateFlexiComponentDto,
  CreateFlexiDeclarationDto,
  CreateFlexiDeclarationWindowDto,
  CreateFlexiProofSubmissionDto,
  CreateInsuranceClaimDto,
  CreateInsuranceDependentDto,
  CreateInsuranceECardDto,
  CreateInsuranceNetworkHospitalDto,
  CreateInsurancePolicyDto,
  CreatePerkCatalogItemDto,
  CreatePerkEnrollmentDto,
  CreatePerkUsageDto,
  CreatePerkVendorDto,
  CreateRetirementBenefitProfileDto,
  CreateRetirementContributionDto,
  GenerateEsopVestingScheduleDto,
  GratuityProjectionInputDto,
  NpsEnrollmentDto,
  SuperannuationEnrollmentDto,
  UpdateBenefitEnrollmentStatusDto,
  UpdateBenefitPlanDto,
  UpdateEsopExerciseStatusDto,
  UpdateEsopGrantDto,
  UpdateFlexiComponentDto,
  UpdateFlexiDeclarationStatusDto,
  UpdateFlexiDeclarationWindowDto,
  UpdateFlexiProofStatusDto,
  UpdateInsuranceClaimStatusDto,
  UpdateInsurancePolicyDto,
  UpdatePerkCatalogItemDto,
  UpdatePerkEnrollmentStatusDto,
  UpdatePerkVendorDto,
  UpdateRetirementBenefitProfileDto,
  VpfEnrollmentDto,
} from './dto';

interface BenefitPlanFilters {
  companyId: string;
  category?: BenefitCategory;
  search?: string;
  isActive?: boolean;
}

interface BenefitEnrollmentFilters {
  companyId: string;
  status?: BenefitEnrollmentStatus;
  employeeId?: string;
}

interface InsurancePolicyFilters {
  companyId: string;
  type?: InsurancePolicyType;
  search?: string;
  isActive?: boolean;
}

interface InsuranceDependentFilters {
  companyId?: string;
  policyId?: string;
  employeeId?: string;
  isActive?: boolean;
}

interface InsuranceECardFilters {
  companyId?: string;
  policyId?: string;
  employeeId?: string;
  dependentId?: string;
  isActive?: boolean;
}

interface InsuranceClaimFilters {
  companyId: string;
  policyId?: string;
  employeeId?: string;
  status?: InsuranceClaimStatus;
}

interface InsuranceNetworkHospitalFilters {
  companyId?: string;
  policyId?: string;
  city?: string;
  search?: string;
  isCashless?: boolean;
  isActive?: boolean;
}

interface FlexiComponentFilters {
  companyId: string;
  search?: string;
  isActive?: boolean;
}

interface FlexiWindowFilters {
  companyId: string;
  fiscalYear?: string;
  isActive?: boolean;
  activeOnDate?: Date;
}

interface FlexiDeclarationFilters {
  companyId: string;
  windowId?: string;
  employeeId?: string;
  status?: FlexiDeclarationStatus;
}

interface FlexiProofFilters {
  declarationId?: string;
  companyId?: string;
  status?: FlexiProofStatus;
}

interface PerkVendorFilters {
  companyId: string;
  search?: string;
  isActive?: boolean;
}

interface PerkCatalogFilters {
  companyId: string;
  type?: PerkType;
  vendorId?: string;
  search?: string;
  isActive?: boolean;
}

interface PerkEnrollmentFilters {
  companyId: string;
  perkId?: string;
  employeeId?: string;
  status?: PerkEnrollmentStatus;
}

interface PerkUsageFilters {
  companyId: string;
  perkId?: string;
  employeeId?: string;
  fromDate?: Date;
  toDate?: Date;
}

interface EsopGrantFilters {
  companyId: string;
  employeeId?: string;
  isActive?: boolean;
}

interface EsopExerciseRequestFilters {
  companyId: string;
  grantId?: string;
  employeeId?: string;
  status?: EsopExerciseStatus;
}

interface RetirementProfileFilters {
  companyId: string;
  employeeId?: string;
  isActive?: boolean;
}

interface RetirementContributionFilters {
  profileId?: string;
  companyId?: string;
  type?: RetirementContributionType;
  fromDate?: Date;
  toDate?: Date;
}

type StringRecord = Record<string, unknown>;

import { BenefitsCoreService } from './benefits-core.service';
import { ESOP_EXERCISE_STATUS_TRANSITIONS } from './benefits-status-transitions';

@Injectable()
export abstract class BenefitsEsopService extends BenefitsCoreService {
  async createEsopGrant(dto: CreateEsopGrantDto) {
    await this.requireCompany(dto.companyId);
    await this.requireEmployee(dto.employeeId, dto.companyId);

    this.assertDateRange(
      dto.exerciseWindowStart,
      dto.exerciseWindowEnd,
      'exerciseWindowStart',
      'exerciseWindowEnd'
    );
    this.assertDateRange(dto.grantDate, dto.expirationDate, 'grantDate', 'expirationDate');

    return this.prisma.esopGrant.create({
      data: {
        companyId: dto.companyId,
        employeeId: dto.employeeId,
        grantCode: dto.grantCode.trim().toUpperCase(),
        grantDate: this.toDateRequired(dto.grantDate),
        totalOptions: dto.totalOptions,
        strikePrice: dto.strikePrice,
        vestingStartDate: this.toDateRequired(dto.vestingStartDate),
        vestingCliffMonths: dto.vestingCliffMonths,
        vestingFrequencyMonths: dto.vestingFrequencyMonths,
        exerciseWindowStart: this.toDate(dto.exerciseWindowStart),
        exerciseWindowEnd: this.toDate(dto.exerciseWindowEnd),
        expirationDate: this.toDate(dto.expirationDate),
        taxRate: dto.taxRate,
        metadata: this.asJson(dto.metadata),
        isActive: dto.isActive,
      },
    });
  }

  async findEsopGrants(filters: EsopGrantFilters) {
    return this.prisma.esopGrant.findMany({
      where: {
        companyId: filters.companyId,
        ...(filters.employeeId ? { employeeId: filters.employeeId } : {}),
        ...(filters.isActive !== undefined ? { isActive: filters.isActive } : {}),
      },
      include: {
        _count: {
          select: {
            vestingEvents: true,
            exerciseRequests: true,
          },
        },
      },
      orderBy: { grantDate: 'desc' },
    });
  }

  async findEsopGrantById(id: string, requesterEmployeeId?: string) {
    const grant = await this.prisma.esopGrant.findUnique({
      where: { id },
      include: {
        vestingEvents: {
          orderBy: { vestDate: 'asc' },
        },
        exerciseRequests: {
          orderBy: { requestDate: 'desc' },
        },
      },
    });

    if (!grant) {
      throw new NotFoundException('ESOP grant not found');
    }

    this.assertBenefitRecordOwnership(grant.employeeId, requesterEmployeeId);

    return grant;
  }

  async updateEsopGrant(id: string, dto: UpdateEsopGrantDto) {
    const existing = await this.prisma.esopGrant.findUnique({
      where: { id },
      select: {
        id: true,
        companyId: true,
        employeeId: true,
        grantDate: true,
        expirationDate: true,
        exerciseWindowStart: true,
        exerciseWindowEnd: true,
      },
    });

    if (!existing) {
      throw new NotFoundException('ESOP grant not found');
    }

    if (dto.companyId && dto.companyId !== existing.companyId) {
      throw new BadRequestException('companyId cannot be changed for an existing ESOP grant');
    }

    if (dto.employeeId && dto.employeeId !== existing.employeeId) {
      await this.requireEmployee(dto.employeeId, existing.companyId);
    }

    this.assertDateRange(
      dto.exerciseWindowStart ?? existing.exerciseWindowStart?.toISOString(),
      dto.exerciseWindowEnd ?? existing.exerciseWindowEnd?.toISOString(),
      'exerciseWindowStart',
      'exerciseWindowEnd'
    );
    this.assertDateRange(
      dto.grantDate ?? existing.grantDate.toISOString(),
      dto.expirationDate ?? existing.expirationDate?.toISOString(),
      'grantDate',
      'expirationDate'
    );

    return this.prisma.esopGrant.update({
      where: { id },
      data: {
        employeeId: dto.employeeId,
        grantCode: dto.grantCode?.trim().toUpperCase(),
        grantDate: dto.grantDate ? this.toDateRequired(dto.grantDate) : undefined,
        totalOptions: dto.totalOptions,
        strikePrice: dto.strikePrice,
        vestingStartDate: dto.vestingStartDate
          ? this.toDateRequired(dto.vestingStartDate)
          : undefined,
        vestingCliffMonths: dto.vestingCliffMonths,
        vestingFrequencyMonths: dto.vestingFrequencyMonths,
        exerciseWindowStart: dto.exerciseWindowStart
          ? this.toDate(dto.exerciseWindowStart)
          : undefined,
        exerciseWindowEnd: dto.exerciseWindowEnd ? this.toDate(dto.exerciseWindowEnd) : undefined,
        expirationDate: dto.expirationDate ? this.toDate(dto.expirationDate) : undefined,
        taxRate: dto.taxRate,
        metadata: dto.metadata ? this.asJson(dto.metadata) : undefined,
        isActive: dto.isActive,
      },
    });
  }

  async createEsopVestingEvent(grantId: string, dto: CreateEsopVestingEventDto) {
    if (dto.optionsExercised && dto.optionsExercised > dto.optionsVested) {
      throw new BadRequestException('optionsExercised cannot exceed optionsVested');
    }

    if (dto.optionsLapsed && dto.optionsLapsed > dto.optionsVested) {
      throw new BadRequestException('optionsLapsed cannot exceed optionsVested');
    }

    // Lock the grant row, then sum existing vested options and create the new event atomically so
    // concurrent inserts cannot both pass the check and push total vested over the grant total.
    return this.prisma.$transaction(async tx => {
      await this.lockEsopGrantRow(tx, grantId);

      const grant = await tx.esopGrant.findUnique({
        where: { id: grantId },
        select: {
          id: true,
          totalOptions: true,
          vestingStartDate: true,
          vestingCliffMonths: true,
        },
      });

      if (!grant) {
        throw new NotFoundException('ESOP grant not found');
      }

      const vestDate = this.toDateRequired(dto.vestDate);
      const earliestVestDate = this.addMonths(grant.vestingStartDate, grant.vestingCliffMonths);
      if (vestDate < earliestVestDate) {
        throw new BadRequestException(
          `vestDate cannot be earlier than the cliff date (${earliestVestDate.toISOString().slice(0, 10)})`
        );
      }

      const existing = await tx.esopVestingEvent.aggregate({
        where: { grantId },
        _sum: { optionsVested: true },
      });

      const totalAfterCreate = Number(existing._sum.optionsVested ?? 0) + dto.optionsVested;
      if (totalAfterCreate > grant.totalOptions) {
        throw new BadRequestException('Total vested options cannot exceed grant totalOptions');
      }

      return tx.esopVestingEvent.create({
        data: {
          grantId,
          vestDate,
          optionsVested: dto.optionsVested,
          optionsExercised: dto.optionsExercised,
          optionsLapsed: dto.optionsLapsed,
          metadata: this.asJson(dto.metadata),
        },
      });
    });
  }

  /**
   * Generate a full vesting schedule (cliff tranche + periodic tranches) from the grant's
   * cliff/frequency configuration, distributing totalOptions linearly with rounding so the
   * tranches sum to exactly totalOptions. Replaces any existing events when replaceExisting=true.
   */
  async generateEsopVestingSchedule(grantId: string, dto: GenerateEsopVestingScheduleDto = {}) {
    const grant = await this.prisma.esopGrant.findUnique({
      where: { id: grantId },
      select: {
        id: true,
        totalOptions: true,
        vestingStartDate: true,
        vestingCliffMonths: true,
        vestingFrequencyMonths: true,
      },
    });

    if (!grant) {
      throw new NotFoundException('ESOP grant not found');
    }

    const start = dto.vestingStartDate
      ? this.toDateRequired(dto.vestingStartDate)
      : grant.vestingStartDate;
    const cliffMonths = dto.cliffMonths ?? grant.vestingCliffMonths;
    const frequencyMonths = dto.frequencyMonths ?? grant.vestingFrequencyMonths;
    const totalDurationMonths = dto.totalDurationMonths ?? 48;

    if (frequencyMonths < 1) {
      throw new BadRequestException('frequencyMonths must be at least 1');
    }
    if (cliffMonths > totalDurationMonths) {
      throw new BadRequestException('cliffMonths cannot exceed totalDurationMonths');
    }

    // Block regeneration once options are already committed to an exercise request.
    const committedExercises = await this.prisma.esopExerciseRequest.count({
      where: {
        grantId,
        status: {
          in: [
            EsopExerciseStatus.PENDING,
            EsopExerciseStatus.APPROVED,
            EsopExerciseStatus.EXECUTED,
          ],
        },
      },
    });
    if (committedExercises > 0) {
      throw new BadRequestException(
        'Cannot regenerate vesting schedule while exercise requests exist for this grant'
      );
    }

    const existingCount = await this.prisma.esopVestingEvent.count({ where: { grantId } });
    if (existingCount > 0 && !dto.replaceExisting) {
      throw new ConflictException(
        'Vesting events already exist for this grant. Set replaceExisting=true to regenerate.'
      );
    }

    // Tranche months: cliff first, then every frequencyMonths, always ending exactly at the
    // total duration so the full grant vests.
    const tranchePoints: number[] = [];
    for (let m = cliffMonths; m < totalDurationMonths; m += frequencyMonths) {
      tranchePoints.push(m);
    }
    tranchePoints.push(totalDurationMonths);

    let prevCumulative = 0;
    const events = tranchePoints
      .map(months => {
        const cumulative = Math.round((grant.totalOptions * months) / totalDurationMonths);
        const optionsVested = cumulative - prevCumulative;
        prevCumulative = cumulative;
        return {
          grantId,
          vestDate: this.addMonths(start, months),
          optionsVested,
        };
      })
      .filter(event => event.optionsVested > 0);

    return this.prisma.$transaction(async tx => {
      if (existingCount > 0) {
        await tx.esopVestingEvent.deleteMany({ where: { grantId } });
      }
      if (events.length > 0) {
        await tx.esopVestingEvent.createMany({ data: events });
      }
      return tx.esopVestingEvent.findMany({
        where: { grantId },
        orderBy: { vestDate: 'asc' },
      });
    });
  }

  async findEsopVestingEvents(grantId: string, requesterEmployeeId?: string) {
    // Enforce per-record ownership like the sibling findEsopGrantById/getEsopStatement —
    // otherwise any employee could read another employee's private ESOP vesting schedule by id
    // (horizontal IDOR). assertBenefitRecordOwnership is a no-op for privileged callers
    // (requesterEmployeeId undefined), so HR/Finance/admin access is unchanged.
    const grant = await this.prisma.esopGrant.findUnique({
      where: { id: grantId },
      select: { id: true, employeeId: true },
    });
    if (!grant) {
      throw new NotFoundException('ESOP grant not found');
    }
    this.assertBenefitRecordOwnership(grant.employeeId, requesterEmployeeId);

    return this.prisma.esopVestingEvent.findMany({
      where: { grantId },
      orderBy: { vestDate: 'asc' },
    });
  }

  async createEsopExerciseRequest(dto: CreateEsopExerciseRequestDto) {
    await this.requireCompany(dto.companyId);
    await this.requireEmployee(dto.employeeId, dto.companyId);

    // Lock the grant row, then read availability and create the request atomically so two
    // concurrent requests cannot both observe the same availableToExercise and over-exercise.
    return this.prisma.$transaction(async tx => {
      await this.lockEsopGrantRow(tx, dto.grantId);

      const grant = await tx.esopGrant.findUnique({
        where: { id: dto.grantId },
        select: {
          id: true,
          companyId: true,
          employeeId: true,
          isActive: true,
          exerciseWindowStart: true,
          exerciseWindowEnd: true,
        },
      });

      if (!grant || !grant.isActive) {
        throw new NotFoundException('ESOP grant not found');
      }

      if (grant.companyId !== dto.companyId) {
        throw new BadRequestException('Exercise request companyId must match grant companyId');
      }

      if (grant.employeeId !== dto.employeeId) {
        throw new BadRequestException('Exercise request employeeId must match grant employeeId');
      }

      const now = new Date();
      if (grant.exerciseWindowStart && now < grant.exerciseWindowStart) {
        throw new BadRequestException('ESOP exercise window has not started yet');
      }
      if (grant.exerciseWindowEnd && now > grant.exerciseWindowEnd) {
        throw new BadRequestException('ESOP exercise window has already closed');
      }

      const availability = await this.getEsopAvailability(dto.grantId, undefined, tx);

      if (dto.optionsToExercise > availability.availableToExercise) {
        throw new BadRequestException(
          `Requested options exceed available vested options. Requested: ${dto.optionsToExercise}, Available: ${availability.availableToExercise}`
        );
      }

      return tx.esopExerciseRequest.create({
        data: {
          companyId: dto.companyId,
          grantId: dto.grantId,
          employeeId: dto.employeeId,
          optionsToExercise: dto.optionsToExercise,
          exercisePrice: dto.exercisePrice,
          remarks: dto.remarks?.trim(),
          metadata: this.asJson(dto.metadata),
        },
      });
    });
  }

  async findEsopExerciseRequests(filters: EsopExerciseRequestFilters) {
    return this.prisma.esopExerciseRequest.findMany({
      where: {
        companyId: filters.companyId,
        ...(filters.grantId ? { grantId: filters.grantId } : {}),
        ...(filters.employeeId ? { employeeId: filters.employeeId } : {}),
        ...(filters.status ? { status: filters.status } : {}),
      },
      include: {
        grant: {
          select: {
            id: true,
            grantCode: true,
            strikePrice: true,
            taxRate: true,
          },
        },
      },
      orderBy: { requestDate: 'desc' },
    });
  }

  async updateEsopExerciseStatus(id: string, dto: UpdateEsopExerciseStatusDto) {
    const request = await this.prisma.esopExerciseRequest.findUnique({
      where: { id },
      include: {
        grant: {
          select: {
            id: true,
            companyId: true,
          },
        },
      },
    });

    if (!request) {
      throw new NotFoundException('ESOP exercise request not found');
    }

    this.assertAllowedTransition(
      request.status,
      dto.status,
      ESOP_EXERCISE_STATUS_TRANSITIONS,
      'Invalid ESOP exercise request status transition'
    );

    if (dto.approvedByEmployeeId) {
      await this.requireEmployee(dto.approvedByEmployeeId, request.grant.companyId);
    }

    // Lock the grant row, then re-check availability and apply the status change atomically so
    // a concurrent approval/execution cannot push cumulative reserved/exercised options over vested.
    return this.prisma.$transaction(async tx => {
      await this.lockEsopGrantRow(tx, request.grantId);

      if (
        dto.status === EsopExerciseStatus.APPROVED ||
        dto.status === EsopExerciseStatus.EXECUTED
      ) {
        const availability = await this.getEsopAvailability(request.grantId, request.id, tx);
        if (request.optionsToExercise > availability.availableToExercise) {
          throw new BadRequestException(
            'Insufficient available vested options for approval/execution'
          );
        }
      }

      return tx.esopExerciseRequest.update({
        where: { id },
        data: {
          status: dto.status,
          approvedByEmployeeId: dto.approvedByEmployeeId,
          approvedAt: dto.status === EsopExerciseStatus.APPROVED ? new Date() : undefined,
          rejectedAt: dto.status === EsopExerciseStatus.REJECTED ? new Date() : undefined,
          remarks: dto.remarks?.trim(),
        },
      });
    });
  }

  async getEsopStatement(grantId: string, fairMarketValue?: number, requesterEmployeeId?: string) {
    const grant = await this.prisma.esopGrant.findUnique({
      where: { id: grantId },
      include: {
        vestingEvents: {
          orderBy: { vestDate: 'asc' },
        },
        exerciseRequests: true,
      },
    });

    if (!grant) {
      throw new NotFoundException('ESOP grant not found');
    }

    this.assertBenefitRecordOwnership(grant.employeeId, requesterEmployeeId);

    const now = new Date();
    const vestedOptions = grant.vestingEvents
      .filter(event => event.vestDate <= now)
      .reduce((sum, event) => sum + Math.max(event.optionsVested - event.optionsLapsed, 0), 0);

    const exercisedOptions = grant.exerciseRequests
      .filter(request => request.status === EsopExerciseStatus.EXECUTED)
      .reduce((sum, request) => sum + request.optionsToExercise, 0);

    const reservedOptions = grant.exerciseRequests
      .filter(
        request =>
          request.status === EsopExerciseStatus.PENDING ||
          request.status === EsopExerciseStatus.APPROVED
      )
      .reduce((sum, request) => sum + request.optionsToExercise, 0);

    const availableToExercise = Math.max(vestedOptions - exercisedOptions - reservedOptions, 0);

    const strikePrice = Number(grant.strikePrice);
    const intrinsicValuePerOption =
      typeof fairMarketValue === 'number' && fairMarketValue > 0
        ? Math.max(fairMarketValue - strikePrice, 0)
        : null;

    return {
      grantId: grant.id,
      grantCode: grant.grantCode,
      grantDate: grant.grantDate,
      totalOptionsGranted: grant.totalOptions,
      vestedOptions,
      unvestedOptions: Math.max(grant.totalOptions - vestedOptions, 0),
      exercisedOptions,
      reservedOptions,
      availableToExercise,
      exerciseWindowStart: grant.exerciseWindowStart,
      exerciseWindowEnd: grant.exerciseWindowEnd,
      withinExerciseWindow:
        (!grant.exerciseWindowStart || now >= grant.exerciseWindowStart) &&
        (!grant.exerciseWindowEnd || now <= grant.exerciseWindowEnd),
      strikePrice,
      fairMarketValue: fairMarketValue ?? null,
      intrinsicValuePerOption,
      totalIntrinsicValue:
        intrinsicValuePerOption !== null ? intrinsicValuePerOption * availableToExercise : null,
      taxRate: grant.taxRate ? Number(grant.taxRate) : null,
    };
  }

  async getEsopTaxImplications(
    grantId: string,
    fairMarketValue: number,
    optionsToExercise?: number,
    capitalGains?: {
      salePrice?: number;
      exerciseDate?: string;
      saleDate?: string;
      longTermThresholdMonths?: number;
      capitalGainsTaxRatePercent?: number;
    },
    requesterEmployeeId?: string
  ) {
    if (!Number.isFinite(fairMarketValue) || fairMarketValue <= 0) {
      throw new BadRequestException('fairMarketValue must be a positive number');
    }

    const statement = await this.getEsopStatement(grantId, fairMarketValue, requesterEmployeeId);
    const effectiveOptions =
      typeof optionsToExercise === 'number' && Number.isFinite(optionsToExercise)
        ? optionsToExercise
        : statement.availableToExercise;

    if (effectiveOptions <= 0) {
      throw new BadRequestException('No options available to compute tax implications');
    }

    if (effectiveOptions > statement.availableToExercise) {
      throw new BadRequestException('Requested options exceed currently available options');
    }

    // Perquisite leg (taxed at exercise): (FMV - strike) * options, at the configured slab rate.
    const perquisitePerOption = Math.max(fairMarketValue - statement.strikePrice, 0);
    const taxablePerquisite = perquisitePerOption * effectiveOptions;
    const taxRatePercent = statement.taxRate ?? 0;
    const estimatedTax = (taxablePerquisite * taxRatePercent) / 100;
    const totalExerciseCost = statement.strikePrice * effectiveOptions;

    // Capital-gains leg (taxed at sale): gain over the FMV-at-exercise cost basis.
    let capitalGainsResult: {
      salePrice: number;
      costBasisPerOption: number;
      capitalGainPerOption: number;
      totalCapitalGain: number;
      exerciseDate: Date | null;
      saleDate: Date | null;
      holdingPeriodMonths: number | null;
      longTermThresholdMonths: number;
      gainType: 'LONG_TERM' | 'SHORT_TERM' | 'UNKNOWN';
      capitalGainsTaxRatePercent: number | null;
      estimatedCapitalGainsTax: number | null;
    } | null = null;

    const salePrice = capitalGains?.salePrice;
    if (typeof salePrice === 'number' && Number.isFinite(salePrice) && salePrice > 0) {
      const costBasisPerOption = fairMarketValue;
      const capitalGainPerOption = salePrice - costBasisPerOption;
      const totalCapitalGain = capitalGainPerOption * effectiveOptions;

      const exerciseDate = capitalGains?.exerciseDate
        ? this.toDateRequired(capitalGains.exerciseDate)
        : null;
      const saleDate = capitalGains?.saleDate ? this.toDateRequired(capitalGains.saleDate) : null;
      const longTermThresholdMonths = capitalGains?.longTermThresholdMonths ?? 24;

      let holdingPeriodMonths: number | null = null;
      let gainType: 'LONG_TERM' | 'SHORT_TERM' | 'UNKNOWN' = 'UNKNOWN';
      if (exerciseDate && saleDate) {
        if (saleDate < exerciseDate) {
          throw new BadRequestException('saleDate cannot be earlier than exerciseDate');
        }
        holdingPeriodMonths =
          (saleDate.getTime() - exerciseDate.getTime()) / (1000 * 60 * 60 * 24 * 30.4375);
        gainType = holdingPeriodMonths >= longTermThresholdMonths ? 'LONG_TERM' : 'SHORT_TERM';
      }

      const cgRate = capitalGains?.capitalGainsTaxRatePercent;
      const estimatedCapitalGainsTax =
        typeof cgRate === 'number' && cgRate >= 0 && totalCapitalGain > 0
          ? (totalCapitalGain * cgRate) / 100
          : null;

      capitalGainsResult = {
        salePrice,
        costBasisPerOption,
        capitalGainPerOption,
        totalCapitalGain,
        exerciseDate,
        saleDate,
        holdingPeriodMonths,
        longTermThresholdMonths,
        gainType,
        capitalGainsTaxRatePercent: cgRate ?? null,
        estimatedCapitalGainsTax,
      };
    }

    const totalEstimatedTax = estimatedTax + (capitalGainsResult?.estimatedCapitalGainsTax ?? 0);

    return {
      grantId,
      optionsToExercise: effectiveOptions,
      fairMarketValue,
      strikePrice: statement.strikePrice,
      perquisitePerOption,
      taxablePerquisite,
      taxRatePercent,
      estimatedTax,
      totalExerciseCost,
      totalCashOutflow: totalExerciseCost + estimatedTax,
      capitalGains: capitalGainsResult,
      totalEstimatedTax,
    };
  }

  // ===== 11.5 Retirement =====

  async createRetirementBenefitProfile(dto: CreateRetirementBenefitProfileDto) {
    await this.requireCompany(dto.companyId);
    await this.requireEmployee(dto.employeeId, dto.companyId);

    return this.prisma.retirementBenefitProfile.create({
      data: {
        companyId: dto.companyId,
        employeeId: dto.employeeId,
        pfUan: dto.pfUan?.trim(),
        pfNumber: dto.pfNumber?.trim(),
        pfContributionEmployee: dto.pfContributionEmployee,
        pfContributionEmployer: dto.pfContributionEmployer,
        pfOpeningBalance: dto.pfOpeningBalance,
        pfInterestRatePercent: dto.pfInterestRatePercent,
        vpfEnabled: dto.vpfEnabled,
        vpfPercentage: dto.vpfPercentage,
        npsEnabled: dto.npsEnabled,
        npsPran: dto.npsPran?.trim(),
        npsContributionEmployee: dto.npsContributionEmployee,
        npsContributionEmployer: dto.npsContributionEmployer,
        gratuityEligibleDate: this.toDate(dto.gratuityEligibleDate),
        gratuityLastDrawnSalary: dto.gratuityLastDrawnSalary,
        superannuationEnabled: dto.superannuationEnabled,
        superannuationProvider: dto.superannuationProvider?.trim(),
        superannuationContribution: dto.superannuationContribution,
        metadata: this.asJson(dto.metadata),
        isActive: dto.isActive,
      },
    });
  }

  async findRetirementBenefitProfiles(filters: RetirementProfileFilters) {
    return this.prisma.retirementBenefitProfile.findMany({
      where: {
        companyId: filters.companyId,
        ...(filters.employeeId ? { employeeId: filters.employeeId } : {}),
        ...(filters.isActive !== undefined ? { isActive: filters.isActive } : {}),
      },
      include: {
        _count: { select: { contributions: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findRetirementBenefitProfileById(id: string, requesterEmployeeId?: string) {
    const profile = await this.prisma.retirementBenefitProfile.findUnique({
      where: { id },
      include: {
        contributions: {
          orderBy: { contributionDate: 'desc' },
        },
      },
    });

    if (!profile) {
      throw new NotFoundException('Retirement benefit profile not found');
    }

    this.assertBenefitRecordOwnership(profile.employeeId, requesterEmployeeId);

    return profile;
  }

  async updateRetirementBenefitProfile(id: string, dto: UpdateRetirementBenefitProfileDto) {
    const existing = await this.prisma.retirementBenefitProfile.findUnique({
      where: { id },
      select: {
        id: true,
        companyId: true,
        employeeId: true,
      },
    });

    if (!existing) {
      throw new NotFoundException('Retirement benefit profile not found');
    }

    if (dto.companyId && dto.companyId !== existing.companyId) {
      throw new BadRequestException(
        'companyId cannot be changed for an existing retirement profile'
      );
    }

    if (dto.employeeId && dto.employeeId !== existing.employeeId) {
      await this.requireEmployee(dto.employeeId, existing.companyId);
    }

    return this.prisma.retirementBenefitProfile.update({
      where: { id },
      data: {
        employeeId: dto.employeeId,
        pfUan: dto.pfUan?.trim(),
        pfNumber: dto.pfNumber?.trim(),
        pfContributionEmployee: dto.pfContributionEmployee,
        pfContributionEmployer: dto.pfContributionEmployer,
        pfOpeningBalance: dto.pfOpeningBalance,
        pfInterestRatePercent: dto.pfInterestRatePercent,
        vpfEnabled: dto.vpfEnabled,
        vpfPercentage: dto.vpfPercentage,
        npsEnabled: dto.npsEnabled,
        npsPran: dto.npsPran?.trim(),
        npsContributionEmployee: dto.npsContributionEmployee,
        npsContributionEmployer: dto.npsContributionEmployer,
        gratuityEligibleDate: dto.gratuityEligibleDate
          ? this.toDate(dto.gratuityEligibleDate)
          : undefined,
        gratuityLastDrawnSalary: dto.gratuityLastDrawnSalary,
        superannuationEnabled: dto.superannuationEnabled,
        superannuationProvider: dto.superannuationProvider?.trim(),
        superannuationContribution: dto.superannuationContribution,
        metadata: dto.metadata ? this.asJson(dto.metadata) : undefined,
        isActive: dto.isActive,
      },
    });
  }

  async createRetirementContribution(profileId: string, dto: CreateRetirementContributionDto) {
    const profile = await this.requireRetirementProfile(profileId);

    return this.prisma.retirementContribution.create({
      data: {
        profileId: profile.id,
        type: dto.type,
        contributionDate: this.toDateRequired(dto.contributionDate),
        employeeContribution: dto.employeeContribution,
        employerContribution: dto.employerContribution,
        referenceNumber: dto.referenceNumber?.trim(),
        metadata: this.asJson(dto.metadata),
      },
    });
  }

  async findRetirementContributions(filters: RetirementContributionFilters) {
    return this.prisma.retirementContribution.findMany({
      where: {
        ...(filters.profileId ? { profileId: filters.profileId } : {}),
        ...(filters.companyId ? { profile: { companyId: filters.companyId } } : {}),
        ...(filters.type ? { type: filters.type } : {}),
        ...(filters.fromDate || filters.toDate
          ? {
              contributionDate: {
                ...(filters.fromDate ? { gte: filters.fromDate } : {}),
                ...(filters.toDate ? { lte: filters.toDate } : {}),
              },
            }
          : {}),
      },
      include: {
        profile: {
          select: {
            id: true,
            companyId: true,
            employeeId: true,
            pfUan: true,
            npsPran: true,
          },
        },
      },
      orderBy: { contributionDate: 'desc' },
    });
  }

  async updateVpfEnrollment(profileId: string, dto: VpfEnrollmentDto) {
    await this.requireRetirementProfile(profileId);

    return this.prisma.retirementBenefitProfile.update({
      where: { id: profileId },
      data: {
        vpfEnabled: dto.vpfEnabled,
        vpfPercentage: dto.vpfEnabled ? dto.vpfPercentage : null,
      },
    });
  }

  async updateNpsEnrollment(profileId: string, dto: NpsEnrollmentDto) {
    await this.requireRetirementProfile(profileId);

    return this.prisma.retirementBenefitProfile.update({
      where: { id: profileId },
      data: {
        npsEnabled: dto.npsEnabled,
        npsPran: dto.npsEnabled ? dto.npsPran?.trim() : null,
        npsContributionEmployee: dto.npsEnabled ? dto.npsContributionEmployee : null,
        npsContributionEmployer: dto.npsEnabled ? dto.npsContributionEmployer : null,
      },
    });
  }

  async updateSuperannuationEnrollment(profileId: string, dto: SuperannuationEnrollmentDto) {
    await this.requireRetirementProfile(profileId);

    return this.prisma.retirementBenefitProfile.update({
      where: { id: profileId },
      data: {
        superannuationEnabled: dto.superannuationEnabled,
        superannuationProvider: dto.superannuationEnabled
          ? dto.superannuationProvider?.trim()
          : null,
        superannuationContribution: dto.superannuationEnabled
          ? dto.superannuationContribution
          : null,
      },
    });
  }

  async getPfSummary(profileId: string, requesterEmployeeId?: string) {
    const profile = await this.prisma.retirementBenefitProfile.findUnique({
      where: { id: profileId },
      select: {
        id: true,
        companyId: true,
        employeeId: true,
        pfUan: true,
        pfNumber: true,
        pfContributionEmployee: true,
        pfContributionEmployer: true,
        pfOpeningBalance: true,
        pfInterestRatePercent: true,
        vpfEnabled: true,
        vpfPercentage: true,
      },
    });

    if (!profile) {
      throw new NotFoundException('Retirement benefit profile not found');
    }

    this.assertBenefitRecordOwnership(profile.employeeId, requesterEmployeeId);

    const [totalsByType, monthlyContributions] = await Promise.all([
      this.prisma.retirementContribution.groupBy({
        by: ['type'],
        where: {
          profileId,
          type: { in: [RetirementContributionType.PF, RetirementContributionType.VPF] },
        },
        _sum: {
          employeeContribution: true,
          employerContribution: true,
        },
      }),
      this.prisma.retirementContribution.findMany({
        where: {
          profileId,
          type: { in: [RetirementContributionType.PF, RetirementContributionType.VPF] },
        },
        orderBy: { contributionDate: 'desc' },
        take: 24,
      }),
    ]);

    const totals = totalsByType.reduce<
      Record<string, { employee: number; employer: number; total: number }>
    >((acc, row) => {
      const employee = Number(row._sum.employeeContribution ?? 0);
      const employer = Number(row._sum.employerContribution ?? 0);
      acc[row.type] = { employee, employer, total: employee + employer };
      return acc;
    }, {});

    const totalEmployee = Object.values(totals).reduce((sum, row) => sum + row.employee, 0);
    const totalEmployer = Object.values(totals).reduce((sum, row) => sum + row.employer, 0);
    const totalContribution = totalEmployee + totalEmployer;

    // Running balance = carry-forward opening balance + lifetime contributions.
    const openingBalance = Number(profile.pfOpeningBalance ?? 0);
    const currentBalance = openingBalance + totalContribution;

    // EPF interest is credited annually at the declared rate. We surface a forward
    // one-year estimate on the current balance plus the resulting projected balance.
    const interestRatePercent =
      profile.pfInterestRatePercent !== null && profile.pfInterestRatePercent !== undefined
        ? Number(profile.pfInterestRatePercent)
        : null;
    const estimatedAnnualInterest =
      interestRatePercent !== null ? (currentBalance * interestRatePercent) / 100 : null;
    const projectedBalanceWithInterest =
      estimatedAnnualInterest !== null ? currentBalance + estimatedAnnualInterest : currentBalance;

    return {
      profile,
      totalsByType: totals,
      totalEmployeeContribution: totalEmployee,
      totalEmployerContribution: totalEmployer,
      totalContribution,
      openingBalance,
      currentBalance,
      interestRatePercent,
      estimatedAnnualInterest,
      projectedBalanceWithInterest,
      recentContributions: monthlyContributions,
    };
  }

  async getGratuityProjection(
    profileId: string,
    input: GratuityProjectionInputDto,
    requesterEmployeeId?: string
  ) {
    const profile = await this.prisma.retirementBenefitProfile.findUnique({
      where: { id: profileId },
      select: {
        id: true,
        employeeId: true,
        gratuityEligibleDate: true,
        gratuityLastDrawnSalary: true,
      },
    });

    if (!profile) {
      throw new NotFoundException('Retirement benefit profile not found');
    }

    this.assertBenefitRecordOwnership(profile.employeeId, requesterEmployeeId);

    const employee = await this.prisma.employee.findUnique({
      where: { id: profile.employeeId },
      select: {
        id: true,
        dateOfJoining: true,
      },
    });

    const dateOfJoining = this.toDate(input.dateOfJoining) ?? employee?.dateOfJoining ?? null;
    if (!dateOfJoining) {
      throw new BadRequestException('dateOfJoining is required for gratuity projection');
    }

    const lastDrawnBasic = Number(input.lastDrawnBasic ?? profile.gratuityLastDrawnSalary ?? 0);
    if (!Number.isFinite(lastDrawnBasic) || lastDrawnBasic <= 0) {
      throw new BadRequestException(
        'lastDrawnBasic must be a positive amount for gratuity projection'
      );
    }

    const projectionDate = this.toDate(input.projectionDate) ?? new Date();
    if (projectionDate < dateOfJoining) {
      throw new BadRequestException('projectionDate cannot be earlier than dateOfJoining');
    }

    const totalServiceYearsExact =
      (projectionDate.getTime() - dateOfJoining.getTime()) / (1000 * 60 * 60 * 24 * 365.25);
    const qualifyingYears =
      Math.floor(totalServiceYearsExact) + (totalServiceYearsExact % 1 >= 0.5 ? 1 : 0);

    const serviceWeight = input.serviceWeight ?? 1;
    const uncappedGratuity =
      GRATUITY_DAYS_FACTOR * lastDrawnBasic * qualifyingYears * serviceWeight;
    // Payment of Gratuity Act ceiling (₹20,00,000): payable gratuity never exceeds the cap.
    const projectedGratuity = Math.min(uncappedGratuity, STATUTORY_GRATUITY_CAP);
    const cappedByStatute = uncappedGratuity > STATUTORY_GRATUITY_CAP;

    const eligibleByService = totalServiceYearsExact >= 5;
    const eligibleByDate = profile.gratuityEligibleDate
      ? projectionDate >= profile.gratuityEligibleDate
      : false;

    return {
      profileId,
      dateOfJoining,
      projectionDate,
      lastDrawnBasic,
      serviceWeight,
      totalServiceYearsExact,
      qualifyingYears,
      eligibleByService,
      eligibleByDate,
      uncappedGratuity,
      statutoryCap: STATUTORY_GRATUITY_CAP,
      cappedByStatute,
      projectedGratuity,
      formula: 'min(15/26 * lastDrawnBasic * qualifyingYears * serviceWeight, 2000000)',
    };
  }

  // ===== Internal Helpers =====
}
