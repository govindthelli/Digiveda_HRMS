import { PartialType } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsPhoneNumber,
  IsString,
  IsUUID,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CompanyScopedQueryDto {
  @ApiPropertyOptional({ description: 'Company ID override for SUPER_ADMIN context' })
  @IsOptional()
  @IsUUID()
  companyId?: string;
}

export class SessionQueryDto extends CompanyScopedQueryDto {
  @ApiPropertyOptional({ description: 'Filter sessions by user ID' })
  @IsOptional()
  @IsUUID()
  userId?: string;
}

export class UpdateSecurityPolicyDto extends CompanyScopedQueryDto {
  @ApiPropertyOptional({ description: 'Allow login globally for this tenant' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  allowLogin?: boolean;

  @ApiPropertyOptional({ description: 'Minimum password length' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(8)
  @Max(128)
  minPasswordLength?: number;

  @ApiPropertyOptional({ description: 'Require uppercase letters in password' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  requireUppercase?: boolean;

  @ApiPropertyOptional({ description: 'Require lowercase letters in password' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  requireLowercase?: boolean;

  @ApiPropertyOptional({ description: 'Require numbers in password' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  requireNumber?: boolean;

  @ApiPropertyOptional({ description: 'Require special characters in password' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  requireSpecial?: boolean;

  @ApiPropertyOptional({ description: 'Password expiry in days' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(3650)
  passwordExpiryDays?: number;

  @ApiPropertyOptional({ description: 'Password history count to prevent reuse' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(50)
  passwordHistoryCount?: number;

  @ApiPropertyOptional({ description: 'Enforce MFA at login' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  mfaEnforced?: boolean;

  @ApiPropertyOptional({ description: 'Enable IP whitelist' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  ipWhitelistingEnabled?: boolean;

  @ApiPropertyOptional({ type: [String], description: 'Allowed IPs/CIDR blocks' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  ipWhitelist?: string[];

  @ApiPropertyOptional({ description: 'Session timeout in minutes' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(5)
  @Max(10080)
  sessionTimeoutMinutes?: number;

  @ApiPropertyOptional({ description: 'Max concurrent active sessions per user' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(25)
  concurrentSessionLimit?: number;

  @ApiPropertyOptional({ description: 'Enable login time window restriction' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  loginWindowEnabled?: boolean;

  @ApiPropertyOptional({ description: 'Login window start in HH:mm' })
  @IsOptional()
  @IsString()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
    message: 'loginWindowStart must be in HH:mm format',
  })
  loginWindowStart?: string;

  @ApiPropertyOptional({ description: 'Login window end in HH:mm' })
  @IsOptional()
  @IsString()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
    message: 'loginWindowEnd must be in HH:mm format',
  })
  loginWindowEnd?: string;

  @ApiPropertyOptional({ description: 'IANA timezone for login window checks' })
  @IsOptional()
  @IsString()
  loginTimezone?: string;
}

export class UpdateRoleHierarchyDto extends CompanyScopedQueryDto {
  @ApiProperty({
    description: 'Role hierarchy map: child role code -> parent role code array',
    example: { HR_EXECUTIVE: ['HR_MANAGER'], HR_MANAGER: ['HR_ADMIN'] },
  })
  @IsObject()
  mappings: Record<string, string[]>;
}

export class UpdateMasterDataDto extends CompanyScopedQueryDto {
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  countries?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  states?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  cities?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  currencies?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  languages?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  timezones?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  bloodGroups?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  religions?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  nationalities?: string[];

  @ApiPropertyOptional({
    description: 'Custom dropdowns keyed by dropdown code',
    example: { shirt_size: ['S', 'M', 'L'] },
  })
  @IsOptional()
  @IsObject()
  customDropdowns?: Record<string, string[]>;
}

export class NumberingSchemeDto {
  @ApiPropertyOptional({
    description: 'Pattern with tokens: {COMPANY},{YYYY},{YY},{MM},{DD},{SEQ},{SEQ4}',
    example: '{COMPANY}-{YYYY}-{SEQ4}',
  })
  @IsOptional()
  @IsString()
  pattern?: string;

  @ApiPropertyOptional({ description: 'Minimum sequence padding width' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(12)
  sequencePadding?: number;

  @ApiPropertyOptional({ description: 'Sequence start number' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(999999999)
  sequenceStart?: number;

  @ApiPropertyOptional({ enum: ['NEVER', 'YEARLY', 'MONTHLY'] })
  @IsOptional()
  @IsIn(['NEVER', 'YEARLY', 'MONTHLY'])
  resetFrequency?: 'NEVER' | 'YEARLY' | 'MONTHLY';
}

export class UpdateNumberingSchemesDto extends CompanyScopedQueryDto {
  @ApiPropertyOptional({ type: NumberingSchemeDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => NumberingSchemeDto)
  employeeCodeFormat?: NumberingSchemeDto;

  @ApiPropertyOptional({ type: NumberingSchemeDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => NumberingSchemeDto)
  requisitionNumbering?: NumberingSchemeDto;

  @ApiPropertyOptional({ type: NumberingSchemeDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => NumberingSchemeDto)
  invoiceNumbering?: NumberingSchemeDto;

  @ApiPropertyOptional({
    description: 'Custom series keyed by series code',
    additionalProperties: { $ref: '#/components/schemas/NumberingSchemeDto' },
  })
  @IsOptional()
  @IsObject()
  customSeries?: Record<string, NumberingSchemeDto>;
}

export class GenerateNumberDto extends CompanyScopedQueryDto {
  @ApiProperty({ enum: ['EMPLOYEE', 'REQUISITION', 'INVOICE', 'CUSTOM'] })
  @IsIn(['EMPLOYEE', 'REQUISITION', 'INVOICE', 'CUSTOM'])
  scheme: 'EMPLOYEE' | 'REQUISITION' | 'INVOICE' | 'CUSTOM';

  @ApiPropertyOptional({ description: 'Required when scheme = CUSTOM' })
  @IsOptional()
  @IsString()
  customSeriesKey?: string;
}

export class UpdateWorkflowConfigurationDto extends CompanyScopedQueryDto {
  @ApiPropertyOptional({ description: 'Approval workflow definitions' })
  @IsOptional()
  @IsObject()
  approvalWorkflows?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Escalation rules' })
  @IsOptional()
  @IsObject()
  escalationRules?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Auto-approval rules' })
  @IsOptional()
  @IsObject()
  autoApprovalRules?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Delegation rules' })
  @IsOptional()
  @IsObject()
  delegationRules?: Record<string, unknown>;
}

export class NotificationTemplateDto {
  @ApiProperty({ description: 'Template code', example: 'LEAVE_APPROVED' })
  @IsString()
  code: string;

  @ApiPropertyOptional({ description: 'Template subject' })
  @IsOptional()
  @IsString()
  subject?: string;

  @ApiProperty({ description: 'Template body' })
  @IsString()
  body: string;

  @ApiPropertyOptional({ description: 'Active flag' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateNotificationConfigurationDto extends CompanyScopedQueryDto {
  @ApiPropertyOptional({ type: [NotificationTemplateDto] })
  @IsOptional()
  @ValidateNested({ each: true })
  @Type(() => NotificationTemplateDto)
  emailTemplates?: NotificationTemplateDto[];

  @ApiPropertyOptional({ type: [NotificationTemplateDto] })
  @IsOptional()
  @ValidateNested({ each: true })
  @Type(() => NotificationTemplateDto)
  smsTemplates?: NotificationTemplateDto[];

  @ApiPropertyOptional({ description: 'Push notification settings object' })
  @IsOptional()
  @IsObject()
  pushSettings?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Notification routing/rule definitions' })
  @IsOptional()
  @IsObject()
  notificationRules?: Record<string, unknown>;
}

export class SendTestNotificationDto extends CompanyScopedQueryDto {
  @ApiPropertyOptional({ description: 'Email address for test notification' })
  @IsOptional()
  @IsEmail()
  email?: string;

  @ApiPropertyOptional({ description: 'Phone number for test notification' })
  @IsOptional()
  @IsPhoneNumber()
  phone?: string;

  @ApiPropertyOptional({ type: [String], enum: ['EMAIL', 'SMS', 'PUSH'] })
  @IsOptional()
  @IsArray()
  @IsIn(['EMAIL', 'SMS', 'PUSH'], { each: true })
  channels?: Array<'EMAIL' | 'SMS' | 'PUSH'>;

  @ApiPropertyOptional({ description: 'Subject' })
  @IsOptional()
  @IsString()
  subject?: string;

  @ApiPropertyOptional({ description: 'Message body' })
  @IsOptional()
  @IsString()
  message?: string;
}

export class AnalyticsFaqEntryDto {
  @ApiProperty()
  @IsString()
  question: string;

  @ApiProperty()
  @IsString()
  answer: string;
}

export class AnalyticsAiProviderDto {
  @ApiProperty()
  @IsString()
  provider: string;

  @ApiProperty()
  @IsString()
  model: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10)
  priority?: number;
}

export class UpdateAnalyticsAdministrationDto extends CompanyScopedQueryDto {
  @ApiPropertyOptional({ type: [AnalyticsFaqEntryDto] })
  @IsOptional()
  @ValidateNested({ each: true })
  @Type(() => AnalyticsFaqEntryDto)
  faqs?: AnalyticsFaqEntryDto[];

  @ApiPropertyOptional({ description: 'Intent to phrases mapping' })
  @IsOptional()
  @IsObject()
  intentMappings?: Record<string, string[]>;

  @ApiPropertyOptional({ description: 'Escalation rules for chatbot handoff' })
  @IsOptional()
  @IsObject()
  escalationRules?: Record<string, unknown>;

  @ApiPropertyOptional({ type: [AnalyticsAiProviderDto] })
  @IsOptional()
  @ValidateNested({ each: true })
  @Type(() => AnalyticsAiProviderDto)
  providers?: AnalyticsAiProviderDto[];

  @ApiPropertyOptional({ description: 'AI confidence and safety thresholds' })
  @IsOptional()
  @IsObject()
  thresholds?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Predictive analytics tuning values' })
  @IsOptional()
  @IsObject()
  predictiveTuning?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Analytics access control matrix' })
  @IsOptional()
  @IsObject()
  accessControl?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Dashboard landing/default dashboard configuration' })
  @IsOptional()
  @IsObject()
  dashboardDefaults?: Record<string, unknown>;
}

export class FormFieldDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  id?: string;

  @ApiProperty()
  @IsString()
  key: string;

  @ApiProperty()
  @IsString()
  label: string;

  @ApiProperty({ description: 'Field type (text, number, date, select, etc.)' })
  @IsString()
  type: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  required?: boolean;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  options?: string[];

  @ApiPropertyOptional({ description: 'Validation metadata object' })
  @IsOptional()
  @IsObject()
  validationRules?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Conditional logic metadata object' })
  @IsOptional()
  @IsObject()
  conditionalLogic?: Record<string, unknown>;
}

export class FormSectionDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  id?: string;

  @ApiProperty()
  @IsString()
  key: string;

  @ApiProperty()
  @IsString()
  title: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty({ type: [FormFieldDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => FormFieldDto)
  fields: FormFieldDto[];
}

export class CreateFormDefinitionDto extends CompanyScopedQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  id?: string;

  @ApiProperty({ description: 'Form code key' })
  @IsString()
  key: string;

  @ApiProperty({ description: 'Display name' })
  @IsString()
  name: string;

  @ApiPropertyOptional({ description: 'Target module (employees, onboarding, etc.)' })
  @IsOptional()
  @IsString()
  module?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isActive?: boolean;

  @ApiProperty({ type: [FormSectionDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => FormSectionDto)
  sections: FormSectionDto[];
}

export class UpdateFormDefinitionDto extends PartialType(CreateFormDefinitionDto) {}

export class UpdateCustomizationDto extends CompanyScopedQueryDto {
  @ApiPropertyOptional({ description: 'Branding configuration block' })
  @IsOptional()
  @IsObject()
  branding?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Localization configuration block' })
  @IsOptional()
  @IsObject()
  localization?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'White-label configuration block' })
  @IsOptional()
  @IsObject()
  whiteLabeling?: Record<string, unknown>;

  @ApiPropertyOptional({
    description: 'Custom translation overrides, shape: { [lang]: { [namespace]: { key: value } } }',
  })
  @IsOptional()
  @IsObject()
  customTranslations?: Record<string, unknown>;

  @ApiPropertyOptional({
    description:
      'Portal/landing customization block, e.g. { welcomeMessage, heroImageUrl, supportEmail, supportPhone, showAnnouncements, showQuickLinks, featuredLinks: [{ label, url }] }',
  })
  @IsOptional()
  @IsObject()
  portal?: Record<string, unknown>;
}

export class RegisterCustomDomainDto extends CompanyScopedQueryDto {
  @ApiProperty({ description: 'Fully-qualified custom domain, e.g. hr.acme.com' })
  @IsString()
  @Matches(/^(?=.{1,253}$)([a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,}$/, {
    message: 'domain must be a valid fully-qualified hostname',
  })
  domain!: string;
}
