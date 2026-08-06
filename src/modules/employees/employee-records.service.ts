import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../../common/prisma';
import { CreateEmployeeDto } from './dto/create-employee.dto';
import { UpdateEmployeeDto } from './dto/update-employee.dto';
import { EmployeeFilterDto } from './dto/employee-filter.dto';
import { PaginatedResponseDto } from '../../common/dto';
import {
  AccountType,
  AddressType,
  ApprovalWorkflowStatus,
  DataVerificationStatus,
  DocumentType,
  EmployeeChangeRequestSection,
  EmployeeDirectoryVisibility,
  EmployeeLifecycleEventType,
  EmployeeVerificationType,
  Prisma,
  Relationship,
  WebhookEventType,
} from '@prisma/client';
import {
  AnalyzeOrgChartScenarioDto,
  CreateEmployeeLifecycleEventDto,
  EmployeeLifecycleEmployeeUpdateDto,
  CreateOrgChartScenarioDto,
  CreateEmployeeProfileChangeRequestDto,
  EmployeeLifecycleEventFilterDto,
  OrgChartScenarioFilterDto,
  EmployeeProfileChangeRequestFilterDto,
  ReviewEmployeeLifecycleEventDto,
  ReviewEmployeeProfileChangeRequestDto,
  UpdateOrgChartScenarioDto,
  UpdateDirectoryPrivacyDto,
} from './dto';
import { FaceVerificationService } from './face-verification.service';
import { IdentityVerificationService } from './identity-verification.service';
import { NotificationsService } from '../notifications/notifications.service';
import { LettersService } from '../letters/letters.service';
import { AdminConfigService } from '../admin-config/admin-config.service';
import { WebhooksService } from '../webhooks/webhooks.service';
import {
  type EmployeeSearchableContactField,
  buildEmployeeContactContainsClauses,
  buildEmployeeContactExactClauses,
  matchesAnyEmployeeContactSearch,
} from '../../common/utils/employee-contact-search.util';

type OrgChartEmployeeRecord = {
  id: string;
  employeeCode: string;
  firstName: string;
  lastName: string;
  profilePhoto: string | null;
  reportingManagerId: string | null;
  secondaryManagerId: string | null;
  departmentId: string | null;
  locationId: string | null;
  designation: { name: string } | null;
  department: { id: string; name: string } | null;
  location: { id: string; name: string } | null;
};

type EmployeeCodeClient = {
  company: {
    findUnique: (args: Prisma.CompanyFindUniqueArgs) => Promise<{ code: string } | null>;
  };
  employee: {
    findMany: (args: Prisma.EmployeeFindManyArgs) => Promise<Array<{ employeeCode: string }>>;
  };
};

import { EmployeeDirectoryService } from './employee-directory.service';

