import {
  IsNotEmpty,
  IsUUID,
  IsOptional,
  IsString,
  IsNumber,
  IsBoolean,
  IsDateString,
  IsInt,
  Min,
  Max,
  IsArray,
  IsObject,
  IsIn,
  IsEnum,
  IsEmail,
  registerDecorator,
  ValidationOptions,
  ValidationArguments,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type, Transform } from 'class-transformer';
import {
  StatutoryFilingType,
  PayrollCycleType,
  OffCyclePayrollType,
  DisbursementStatus,
  PfRequestType,
  PfRequestStatus,
} from '@prisma/client';
import { MaxLength } from 'class-validator';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Per-employee adjustment maps (e.g. variablePayByEmployeeId) are keyed by employeeId and
 * hold a numeric amount. Without per-entry validation a privileged caller can inject
 * negative/Infinity/NaN amounts or non-UUID keys that silently alter computed gross/net.
 * This constraint enforces: every key is a UUID and every value is a finite, non-negative
 * number — while preserving the public `Record<string, number>` shape.
 */
export function IsEmployeeAmountMap(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: 'isEmployeeAmountMap',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate(value: unknown) {
          if (value === undefined || value === null) {
            return true; // handled by @IsOptional
          }
          if (typeof value !== 'object' || Array.isArray(value)) {
            return false;
          }
          for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
            if (!UUID_PATTERN.test(key)) {
              return false;
            }
            const amount = typeof raw === 'number' ? raw : Number(raw);
            if (!Number.isFinite(amount) || amount < 0) {
              return false;
            }
          }
          return true;
        },
        defaultMessage(args: ValidationArguments) {
          return `${args.property} must map employee UUIDs to finite, non-negative numbers`;
        },
      },
    });
  };
}

/**
 * Bank-file split instructions are keyed by employeeId and hold an array of
 * { accountId, amount } payment splits. Without per-entry validation a privileged caller can emit
 * a bank file paying negative amounts or amounts unrelated to net pay. This constraint enforces:
 * every key is a UUID, every accountId is a UUID, and every amount is a finite, non-negative
 * number — while preserving the public `Record<string, Array<{accountId; amount}>>` shape.
 * (Sum-equals-netPay is enforced in the service against each payslip.)
 */
export function IsEmployeeSplitInstructionMap(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: 'isEmployeeSplitInstructionMap',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate(value: unknown) {
          if (value === undefined || value === null) {
            return true; // handled by @IsOptional
          }
          if (typeof value !== 'object' || Array.isArray(value)) {
            return false;
          }
          for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
            if (!UUID_PATTERN.test(key) || !Array.isArray(raw)) {
              return false;
            }
            for (const entry of raw) {
              if (!entry || typeof entry !== 'object') {
                return false;
              }
              const { accountId, amount } = entry as { accountId?: unknown; amount?: unknown };
              if (typeof accountId !== 'string' || !UUID_PATTERN.test(accountId)) {
                return false;
              }
              const numericAmount = typeof amount === 'number' ? amount : Number(amount);
              if (!Number.isFinite(numericAmount) || numericAmount < 0) {
                return false;
              }
            }
          }
          return true;
        },
        defaultMessage(args: ValidationArguments) {
          return `${args.property} must map employee UUIDs to arrays of { accountId: UUID, amount: non-negative number }`;
        },
      },
    });
  };
}

export class BankFileSplitInstructionDto {
  @ApiProperty({ description: 'Employee bank account ID to credit' })
  @IsNotEmpty()
  @IsUUID()
  accountId: string;

  @ApiProperty({ description: 'Amount to credit to this account (must be non-negative)' })
  @IsNotEmpty()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  amount: number;
}

// ============================================
// PAYROLL RUN DTOs
// ============================================

export class CreatePayrollRunDto {
  @ApiProperty({ description: 'Company ID' })
  @IsNotEmpty()
  @IsUUID()
  companyId: string;

  @ApiProperty({ description: 'Payroll month (1-12)' })
  @IsNotEmpty()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(12)
  month: number;

  @ApiProperty({ description: 'Payroll year' })
  @IsNotEmpty()
  @Type(() => Number)
  @IsInt()
  @Min(2020)
  @Max(2100)
  year: number;

  @ApiPropertyOptional({
    description: 'Payroll cycle type',
    enum: PayrollCycleType,
    default: PayrollCycleType.MONTHLY,
  })
  @IsOptional()
  @IsEnum(PayrollCycleType)
  cycleType?: PayrollCycleType;

