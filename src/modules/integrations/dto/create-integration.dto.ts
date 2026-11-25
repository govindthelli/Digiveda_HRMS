import {
  IsString,
  IsUUID,
  IsOptional,
  IsBoolean,
  IsEnum,
  IsObject,
  IsNotEmpty,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export enum IntegrationProviderDto {
  AZURE_AD = 'AZURE_AD',
  GOOGLE_WORKSPACE = 'GOOGLE_WORKSPACE',
  OKTA = 'OKTA',
  ONELOGIN = 'ONELOGIN',
  OAUTH2_GENERIC = 'OAUTH2_GENERIC',
  SAML = 'SAML',
  LDAP = 'LDAP',
  SMTP = 'SMTP',
  SLACK = 'SLACK',
  MS_TEAMS = 'MS_TEAMS',
  WHATSAPP = 'WHATSAPP',
  TWILIO = 'TWILIO',
  MSG91 = 'MSG91',
  SENDGRID = 'SENDGRID',
  AWS_SES = 'AWS_SES',
  FCM = 'FCM',
  APNS = 'APNS',
  ZOOM = 'ZOOM',
  GOOGLE_MEET = 'GOOGLE_MEET',
  MICROSOFT_365 = 'MICROSOFT_365',
  JIRA = 'JIRA',
  CONFLUENCE = 'CONFLUENCE',
  NOTION = 'NOTION',
  SAP = 'SAP',
  ORACLE = 'ORACLE',
  TALLY = 'TALLY',
  QUICKBOOKS = 'QUICKBOOKS',
  XERO = 'XERO',
  NETSUITE = 'NETSUITE',
  CUSTOM_ERP = 'CUSTOM_ERP',
  ZKTECO = 'ZKTECO',
  BIOMAX = 'BIOMAX',
  HID_ACCESS = 'HID_ACCESS',
  CUSTOM_BIOMETRIC = 'CUSTOM_BIOMETRIC',
  AUTHBRIDGE = 'AUTHBRIDGE',
  SPRINGVERIFY = 'SPRINGVERIFY',
  FIRST_ADVANTAGE = 'FIRST_ADVANTAGE',
  HIRERIGHT = 'HIRERIGHT',
  IDFY = 'IDFY',
  HDFC_BANK = 'HDFC_BANK',
  ICICI_BANK = 'ICICI_BANK',
  SBI_BANK = 'SBI_BANK',
  AXIS_BANK = 'AXIS_BANK',
  CUSTOM_BANK = 'CUSTOM_BANK',
  NEFT_RTGS_IMPS = 'NEFT_RTGS_IMPS',
  SWIFT = 'SWIFT',
  EPFO = 'EPFO',
  ESIC = 'ESIC',
  INCOME_TAX = 'INCOME_TAX',
  GST = 'GST',
  MCA = 'MCA',
  STRIPE = 'STRIPE',
  RAZORPAY = 'RAZORPAY',
  CUSTOM = 'CUSTOM',
  LINKEDIN = 'LINKEDIN',
  ZWAYAM_AMPLIFY = 'ZWAYAM_AMPLIFY',
}

export enum IntegrationCategoryDto {
  SSO_AUTH = 'SSO_AUTH',
  COMMUNICATION = 'COMMUNICATION',
  FINANCE_ACCOUNTING = 'FINANCE_ACCOUNTING',
  PRODUCTIVITY = 'PRODUCTIVITY',
  BIOMETRIC_ACCESS = 'BIOMETRIC_ACCESS',
  BACKGROUND_VERIFICATION = 'BACKGROUND_VERIFICATION',
  BANKING = 'BANKING',
  GOVERNMENT_PORTAL = 'GOVERNMENT_PORTAL',
  PAYROLL = 'PAYROLL',
  STORAGE = 'STORAGE',
  CUSTOM = 'CUSTOM',
  JOB_PORTAL = 'JOB_PORTAL',
}

export class CreateIntegrationDto {
  @ApiProperty({ description: 'Display name for the integration' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({ enum: IntegrationProviderDto, description: 'Integration provider' })
  @IsEnum(IntegrationProviderDto)
  provider: IntegrationProviderDto;

  @ApiProperty({ enum: IntegrationCategoryDto, description: 'Integration category' })
  @IsEnum(IntegrationCategoryDto)
  category: IntegrationCategoryDto;

  @ApiProperty({ description: 'Company ID' })
  @IsUUID()
  companyId: string;

  @ApiPropertyOptional({ description: 'Description of the integration' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty({
    description:
      'Provider-specific configuration (clientId, clientSecret, apiKey, endpoints, etc.)',
    example: { clientId: 'abc', clientSecret: 'xyz', tenantId: '123' },
  })
  @IsObject()
  config: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Enable SSO for this integration', default: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  ssoEnabled?: boolean;

  @ApiPropertyOptional({ description: 'Enable data sync for this integration', default: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  syncEnabled?: boolean;

  @ApiPropertyOptional({
    description: 'Sync direction: inbound, outbound, or bidirectional',
    example: 'bidirectional',
  })
  @IsOptional()
  @IsString()
  syncDirection?: string;

  @ApiPropertyOptional({ description: 'Cron expression for sync schedule', example: '0 */6 * * *' })
  @IsOptional()
  @IsString()
  syncSchedule?: string;

  @ApiPropertyOptional({
    description: 'Field mapping configuration for sync',
    example: { employeeId: 'externalId', name: 'fullName' },
  })
  @IsOptional()
  @IsObject()
  syncMapping?: Record<string, unknown>;
}