export abstract class EmployeeRecordsService extends EmployeeDirectoryService {
  async upsertAddress(
    employeeId: string,
    addressData: {
      type: 'CURRENT' | 'PERMANENT' | 'CORRESPONDENCE';
      addressLine1: string;
      addressLine2?: string;
      city: string;
      state: string;
      country?: string;
      pincode: string;
      latitude?: number;
      longitude?: number;
      verificationStatus?: DataVerificationStatus;
      changeReason?: string;
      addressId?: string;
      isCurrent?: boolean;
    }
  ) {
    const employee = await this.prisma.employee.findUnique({ where: { id: employeeId } });
    if (!employee) throw new NotFoundException('Employee not found');

    const addressPayload = {
      type: addressData.type,
      addressLine1: addressData.addressLine1,
      addressLine2: addressData.addressLine2,
      city: addressData.city,
      state: addressData.state,
      country: addressData.country,
      pincode: addressData.pincode,
      verificationStatus: addressData.verificationStatus,
      changeReason: addressData.changeReason,
    };

    const nextData = {
      ...addressPayload,
      ...(addressData.latitude !== undefined ? { latitude: String(addressData.latitude) } : {}),
      ...(addressData.longitude !== undefined ? { longitude: String(addressData.longitude) } : {}),
    };

    const requestedAddressId =
      typeof addressData.addressId === 'string' && addressData.addressId.trim()
        ? addressData.addressId.trim()
        : undefined;

    if (requestedAddressId) {
      const existingAddress = await this.prisma.employeeAddress.findFirst({
        where: { id: requestedAddressId, employeeId },
      });
      if (!existingAddress) {
        throw new NotFoundException('Address record not found');
      }

      const updated = await this.prisma.employeeAddress.update({
        where: { id: existingAddress.id },
        data: nextData,
      });

      await this.prisma.employeeAddressChange.create({
        data: {
          addressId: existingAddress.id,
          changeReason: addressData.changeReason,
          previousData: this.toJsonValue(JSON.parse(JSON.stringify(existingAddress))),
          updatedData: this.toJsonValue(JSON.parse(JSON.stringify(updated))),
        },
      });

      if (updated.isCurrent) {
        await this.prisma.employeeAddress.updateMany({
          where: {
            employeeId,
            type: updated.type,
            isCurrent: true,
            NOT: { id: updated.id },
          },
          data: { isCurrent: false },
        });
      }

      return updated;
    }

    const shouldBeCurrent = addressData.isCurrent !== false;
    if (shouldBeCurrent) {
      const existingCurrentAddresses = await this.prisma.employeeAddress.findMany({
        where: { employeeId, type: addressData.type, isCurrent: true },
      });

      if (existingCurrentAddresses.length > 0) {
        await this.prisma.employeeAddress.updateMany({
          where: { employeeId, type: addressData.type, isCurrent: true },
          data: { isCurrent: false },
        });

        for (const existingCurrentAddress of existingCurrentAddresses) {
          await this.prisma.employeeAddressChange.create({
            data: {
              addressId: existingCurrentAddress.id,
              changeReason: addressData.changeReason || 'Superseded by newer address entry',
              previousData: this.toJsonValue(JSON.parse(JSON.stringify(existingCurrentAddress))),
              updatedData: this.toJsonValue(
                JSON.parse(
                  JSON.stringify({
                    ...existingCurrentAddress,
                    isCurrent: false,
                  })
                )
              ),
            },
          });
        }
      }
    }

    return this.prisma.employeeAddress.create({
      data: { employeeId, ...nextData, isCurrent: shouldBeCurrent },
    });
  }