  @ApiPropertyOptional({ description: 'Custom cycle days when cycleType=CUSTOM' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  customCycleDays?: number;

  @ApiPropertyOptional({
    description: 'Off-cycle reason type when cycleType=OFF_CYCLE',
    enum: OffCyclePayrollType,
  })
  @IsOptional()
  @IsEnum(OffCyclePayrollType)
  offCycleType?: OffCyclePayrollType;

  @ApiProperty({ description: 'Pay period start date' })
  @IsNotEmpty()
  @IsDateString()
  payPeriodStart: string;

  @ApiProperty({ description: 'Pay period end date' })
  @IsNotEmpty()
  @IsDateString()
  payPeriodEnd: string;

  @ApiProperty({ description: 'Payment date' })
  @IsNotEmpty()
  @IsDateString()
  payDate: string;

  @ApiPropertyOptional({ description: 'Notes for the payroll run' })
  @IsOptional()
  @IsString()
  notes?: string;
}

export class ProcessPayrollDto {
  @ApiPropertyOptional({
    description: 'Specific employee IDs to process (blank = all active employees)',
  })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  employeeIds?: string[];

  @ApiPropertyOptional({ description: 'Include attendance-based LOP deductions' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  includeAttendance?: boolean;

  @ApiPropertyOptional({ description: 'Include loan EMI deductions' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  includeLoanEMI?: boolean;

  @ApiPropertyOptional({ description: 'Include approved reimbursements in payroll payout' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  includeApprovedReimbursements?: boolean;

  @ApiPropertyOptional({ description: 'Include approved overtime payout' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  includeOvertime?: boolean;

  @ApiPropertyOptional({ description: 'Include approved leave data for paid/unpaid leave split' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  includeLeaveData?: boolean;

  @ApiPropertyOptional({
    description: 'Include advance recovery deductions based on imported values',
  })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  includeAdvanceRecovery?: boolean;

  @ApiPropertyOptional({
    description: 'Overtime multiplier when payouting approved overtime',
    default: 1.5,
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  overtimeRateMultiplier?: number;

  @ApiPropertyOptional({
    description:
      'When true, holiday/weekend/night-shift premiums stack additively on a day; ' +
      'when false (default) only the single highest applicable premium is paid.',
    default: false,
  })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  stackShiftPremiums?: boolean;

  @ApiPropertyOptional({
    description: 'Imported variable pay by employeeId (e.g., {"employeeId": 10000})',
    type: Object,
  })
  @IsOptional()
  @IsObject()
  @IsEmployeeAmountMap()
  variablePayByEmployeeId?: Record<string, number>;

  @ApiPropertyOptional({
    description: 'Imported arrears by employeeId',
    type: Object,
  })
  @IsOptional()
  @IsObject()
  @IsEmployeeAmountMap()
  arrearsByEmployeeId?: Record<string, number>;

  @ApiPropertyOptional({
    description: 'Imported reimbursement payout by employeeId',
    type: Object,
  })
  @IsOptional()
  @IsObject()
  @IsEmployeeAmountMap()
  reimbursementByEmployeeId?: Record<string, number>;

  @ApiPropertyOptional({
    description: 'Imported overtime hours by employeeId',
    type: Object,
  })
  @IsOptional()
  @IsObject()
  @IsEmployeeAmountMap()
  overtimeHoursByEmployeeId?: Record<string, number>;

  @ApiPropertyOptional({
    description: 'Imported advance recovery by employeeId',
    type: Object,
  })
  @IsOptional()
  @IsObject()
  @IsEmployeeAmountMap()
  advanceRecoveryByEmployeeId?: Record<string, number>;

  @ApiPropertyOptional({
    description: 'Imported LOP days by employeeId',
    type: Object,
  })
  @IsOptional()
  @IsObject()
  @IsEmployeeAmountMap()
  leaveWithoutPayDaysByEmployeeId?: Record<string, number>;
}

export class UpdatePayrollRunDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  payDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;
}

export class GenerateStatutoryFilingDto {
  @ApiProperty({ enum: StatutoryFilingType })
  @IsNotEmpty()
  filingType: StatutoryFilingType;

  @ApiPropertyOptional({ description: 'Override due date' })
  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @ApiPropertyOptional({ description: 'Reference number from filing portal' })
  @IsOptional()
  @IsString()
  referenceNumber?: string;

  @ApiPropertyOptional({ description: 'Additional filing remarks' })
  @IsOptional()
  @IsString()
  remarks?: string;
}

export class MarkStatutoryFilingDto {
  @ApiPropertyOptional({ description: 'Reference number from filing portal' })
  @IsOptional()
  @IsString()
  referenceNumber?: string;

  @ApiPropertyOptional({ description: 'Remarks or confirmation notes' })
  @IsOptional()
  @IsString()
  remarks?: string;
}

export class GenerateBankFileDto {
  @ApiPropertyOptional({
    description: 'Disbursement mode',
    enum: ['NEFT', 'RTGS', 'IMPS', 'INTERNATIONAL'],
    default: 'NEFT',
  })
  @IsOptional()
  @IsString()
  @IsIn(['NEFT', 'RTGS', 'IMPS', 'INTERNATIONAL'])
  mode?: 'NEFT' | 'RTGS' | 'IMPS' | 'INTERNATIONAL';

  @ApiPropertyOptional({
    description:
      'Optional explicit split instructions by employeeId. Example: {"employeeId": [{"accountId":"uuid","amount":25000}]}',
    type: Object,
  })
  @IsOptional()
  @IsObject()
  @IsEmployeeSplitInstructionMap()
  splitByEmployeeId?: Record<string, Array<BankFileSplitInstructionDto>>;
}

export class SavePayrollCorrectionsDto {
  @ApiPropertyOptional({
    description: 'Imported variable pay by employeeId',
    type: Object,
  })
  @IsOptional()
  @IsObject()
  @IsEmployeeAmountMap()
  variablePayByEmployeeId?: Record<string, number>;

  @ApiPropertyOptional({
    description: 'Imported arrears by employeeId',
    type: Object,
  })
  @IsOptional()
  @IsObject()
  @IsEmployeeAmountMap()
  arrearsByEmployeeId?: Record<string, number>;

  @ApiPropertyOptional({
    description: 'Imported reimbursement payout by employeeId',
    type: Object,
  })
  @IsOptional()
  @IsObject()
  @IsEmployeeAmountMap()
  reimbursementByEmployeeId?: Record<string, number>;

  @ApiPropertyOptional({
    description: 'Imported overtime hours by employeeId',
    type: Object,
  })
  @IsOptional()
  @IsObject()
  @IsEmployeeAmountMap()
  overtimeHoursByEmployeeId?: Record<string, number>;

  @ApiPropertyOptional({
    description: 'Imported advance recovery by employeeId',
    type: Object,
  })
  @IsOptional()
  @IsObject()
  @IsEmployeeAmountMap()
  advanceRecoveryByEmployeeId?: Record<string, number>;

  @ApiPropertyOptional({
    description: 'Imported leave without pay days by employeeId',
    type: Object,
  })
  @IsOptional()
  @IsObject()
  @IsEmployeeAmountMap()
  leaveWithoutPayDaysByEmployeeId?: Record<string, number>;

  @ApiPropertyOptional({ description: 'Audit note for the correction batch' })
  @IsOptional()
  @IsString()
  note?: string;
}

export class ImportPaymentConfirmationsDto {
  @ApiProperty({
    description: 'Payment confirmation records keyed by employee code',
    example: [
      {
        employeeCode: 'EMP001',
        status: 'SUCCESS',
        reference: 'UTR123456',
        method: 'NEFT',
      },
    ],
    type: [Object],
  })
  @IsArray()
  confirmations: Array<{
    employeeCode: string;
    status: DisbursementStatus;
    reference?: string;
    method?: string;
    failureReason?: string;
  }>;
}

export class EmailPayslipDto {
  @ApiPropertyOptional({
    description:
      "Recipient. Must be one of the employee's emails on file: work or personal for HR and finance, work email only for the employee",
  })
  @IsOptional()
  @IsString()
  @IsEmail()
  @MaxLength(254)
  to?: string;

  @ApiPropertyOptional({ description: 'PDF password override' })
  @IsOptional()
  @IsString()
  password?: string;

  @ApiPropertyOptional({ description: 'Template code to render this payslip' })
  @IsOptional()
  @IsString()
  templateCode?: string;

  @ApiPropertyOptional({ description: 'Language code for localized labels', default: 'en-US' })
  @IsOptional()
  @IsString()
  languageCode?: string;
}

export class UpsertPayslipTemplateDto {
  @ApiPropertyOptional({ description: 'Company ID. Null for global templates.' })
  @IsOptional()
  @IsUUID()
  companyId?: string;

  @ApiProperty({ description: 'Template code', example: 'DEFAULT_IN' })
  @IsNotEmpty()
  @IsString()
  code: string;

  @ApiProperty({ description: 'Template name', example: 'Default India Template' })
  @IsNotEmpty()
  @IsString()
  name: string;

  @ApiPropertyOptional({ description: 'Language code', default: 'en-US' })
  @IsOptional()
  @IsString()
  languageCode?: string;

  @ApiPropertyOptional({ description: 'Localized label dictionary', type: Object })
  @IsOptional()
  @IsObject()
  labels?: Record<string, string>;

  @ApiPropertyOptional({ description: 'Layout metadata JSON', type: Object })
  @IsOptional()
  @IsObject()
  layout?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Mark template as default for company/language' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isDefault?: boolean;
}

export class MarkPayslipDisbursementDto {
  @ApiProperty({ enum: DisbursementStatus })
  @IsNotEmpty()
  @IsEnum(DisbursementStatus)
  status: DisbursementStatus;

  @ApiPropertyOptional({ description: 'Disbursement method e.g. CASH/CHEQUE/NEFT' })
  @IsOptional()
  @IsString()
  method?: string;

  @ApiPropertyOptional({ description: 'Bank/payment reference number' })
  @IsOptional()
  @IsString()
  reference?: string;

  @ApiPropertyOptional({ description: 'Failure reason when status=FAILED' })
  @IsOptional()
  @IsString()
  failureReason?: string;
}

export class ReversePayrollDto {
  @ApiPropertyOptional({ description: 'Reason for reversal (audit trail)' })
  @IsOptional()
  @IsString()
  reason?: string;
}

export class PayrollMakerCheckerDto {
  @ApiPropertyOptional({
    description:
      'Super admin only: reason for approving or paying a run you already processed or approved (audit trail)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  overrideReason?: string;
}

export class CancelPayrollDto {
  @ApiPropertyOptional({ description: 'Reason for cancelling the run (audit trail)' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;
}

export class PayrollUnlockRequestDto {
  @ApiProperty({ description: 'Why the locked run must be reopened (audit trail)' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  reason!: string;
}

// ============================================
// FULL & FINAL DTOs
// ============================================

export class InitiateFullAndFinalDto {
  @ApiProperty({ description: 'Employee ID' })
  @IsNotEmpty()
  @IsUUID()
  employeeId: string;

  @ApiProperty({ description: 'Last working date' })
  @IsNotEmpty()
  @IsDateString()
  lastWorkingDate: string;

  @ApiPropertyOptional({ description: 'Resignation date' })
  @IsOptional()
  @IsDateString()
  resignationDate?: string;

  @ApiPropertyOptional({ description: 'Notice period days required' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  noticePeriodDays?: number;

  @ApiPropertyOptional({ description: 'Notice period days served' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  noticePeriodServed?: number;
}

export class UpdateFullAndFinalDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  leaveBalance?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  leaveEncashmentAmount?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  gratuityAmount?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  salaryDue?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  bonusDue?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  reimbursementDue?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  noticePeriodServed?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  noticeRecoveryAmount?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  loanRecovery?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  advanceRecovery?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  assetRecovery?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  otherDeductions?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  tdsDeduction?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  approverComments?: string;
}

export class MarkFullAndFinalPaidDto {
  @ApiPropertyOptional({ description: 'Payment reference id/UTR' })
  @IsOptional()
  @IsString()
  payoutReference?: string;
}

export class ApproveFullAndFinalDto {
  @ApiPropertyOptional({ description: 'Approver comments' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  comments?: string;
}

// ============================================
// STATUTORY PROFILE / PF REQUEST DTOs
// ============================================

export class UpsertStatutoryProfileDto {
  @ApiPropertyOptional({ description: 'PF account number' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  pfNumber?: string;

  @ApiPropertyOptional({ description: 'Universal Account Number (UAN)' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  uanNumber?: string;

  @ApiPropertyOptional({ description: 'ESI Insured Person (IP) number' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  esiIpNumber?: string;

  @ApiPropertyOptional({ description: 'Professional Tax registration number' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  ptRegistrationNumber?: string;

  @ApiPropertyOptional({ description: 'Labour Welfare Fund registration number' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  lwfRegistrationNumber?: string;

  @ApiPropertyOptional({ description: 'PF registration date (ISO 8601)' })
  @IsOptional()
  @IsDateString()
  pfRegisteredAt?: string;

  @ApiPropertyOptional({ description: 'ESI registration date (ISO 8601)' })
  @IsOptional()
  @IsDateString()
  esiRegisteredAt?: string;

  @ApiPropertyOptional({ description: 'Remarks' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  remarks?: string;
}

export class CreatePfRequestDto {
  @ApiProperty({ description: 'PF form request type', enum: PfRequestType })
  @IsNotEmpty()
  @IsEnum(PfRequestType)
  requestType: PfRequestType;

  @ApiPropertyOptional({ description: 'Form-specific data captured for this request', type: Object })
  @IsOptional()
  @IsObject()
  formData?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Requester comments' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  comments?: string;
}

export class UpdatePfRequestStatusDto {
  @ApiProperty({ description: 'New request status', enum: PfRequestStatus })
  @IsNotEmpty()
  @IsEnum(PfRequestStatus)
  status: PfRequestStatus;

  @ApiPropertyOptional({ description: 'Reference number from the PF portal' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  referenceNumber?: string;

  @ApiPropertyOptional({ description: 'Reviewer comments' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  comments?: string;
}