  async getAddressHistory(employeeId: string, type?: 'CURRENT' | 'PERMANENT' | 'CORRESPONDENCE') {
    const employee = await this.prisma.employee.findUnique({ where: { id: employeeId } });
    if (!employee) throw new NotFoundException('Employee not found');

    return this.prisma.employeeAddressChange.findMany({
      where: {
        address: {
          employeeId,
          ...(type ? { type } : {}),
        },
      },
      include: {
        address: {
          select: {
            id: true,
            type: true,
            addressLine1: true,
            city: true,
            state: true,
            country: true,
            pincode: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async removeAddress(employeeId: string, addressId: string) {
    await this.ensureEmployeeExists(employeeId);

    const address = await this.prisma.employeeAddress.findFirst({
      where: { id: addressId, employeeId },
    });
    if (!address) {
      throw new NotFoundException('Address record not found');
    }

    await this.prisma.employeeAddress.delete({
      where: { id: addressId },
    });

    if (address.isCurrent) {
      const fallback = await this.prisma.employeeAddress.findFirst({
        where: { employeeId, type: address.type },
        orderBy: { createdAt: 'desc' },
      });
      if (fallback) {
        await this.prisma.employeeAddress.update({
          where: { id: fallback.id },
          data: { isCurrent: true },
        });
      }
    }

    return { message: 'Address removed successfully' };
  }

  // Add employee document
  async addDocument(
    employeeId: string,
    documentData: {
      documentType:
        | 'PAN_CARD'
        | 'AADHAR_CARD'
        | 'PASSPORT'
        | 'DRIVING_LICENSE'
        | 'VOTER_ID'
        | 'WORK_PERMIT'
        | 'VISA'
        | 'OTHER';
      documentNumber?: string;
      documentName?: string;
      issuedDate?: Date;
      expiryDate?: Date;
      filePath?: string;
      verificationSource?: string;
      verificationReference?: string;
      verificationRemarks?: string;
      documentMetadata?: Record<string, unknown>;
      expiryAlertEnabled?: boolean;
    }
  ) {
    const employee = await this.prisma.employee.findUnique({ where: { id: employeeId } });
    if (!employee) throw new NotFoundException('Employee not found');

    const data = {
      ...documentData,
      documentMetadata: this.toJsonValue(documentData.documentMetadata),
    };

    return this.prisma.employeeDocument.create({
      data: { employeeId, ...data },
    });
  }

  async updateDocument(
    employeeId: string,
    documentId: string,
    documentData: {
      documentType?:
        | 'PAN_CARD'
        | 'AADHAR_CARD'
        | 'PASSPORT'
        | 'DRIVING_LICENSE'
        | 'VOTER_ID'
        | 'WORK_PERMIT'
        | 'VISA'
        | 'OTHER';
      documentNumber?: string;
      documentName?: string;
      issuedDate?: Date;
      expiryDate?: Date;
      filePath?: string;
      verificationSource?: string;
      verificationReference?: string;
      verificationRemarks?: string;
      documentMetadata?: Record<string, unknown>;
      expiryAlertEnabled?: boolean;
    }
  ) {
    await this.ensureEmployeeExists(employeeId);

    const existing = await this.prisma.employeeDocument.findFirst({
      where: { id: documentId, employeeId },
    });
    if (!existing) {
      throw new NotFoundException('Document record not found');
    }

    return this.prisma.employeeDocument.update({
      where: { id: documentId },
      data: {
        ...documentData,
        documentMetadata:
          documentData.documentMetadata !== undefined
            ? this.toJsonValue(documentData.documentMetadata)
            : undefined,
      },
    });
  }

  async removeDocument(employeeId: string, documentId: string) {
    await this.ensureEmployeeExists(employeeId);

    const existing = await this.prisma.employeeDocument.findFirst({
      where: { id: documentId, employeeId },
    });
    if (!existing) {
      throw new NotFoundException('Document record not found');
    }

    await this.prisma.employeeDocument.delete({
      where: { id: documentId },
    });

    return { message: 'Document removed successfully' };
  }

  // Add bank account
  async addBankAccount(
    employeeId: string,
    bankData: {
      bankName: string;
      branchName?: string;
      accountNumber: string;
      ifscCode: string;
      accountType?: 'SAVINGS' | 'CURRENT' | 'SALARY';
      isPrimary?: boolean;
      swiftCode?: string;
      iban?: string;
      bankCountry?: string;
    }
  ) {
    const employee = await this.prisma.employee.findUnique({ where: { id: employeeId } });
    if (!employee) throw new NotFoundException('Employee not found');

    const normalizedIfsc = this.normalizeIfscCode(bankData.ifscCode);

    // If this is primary, unset others
    if (bankData.isPrimary) {
      await this.prisma.employeeBankAccount.updateMany({
        where: { employeeId },
        data: { isPrimary: false },
      });
    }

    return this.prisma.employeeBankAccount.create({
      data: {
        employeeId,
        ...bankData,
        ifscCode: normalizedIfsc,
        swiftCode: bankData.swiftCode?.trim() || undefined,
        iban: bankData.iban?.trim() || undefined,
        bankCountry: bankData.bankCountry?.trim() || undefined,
      },
    });
  }

  async updateBankAccount(
    employeeId: string,
    accountId: string,
    bankData: {
      bankName?: string;
      branchName?: string;
      accountNumber?: string;
      ifscCode?: string;
      accountType?: 'SAVINGS' | 'CURRENT' | 'SALARY';
      isPrimary?: boolean;
      swiftCode?: string;
      iban?: string;
      bankCountry?: string;
    }
  ) {
    await this.ensureEmployeeExists(employeeId);

    const existing = await this.prisma.employeeBankAccount.findFirst({
      where: { id: accountId, employeeId },
    });
    if (!existing) {
      throw new NotFoundException('Bank account record not found');
    }

    const normalizedIfsc =
      typeof bankData.ifscCode === 'string' && bankData.ifscCode.trim()
        ? this.normalizeIfscCode(bankData.ifscCode)
        : undefined;

    if (bankData.isPrimary) {
      await this.prisma.employeeBankAccount.updateMany({
        where: { employeeId, NOT: { id: accountId } },
        data: { isPrimary: false },
      });
    }

    return this.prisma.employeeBankAccount.update({
      where: { id: accountId },
      data: {
        ...(bankData.bankName !== undefined ? { bankName: bankData.bankName.trim() } : {}),
        ...(bankData.branchName !== undefined
          ? { branchName: bankData.branchName.trim() || null }
          : {}),
        ...(bankData.accountNumber !== undefined
          ? { accountNumber: bankData.accountNumber.trim() }
          : {}),
        ...(normalizedIfsc !== undefined ? { ifscCode: normalizedIfsc } : {}),
        ...(bankData.accountType !== undefined ? { accountType: bankData.accountType } : {}),
        ...(bankData.isPrimary !== undefined ? { isPrimary: bankData.isPrimary } : {}),
        ...(bankData.swiftCode !== undefined
          ? { swiftCode: bankData.swiftCode.trim() || null }
          : {}),
        ...(bankData.iban !== undefined ? { iban: bankData.iban.trim() || null } : {}),
        ...(bankData.bankCountry !== undefined
          ? { bankCountry: bankData.bankCountry.trim() || null }
          : {}),
      },
    });
  }

  async removeBankAccount(employeeId: string, accountId: string) {
    await this.ensureEmployeeExists(employeeId);

    const existing = await this.prisma.employeeBankAccount.findFirst({
      where: { id: accountId, employeeId },
    });
    if (!existing) {
      throw new NotFoundException('Bank account record not found');
    }

    await this.prisma.employeeBankAccount.delete({
      where: { id: accountId },
    });

    if (existing.isPrimary) {
      const fallback = await this.prisma.employeeBankAccount.findFirst({
        where: { employeeId },
        orderBy: { createdAt: 'desc' },
      });
      if (fallback) {
        await this.prisma.employeeBankAccount.update({
          where: { id: fallback.id },
          data: { isPrimary: true },
        });
      }
    }

    return { message: 'Bank account removed successfully' };
  }

  // Add family member
  async addFamilyMember(
    employeeId: string,
    familyData: {
      name: string;
      relationship:
        | 'SPOUSE'
        | 'FATHER'
        | 'MOTHER'
        | 'SON'
        | 'DAUGHTER'
        | 'BROTHER'
        | 'SISTER'
        | 'GUARDIAN'
        | 'OTHER';
      dateOfBirth?: Date;
      gender?: 'MALE' | 'FEMALE' | 'OTHER';
      mobileNumber?: string;
      email?: string;
      isEmergencyContact?: boolean;
      isDependent?: boolean;
      isNominee?: boolean;
      nomineePercentage?: number;
    }
  ) {
    const employee = await this.prisma.employee.findUnique({ where: { id: employeeId } });
    if (!employee) throw new NotFoundException('Employee not found');

    return this.prisma.employeeFamily.create({
      data: { employeeId, ...familyData },
    });
  }

  async updateFamilyMember(
    employeeId: string,
    familyMemberId: string,
    familyData: {
      name?: string;
      relationship?:
        | 'SPOUSE'
        | 'FATHER'
        | 'MOTHER'
        | 'SON'
        | 'DAUGHTER'
        | 'BROTHER'
        | 'SISTER'
        | 'GUARDIAN'
        | 'OTHER';
      dateOfBirth?: Date;
      gender?: 'MALE' | 'FEMALE' | 'OTHER';
      mobileNumber?: string;
      email?: string;
      isEmergencyContact?: boolean;
      isDependent?: boolean;
      isNominee?: boolean;
      nomineePercentage?: number;
    }
  ) {
    await this.ensureEmployeeExists(employeeId);

    const existing = await this.prisma.employeeFamily.findFirst({
      where: { id: familyMemberId, employeeId },
    });
    if (!existing) {
      throw new NotFoundException('Family member record not found');
    }

    return this.prisma.employeeFamily.update({
      where: { id: familyMemberId },
      data: {
        ...familyData,
        ...(familyData.nomineePercentage !== undefined
          ? { nomineePercentage: familyData.nomineePercentage }
          : {}),
      },
    });
  }

  async removeFamilyMember(employeeId: string, familyMemberId: string) {
    await this.ensureEmployeeExists(employeeId);

    const existing = await this.prisma.employeeFamily.findFirst({
      where: { id: familyMemberId, employeeId },
    });
    if (!existing) {
      throw new NotFoundException('Family member record not found');
    }

    await this.prisma.employeeFamily.delete({
      where: { id: familyMemberId },
    });

    return { message: 'Family member removed successfully' };
  }

  // Add education
  async addEducation(
    employeeId: string,
    educationData: {
      qualificationType?: string;
      degree: string;
      institution: string;
      fieldOfStudy?: string;
      startYear?: number;
      endYear?: number;
      grade?: string;
      verificationStatus?: DataVerificationStatus;
      isVerified?: boolean;
      documentPath?: string;
    }
  ) {
    const employee = await this.prisma.employee.findUnique({ where: { id: employeeId } });
    if (!employee) throw new NotFoundException('Employee not found');

    return this.prisma.employeeEducation.create({
      data: { employeeId, ...educationData },
    });
  }

  async updateEducation(
    employeeId: string,
    educationId: string,
    educationData: {
      qualificationType?: string;
      degree?: string;
      institution?: string;
      fieldOfStudy?: string;
      startYear?: number;
      endYear?: number;
      grade?: string;
      verificationStatus?: DataVerificationStatus;
      isVerified?: boolean;
      documentPath?: string;
    }
  ) {
    await this.ensureEmployeeExists(employeeId);

    const existing = await this.prisma.employeeEducation.findFirst({
      where: { id: educationId, employeeId },
    });
    if (!existing) {
      throw new NotFoundException('Education record not found');
    }

    return this.prisma.employeeEducation.update({
      where: { id: educationId },
      data: educationData,
    });
  }

  async removeEducation(employeeId: string, educationId: string) {
    await this.ensureEmployeeExists(employeeId);

    const existing = await this.prisma.employeeEducation.findFirst({
      where: { id: educationId, employeeId },
    });
    if (!existing) {
      throw new NotFoundException('Education record not found');
    }

    await this.prisma.employeeEducation.delete({
      where: { id: educationId },
    });

    return { message: 'Education record removed successfully' };
  }

  // Add experience
  async addExperience(
    employeeId: string,
    experienceData: {
      companyName: string;
      designation: string;
      startDate?: Date;
      endDate?: Date;
      description?: string;
      location?: string;
      referenceName?: string;
      referenceContact?: string;
      referenceEmail?: string;
      backgroundVerificationStatus?: DataVerificationStatus;
      isCurrentJob?: boolean;
      documentPath?: string;
      experienceLetterPath?: string;
    }
  ) {
    const employee = await this.prisma.employee.findUnique({ where: { id: employeeId } });
    if (!employee) throw new NotFoundException('Employee not found');

    return this.prisma.employeeExperience.create({
      data: { employeeId, ...experienceData },
    });
  }

  async updateExperience(
    employeeId: string,
    experienceId: string,
    experienceData: {
      companyName?: string;
      designation?: string;
      startDate?: Date;
      endDate?: Date;
      description?: string;
      location?: string;
      referenceName?: string;
      referenceContact?: string;
      referenceEmail?: string;
      backgroundVerificationStatus?: DataVerificationStatus;
      isCurrentJob?: boolean;
      documentPath?: string;
      experienceLetterPath?: string;
    }
  ) {
    await this.ensureEmployeeExists(employeeId);

    const existing = await this.prisma.employeeExperience.findFirst({
      where: { id: experienceId, employeeId },
    });
    if (!existing) {
      throw new NotFoundException('Experience record not found');
    }

    return this.prisma.employeeExperience.update({
      where: { id: experienceId },
      data: experienceData,
    });
  }

  async removeExperience(employeeId: string, experienceId: string) {
    await this.ensureEmployeeExists(employeeId);

    const existing = await this.prisma.employeeExperience.findFirst({
      where: { id: experienceId, employeeId },
    });
    if (!existing) {
      throw new NotFoundException('Experience record not found');
    }

    await this.prisma.employeeExperience.delete({
      where: { id: experienceId },
    });

    return { message: 'Experience record removed successfully' };
  }

  async recordVerificationEvent(
    employeeId: string,
    verificationData: {
      verificationType: EmployeeVerificationType;
      status?: DataVerificationStatus;
      score?: number;
      referenceId?: string;
      notes?: string;
      payload?: Record<string, unknown>;
    },
    options?: { canManageIdentity?: boolean }
  ) {
    // Only HR-privileged actors may choose the identity-of-record reference image.
    // For self-service (an employee verifying their own record) the reference is
    // always forced to the stored, HR-managed profilePhoto so a caller cannot mark
    // their own profile VERIFIED against an attacker-supplied reference image.
    const canManageIdentity = options?.canManageIdentity === true;
    const employee = await this.prisma.employee.findUnique({ where: { id: employeeId } });
    if (!employee) throw new NotFoundException('Employee not found');

    const payload = this.ensureObject(verificationData.payload);
    let resolvedStatus = verificationData.status ?? DataVerificationStatus.IN_PROGRESS;
    let resolvedScore =
      verificationData.score !== undefined ? Number(verificationData.score) : undefined;
    let resolvedReferenceId = verificationData.referenceId;

    if (
      verificationData.verificationType !== EmployeeVerificationType.FACE_MATCH &&
      verificationData.status !== undefined
    ) {
      throw new BadRequestException(
        'Manual status overrides are not allowed for provider-backed verifications'
      );
    }

    if (verificationData.verificationType === EmployeeVerificationType.FACE_MATCH) {
      // Self-service callers cannot influence the reference: always use the stored
      // profilePhoto. Only HR-privileged actors may override with an explicit
      // referenceImagePath (e.g. re-enrolling against a corrected record image).
      const clientReferenceImagePath =
        canManageIdentity &&
        typeof payload.referenceImagePath === 'string' &&
        payload.referenceImagePath.trim()
          ? payload.referenceImagePath.trim()
          : null;
      const referenceImagePath = clientReferenceImagePath || employee.profilePhoto;
      const probeImagePath =
        typeof payload.probeImagePath === 'string' && payload.probeImagePath.trim()
          ? payload.probeImagePath
          : typeof payload.selfieImagePath === 'string' && payload.selfieImagePath.trim()
            ? payload.selfieImagePath
            : undefined;

      if (!referenceImagePath || !probeImagePath) {
        throw new BadRequestException(
          'Face verification requires both referenceImagePath and probeImagePath/selfieImagePath'
        );
      }

      const opencvResult = await this.faceVerificationService.verifyWithOpenCv({
        referenceImagePath,
        probeImagePath,
      });

      resolvedScore = opencvResult.score;
      resolvedStatus = opencvResult.isMatch
        ? DataVerificationStatus.VERIFIED
        : DataVerificationStatus.REJECTED;
      payload.provider = opencvResult.provider;
      payload.score = opencvResult.score;
      payload.isMatch = opencvResult.isMatch;
      payload.liveness = opencvResult.liveness;
      payload.details = opencvResult.details || {};
      payload.referenceImagePath = referenceImagePath;
      payload.probeImagePath = probeImagePath;
    } else {
      if (verificationData.verificationType === EmployeeVerificationType.BANK_ACCOUNT) {
        await this.hydrateBankVerificationPayload(employeeId, payload);
      }

      const providerResult = await this.identityVerificationService.verify(
        verificationData.verificationType,
        payload
      );

      if (!providerResult) {
        throw new BadRequestException(
          `${this.humanizeVerificationType(
            verificationData.verificationType
          )} provider is not configured`
        );
      }

      resolvedStatus = providerResult.status;
      if (providerResult.score !== undefined && Number.isFinite(providerResult.score)) {
        resolvedScore = providerResult.score;
      }
      if (!resolvedReferenceId && providerResult.referenceId) {
        resolvedReferenceId = providerResult.referenceId;
      }

      payload.provider = providerResult.provider;
      if (providerResult.referenceId && typeof payload.referenceNumber !== 'string') {
        payload.referenceNumber = providerResult.referenceId;
      }
      payload.providerResponse = providerResult.details || {};
    }

    return this.prisma.$transaction(async tx => {
      const event = await tx.employeeVerificationEvent.create({
        data: {
          employeeId,
          verificationType: verificationData.verificationType,
          status: resolvedStatus,
          score: resolvedScore !== undefined ? String(resolvedScore) : undefined,
          referenceId: resolvedReferenceId,
          notes: verificationData.notes,
          payload: this.toJsonValue(payload),
          verifiedAt: resolvedStatus === DataVerificationStatus.VERIFIED ? new Date() : undefined,
        },
      });

      if (verificationData.verificationType === EmployeeVerificationType.FACE_MATCH) {
        await tx.employee.update({
          where: { id: employeeId },
          data: {
            profileVerificationStatus: resolvedStatus,
            profileVerificationScore:
              resolvedScore !== undefined ? String(resolvedScore) : undefined,
            profileVerifiedAt:
              resolvedStatus === DataVerificationStatus.VERIFIED ? new Date() : undefined,
            profileVerificationNotes: verificationData.notes,
          },
        });
      }

      if (verificationData.verificationType === EmployeeVerificationType.AADHAR_UIDAI) {
        const explicitDocumentId =
          typeof payload.documentId === 'string' ? payload.documentId : null;
        const targetDocument = explicitDocumentId
          ? await tx.employeeDocument.findFirst({
              where: {
                id: explicitDocumentId,
                employeeId,
              },
            })
          : await tx.employeeDocument.findFirst({
              where: {
                employeeId,
                documentType: 'AADHAR_CARD',
              },
              orderBy: { createdAt: 'desc' },
            });

        if (targetDocument) {
          await tx.employeeDocument.update({
            where: { id: targetDocument.id },
            data: {
              isVerified: resolvedStatus === DataVerificationStatus.VERIFIED,
              verificationStatus: resolvedStatus,
              verifiedAt:
                resolvedStatus === DataVerificationStatus.VERIFIED ? new Date() : undefined,
              verificationSource: typeof payload.provider === 'string' ? payload.provider : 'UIDAI',
              verificationReference:
                resolvedReferenceId ||
                (typeof payload.referenceNumber === 'string' ? payload.referenceNumber : undefined),
              verificationRemarks: verificationData.notes,
            },
          });
        }
      }

      if (verificationData.verificationType === EmployeeVerificationType.BANK_ACCOUNT) {
        const explicitAccountId = typeof payload.accountId === 'string' ? payload.accountId : null;
        const targetAccount = explicitAccountId
          ? await tx.employeeBankAccount.findFirst({
              where: { id: explicitAccountId, employeeId },
            })
          : await tx.employeeBankAccount.findFirst({
              where: { employeeId },
              orderBy: [{ isPrimary: 'desc' }, { createdAt: 'desc' }],
            });

        if (targetAccount) {
          await tx.employeeBankAccount.updateMany({
            where: { id: targetAccount.id, employeeId },
            data: {
              isVerified: resolvedStatus === DataVerificationStatus.VERIFIED,
              verificationStatus: resolvedStatus,
              verifiedAt:
                resolvedStatus === DataVerificationStatus.VERIFIED ? new Date() : undefined,
              verificationRef:
                resolvedReferenceId ||
                (typeof payload.referenceNumber === 'string' ? payload.referenceNumber : undefined),
            },
          });
        }
      }

      if (verificationData.verificationType === EmployeeVerificationType.ADDRESS) {
        const explicitAddressId = typeof payload.addressId === 'string' ? payload.addressId : null;
        const targetAddress = explicitAddressId
          ? await tx.employeeAddress.findFirst({
              where: { id: explicitAddressId, employeeId },
            })
          : await tx.employeeAddress.findFirst({
              where: { employeeId, isCurrent: true },
              orderBy: { createdAt: 'desc' },
            });

        if (targetAddress) {
          await tx.employeeAddress.updateMany({
            where: { id: targetAddress.id, employeeId },
            data: {
              verificationStatus: resolvedStatus,
              verifiedAt:
                resolvedStatus === DataVerificationStatus.VERIFIED ? new Date() : undefined,
            },
          });
        }
      }

      if (verificationData.verificationType === EmployeeVerificationType.PAN_VERIFICATION) {
        const explicitDocumentId =
          typeof payload.documentId === 'string' ? payload.documentId : null;
        const targetDocument = explicitDocumentId
          ? await tx.employeeDocument.findFirst({
              where: {
                id: explicitDocumentId,
                employeeId,
              },
            })
          : await tx.employeeDocument.findFirst({
              where: {
                employeeId,
                documentType: 'PAN_CARD',
              },
              orderBy: { createdAt: 'desc' },
            });

        if (targetDocument) {
          await tx.employeeDocument.update({
            where: { id: targetDocument.id },
            data: {
              isVerified: resolvedStatus === DataVerificationStatus.VERIFIED,
              verificationStatus: resolvedStatus,
              verifiedAt:
                resolvedStatus === DataVerificationStatus.VERIFIED ? new Date() : undefined,
              verificationSource:
                typeof payload.provider === 'string' ? payload.provider : 'PAN_SERVICE',
              verificationReference:
                resolvedReferenceId ||
                (typeof payload.referenceNumber === 'string' ? payload.referenceNumber : undefined),
              verificationRemarks: verificationData.notes,
            },
          });
        }
      }

      return event;
    });
  }

  private async hydrateBankVerificationPayload(
    employeeId: string,
    payload: Record<string, unknown>
  ) {
    const explicitAccountId = typeof payload.accountId === 'string' ? payload.accountId : null;
    const targetAccount = explicitAccountId
      ? await this.prisma.employeeBankAccount.findFirst({
          where: { id: explicitAccountId, employeeId },
        })
      : await this.prisma.employeeBankAccount.findFirst({
          where: { employeeId },
          orderBy: [{ isPrimary: 'desc' }, { createdAt: 'desc' }],
        });

    if (!targetAccount) {
      throw new NotFoundException('Bank account record not found for verification');
    }

    payload.accountId = targetAccount.id;
    payload.accountNumber =
      typeof payload.accountNumber === 'string' && payload.accountNumber.trim()
        ? payload.accountNumber.trim()
        : targetAccount.accountNumber;
    payload.ifscCode = this.normalizeIfscCode(
      typeof payload.ifscCode === 'string' && payload.ifscCode.trim()
        ? payload.ifscCode
        : targetAccount.ifscCode
    );
    payload.bankName =
      typeof payload.bankName === 'string' && payload.bankName.trim()
        ? payload.bankName.trim()
        : targetAccount.bankName;
  }

  // Get headcount statistics
}
