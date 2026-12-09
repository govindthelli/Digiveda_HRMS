import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import { CreateIntegrationDto, UpdateIntegrationDto, FilterIntegrationDto } from './dto';
import {
  PayrollCycleType,
  Prisma,
  ProjectLifecycleStatus,
  ProjectTaskStatus,
  TimesheetEntryStatus,
  TimesheetEntryType,
} from '@prisma/client';
import { getRequiredIntegerEnv } from '../../config/env.util';
import { buildEmployeeContactExactClauses } from '../../common/utils/employee-contact-search.util';
import { assertSafeOutboundUrl } from '../../common/utils/network-security.util';

interface OutboundPayloadContext {
  provider: string;
  entityType: string;
  recordsTotal: number;
}

interface ProviderAdapter {
  probeEndpoint?: (config: Record<string, unknown>) => string | null;
  syncEndpoint?: (config: Record<string, unknown>) => string | null;
  buildAuthHeaders?: (config: Record<string, unknown>) => Record<string, string>;
  transformOutboundPayload?: (
    payload: Record<string, unknown>,
    ctx: OutboundPayloadContext
  ) => Record<string, unknown>;
}

export interface ProviderMetadata {
  key: string;
  name: string;
  category: string;
  description: string;
  requiredFields: string[];
  icon: string;
}

export abstract class IntegrationsProviderCatalogService {
  protected readonly integrationProbeTimeoutMs = getRequiredIntegerEnv(
    'INTEGRATION_PROBE_TIMEOUT_MS'
  );
  protected readonly integrationAllowPrivateNetwork = false;
  protected readonly integrationAllowedHosts = String(process.env.INTEGRATION_ALLOWED_HOSTS || '')
    .split(',')
    .map(value => value.trim())
    .filter(Boolean);
  protected readonly providerAdapters: Record<string, ProviderAdapter> = {
    AZURE_AD: {
      probeEndpoint: config =>
        this.resolveEndpoint(
          config.ssoUrl,
          `https://login.microsoftonline.com/${config.tenantId || 'common'}/v2.0/.well-known/openid-configuration`
        ),
      syncEndpoint: config =>
        this.resolveEndpoint(
          config.syncEndpoint,
          config.graphEndpoint,
          'https://graph.microsoft.com/v1.0/users'
        ),
      buildAuthHeaders: config => this.buildBearerHeaders(config.accessToken, config.clientSecret),
      transformOutboundPayload: (payload, ctx) => ({
        changeSet: payload,
        source: 'HRMS',
        entityType: ctx.entityType,
      }),
    },
    GOOGLE_WORKSPACE: {
      probeEndpoint: config =>
        this.resolveEndpoint(
          config.discoveryUrl,
          'https://accounts.google.com/.well-known/openid-configuration'
        ),
      syncEndpoint: config =>
        this.resolveEndpoint(
          config.syncEndpoint,
          'https://admin.googleapis.com/admin/directory/v1/users'
        ),
      buildAuthHeaders: config => this.buildBearerHeaders(config.accessToken, config.clientSecret),
    },
    OKTA: {
      probeEndpoint: config =>
        this.resolveEndpoint(
          config.issuer,
          config.baseUrl,
          config.domain ? `https://${config.domain}` : null
        ),
      syncEndpoint: config => this.resolveEndpoint(config.syncEndpoint, config.baseUrl),
      buildAuthHeaders: config => this.buildBearerHeaders(config.apiToken, config.accessToken),
    },
    ONELOGIN: {
      probeEndpoint: config =>
        this.resolveEndpoint(
          config.baseUrl,
          config.issuer,
          config.subdomain ? `https://${config.subdomain}.onelogin.com` : null
        ),
      syncEndpoint: config => this.resolveEndpoint(config.syncEndpoint, config.baseUrl),
      buildAuthHeaders: config => this.buildBearerHeaders(config.accessToken, config.clientSecret),
    },
    OAUTH2_GENERIC: {
      probeEndpoint: config => this.resolveEndpoint(config.authorizationUrl, config.baseUrl),
      syncEndpoint: config => this.resolveEndpoint(config.syncEndpoint, config.baseUrl),
      buildAuthHeaders: config => this.buildBearerHeaders(config.accessToken, config.clientSecret),
    },
    SAML: {
      probeEndpoint: config => this.resolveEndpoint(config.ssoUrl),
    },
    LDAP: {
      probeEndpoint: config => this.resolveEndpoint(config.host),
      syncEndpoint: config => this.resolveEndpoint(config.syncEndpoint, config.host),
      buildAuthHeaders: config =>
        this.buildBasicAuthHeaders(
          typeof config.bindDn === 'string' ? config.bindDn : undefined,
          typeof config.bindPassword === 'string' ? config.bindPassword : undefined
        ),
    },
    SMTP: {
      probeEndpoint: config => this.resolveEndpoint(config.host),
      syncEndpoint: config => this.resolveEndpoint(config.syncEndpoint, config.host),
      buildAuthHeaders: config =>
        this.buildBasicAuthHeaders(
          typeof config.username === 'string' ? config.username : undefined,
          typeof config.password === 'string' ? config.password : undefined
        ),
    },
    SLACK: {
      probeEndpoint: config =>
        this.resolveEndpoint(config.apiUrl, 'https://slack.com/api/auth.test'),
      syncEndpoint: config =>
        this.resolveEndpoint(
          config.webhookUrl,
          config.syncEndpoint,
          'https://slack.com/api/chat.postMessage'
        ),
      buildAuthHeaders: config => this.buildBearerHeaders(config.botToken, config.accessToken),
      transformOutboundPayload: (payload, ctx) => ({
        text: `HRMS sync (${ctx.entityType}) processed ${ctx.recordsTotal} records.`,
        metadata: payload,
      }),
    },
    MS_TEAMS: {
      probeEndpoint: config => this.resolveEndpoint(config.webhookUrl, config.baseUrl),
      syncEndpoint: config =>
        this.resolveEndpoint(config.webhookUrl, config.syncEndpoint, config.baseUrl),
      transformOutboundPayload: (payload, ctx) => ({
        title: 'HRMS Sync Notification',
        text: `${ctx.recordsTotal} ${ctx.entityType} records prepared.`,
        details: payload,
      }),
    },
    WHATSAPP: {
      probeEndpoint: config =>
        this.resolveEndpoint(config.baseUrl, 'https://graph.facebook.com/v20.0'),
      syncEndpoint: config => this.resolveEndpoint(config.syncEndpoint, config.baseUrl),
      buildAuthHeaders: config => this.buildBearerHeaders(config.accessToken),
    },
    TWILIO: {
      probeEndpoint: config =>
        this.resolveEndpoint(config.baseUrl, 'https://api.twilio.com/2010-04-01/Accounts.json'),
      syncEndpoint: config => this.resolveEndpoint(config.syncEndpoint, config.baseUrl),
      buildAuthHeaders: config =>
        this.buildBasicAuthHeaders(
          typeof config.accountSid === 'string' ? config.accountSid : undefined,
          typeof config.authToken === 'string' ? config.authToken : undefined
        ),
    },
    MSG91: {
      probeEndpoint: config =>
        this.resolveEndpoint(config.baseUrl, 'https://api.msg91.com/api/v5/widget/live'),
      syncEndpoint: config => this.resolveEndpoint(config.syncEndpoint, config.baseUrl),
      buildAuthHeaders: (config): Record<string, string> => {
        const authKey = typeof config.authKey === 'string' ? config.authKey.trim() : '';
        if (!authKey) {
          return {};
        }
        return { authkey: authKey };
      },
    },
    SENDGRID: {
      probeEndpoint: config =>
        this.resolveEndpoint(config.baseUrl, 'https://api.sendgrid.com/v3/user/profile'),
      syncEndpoint: config => this.resolveEndpoint(config.syncEndpoint, config.baseUrl),
      buildAuthHeaders: config => this.buildBearerHeaders(config.apiKey),
    },
    AWS_SES: {
      probeEndpoint: config => this.resolveEndpoint(config.baseUrl),
      syncEndpoint: config => this.resolveEndpoint(config.syncEndpoint, config.baseUrl),
    },
    FCM: {
      probeEndpoint: config =>
        this.resolveEndpoint(config.baseUrl, 'https://fcm.googleapis.com/fcm/send'),
      syncEndpoint: config =>
        this.resolveEndpoint(
          config.syncEndpoint,
          config.baseUrl,
          'https://fcm.googleapis.com/fcm/send'
        ),
      buildAuthHeaders: config => this.buildBearerHeaders(config.serverKey, config.accessToken),
    },
    APNS: {
      probeEndpoint: config =>
        this.resolveEndpoint(config.baseUrl, 'https://api.push.apple.com/3/device'),
      syncEndpoint: config =>
        this.resolveEndpoint(
          config.syncEndpoint,
          config.baseUrl,
          'https://api.push.apple.com/3/device'
        ),
      buildAuthHeaders: config => this.buildBearerHeaders(config.jwtToken, config.accessToken),
    },
    MICROSOFT_365: {
      probeEndpoint: config =>
        this.resolveEndpoint(
          config.discoveryUrl,
          `https://login.microsoftonline.com/${config.tenantId || 'common'}/v2.0/.well-known/openid-configuration`
        ),
      syncEndpoint: config =>
        this.resolveEndpoint(
          config.syncEndpoint,
          config.graphEndpoint,
          'https://graph.microsoft.com/v1.0/me'
        ),
      buildAuthHeaders: config => this.buildBearerHeaders(config.accessToken, config.clientSecret),
    },
    ZOOM: {
      probeEndpoint: config =>
        this.resolveEndpoint(config.baseUrl, 'https://api.zoom.us/v2/users/me'),
      syncEndpoint: config => this.resolveEndpoint(config.syncEndpoint, config.baseUrl),
      buildAuthHeaders: config => this.buildBearerHeaders(config.accessToken),
    },
    GOOGLE_MEET: {
      probeEndpoint: config =>
        this.resolveEndpoint(
          config.discoveryUrl,
          'https://www.googleapis.com/discovery/v1/apis/calendar/v3/rest'
        ),
      syncEndpoint: config => this.resolveEndpoint(config.syncEndpoint, config.baseUrl),
      buildAuthHeaders: config => this.buildBearerHeaders(config.accessToken, config.clientSecret),
    },
    JIRA: {
      probeEndpoint: config => this.resolveEndpoint(config.host, config.baseUrl),
      syncEndpoint: config =>
        this.resolveEndpoint(config.syncEndpoint, config.host, config.baseUrl),
      buildAuthHeaders: config =>
        this.buildBasicAuthHeaders(
          typeof config.email === 'string' ? config.email : undefined,
          typeof config.apiToken === 'string' ? config.apiToken : undefined
        ),
    },
    CONFLUENCE: {
      probeEndpoint: config => this.resolveEndpoint(config.host, config.baseUrl),
      syncEndpoint: config =>
        this.resolveEndpoint(config.syncEndpoint, config.host, config.baseUrl),
      buildAuthHeaders: config =>
        this.buildBasicAuthHeaders(
          typeof config.email === 'string' ? config.email : undefined,
          typeof config.apiToken === 'string' ? config.apiToken : undefined
        ),
    },
    NOTION: {
      probeEndpoint: config =>
        this.resolveEndpoint(config.baseUrl, 'https://api.notion.com/v1/users/me'),
      syncEndpoint: config => this.resolveEndpoint(config.syncEndpoint, config.baseUrl),
      buildAuthHeaders: config => this.buildBearerHeaders(config.accessToken, config.apiKey),
    },
    SAP: {
      probeEndpoint: config => this.resolveEndpoint(config.host, config.baseUrl),
      syncEndpoint: config =>
        this.resolveEndpoint(config.syncEndpoint, config.host, config.baseUrl),
      buildAuthHeaders: config =>
        this.buildBasicAuthHeaders(
          typeof config.username === 'string' ? config.username : undefined,
          typeof config.password === 'string' ? config.password : undefined
        ),
    },
    ORACLE: {
      probeEndpoint: config => this.resolveEndpoint(config.host, config.baseUrl),
      syncEndpoint: config =>
        this.resolveEndpoint(config.syncEndpoint, config.host, config.baseUrl),
      buildAuthHeaders: config =>
        this.buildBasicAuthHeaders(
          typeof config.username === 'string' ? config.username : undefined,
          typeof config.password === 'string' ? config.password : undefined
        ),
    },
    TALLY: {
      probeEndpoint: config => this.resolveEndpoint(config.host, config.baseUrl),
      syncEndpoint: config =>
        this.resolveEndpoint(config.syncEndpoint, config.host, config.baseUrl),
    },
    QUICKBOOKS: {
      probeEndpoint: config =>
        this.resolveEndpoint(config.baseUrl, 'https://quickbooks.api.intuit.com'),
      syncEndpoint: config => this.resolveEndpoint(config.syncEndpoint, config.baseUrl),
      buildAuthHeaders: config => this.buildBearerHeaders(config.accessToken),
    },
    XERO: {
      probeEndpoint: config => this.resolveEndpoint(config.baseUrl, 'https://api.xero.com'),
      syncEndpoint: config => this.resolveEndpoint(config.syncEndpoint, config.baseUrl),
      buildAuthHeaders: config => this.buildBearerHeaders(config.accessToken),
    },
    NETSUITE: {
      probeEndpoint: config => this.resolveEndpoint(config.baseUrl, config.host),
      syncEndpoint: config =>
        this.resolveEndpoint(config.syncEndpoint, config.baseUrl, config.host),
      buildAuthHeaders: config => this.buildBearerHeaders(config.accessToken, config.tokenSecret),
    },
    CUSTOM_ERP: {
      probeEndpoint: config => this.resolveEndpoint(config.baseUrl, config.host),
      syncEndpoint: config =>
        this.resolveEndpoint(config.syncEndpoint, config.baseUrl, config.host),
      buildAuthHeaders: config =>
        this.buildBearerHeaders(config.accessToken, config.apiKey, config.secret),
    },
    ZKTECO: {
      probeEndpoint: config => this.resolveEndpoint(config.baseUrl, config.host, config.deviceIp),
      syncEndpoint: config =>
        this.resolveEndpoint(config.syncEndpoint, config.baseUrl, config.host),
      buildAuthHeaders: config => this.buildBearerHeaders(config.accessToken, config.apiKey),
    },
    BIOMAX: {
      probeEndpoint: config => this.resolveEndpoint(config.baseUrl, config.host),
      syncEndpoint: config =>
        this.resolveEndpoint(config.syncEndpoint, config.baseUrl, config.host),
      buildAuthHeaders: config => this.buildBearerHeaders(config.accessToken, config.apiKey),
    },
    HID_ACCESS: {
      probeEndpoint: config => this.resolveEndpoint(config.baseUrl, config.host),
      syncEndpoint: config =>
        this.resolveEndpoint(config.syncEndpoint, config.baseUrl, config.host),
      buildAuthHeaders: config => this.buildBearerHeaders(config.accessToken, config.apiKey),
    },
    CUSTOM_BIOMETRIC: {
      probeEndpoint: config => this.resolveEndpoint(config.baseUrl, config.host),
      syncEndpoint: config =>
        this.resolveEndpoint(config.syncEndpoint, config.baseUrl, config.host),
      buildAuthHeaders: config =>
        this.buildBearerHeaders(config.accessToken, config.apiKey, config.secret),
    },
    AUTHBRIDGE: {
      probeEndpoint: config => this.resolveEndpoint(config.baseUrl, config.host),
      syncEndpoint: config =>
        this.resolveEndpoint(config.syncEndpoint, config.baseUrl, config.host),
      buildAuthHeaders: config => this.buildBearerHeaders(config.accessToken, config.apiKey),
    },
    SPRINGVERIFY: {
      probeEndpoint: config => this.resolveEndpoint(config.baseUrl, config.host),
      syncEndpoint: config =>
        this.resolveEndpoint(config.syncEndpoint, config.baseUrl, config.host),
      buildAuthHeaders: config => this.buildBearerHeaders(config.accessToken, config.apiKey),
    },
    FIRST_ADVANTAGE: {
      probeEndpoint: config => this.resolveEndpoint(config.baseUrl, config.host),
      syncEndpoint: config =>
        this.resolveEndpoint(config.syncEndpoint, config.baseUrl, config.host),
      buildAuthHeaders: config => this.buildBearerHeaders(config.accessToken, config.apiKey),
    },
    HIRERIGHT: {
      probeEndpoint: config => this.resolveEndpoint(config.baseUrl, config.host),
      syncEndpoint: config =>
        this.resolveEndpoint(config.syncEndpoint, config.baseUrl, config.host),
      buildAuthHeaders: config => this.buildBearerHeaders(config.accessToken, config.apiKey),
    },
    IDFY: {
      probeEndpoint: config => this.resolveEndpoint(config.baseUrl, config.host),
      syncEndpoint: config =>
        this.resolveEndpoint(config.syncEndpoint, config.baseUrl, config.host),
      buildAuthHeaders: config => this.buildBearerHeaders(config.accessToken, config.apiKey),
    },
    HDFC_BANK: {
      probeEndpoint: config => this.resolveEndpoint(config.baseUrl, config.host),
      syncEndpoint: config =>
        this.resolveEndpoint(config.syncEndpoint, config.baseUrl, config.host),
      buildAuthHeaders: config => this.buildBearerHeaders(config.accessToken, config.apiKey),
    },
    ICICI_BANK: {
      probeEndpoint: config => this.resolveEndpoint(config.baseUrl, config.host),
      syncEndpoint: config =>
        this.resolveEndpoint(config.syncEndpoint, config.baseUrl, config.host),
      buildAuthHeaders: config => this.buildBearerHeaders(config.accessToken, config.apiKey),
    },
    SBI_BANK: {
      probeEndpoint: config => this.resolveEndpoint(config.baseUrl, config.host),
      syncEndpoint: config =>
        this.resolveEndpoint(config.syncEndpoint, config.baseUrl, config.host),
      buildAuthHeaders: config => this.buildBearerHeaders(config.accessToken, config.apiKey),
    },
    AXIS_BANK: {
      probeEndpoint: config => this.resolveEndpoint(config.baseUrl, config.host),
      syncEndpoint: config =>
        this.resolveEndpoint(config.syncEndpoint, config.baseUrl, config.host),
      buildAuthHeaders: config => this.buildBearerHeaders(config.accessToken, config.apiKey),
    },
    CUSTOM_BANK: {
      probeEndpoint: config => this.resolveEndpoint(config.baseUrl, config.host),
      syncEndpoint: config =>
        this.resolveEndpoint(config.syncEndpoint, config.baseUrl, config.host),
      buildAuthHeaders: config => this.buildBearerHeaders(config.accessToken, config.apiKey),
    },
    NEFT_RTGS_IMPS: {
      probeEndpoint: config => this.resolveEndpoint(config.baseUrl, config.host),
      syncEndpoint: config =>
        this.resolveEndpoint(config.syncEndpoint, config.baseUrl, config.host),
      buildAuthHeaders: config => this.buildBearerHeaders(config.accessToken, config.apiKey),
    },
    SWIFT: {
      probeEndpoint: config => this.resolveEndpoint(config.baseUrl, config.host),
      syncEndpoint: config =>
        this.resolveEndpoint(config.syncEndpoint, config.baseUrl, config.host),
      buildAuthHeaders: config => this.buildBearerHeaders(config.accessToken, config.apiKey),
    },
    EPFO: {
      probeEndpoint: config => this.resolveEndpoint(config.baseUrl, config.host),
      syncEndpoint: config =>
        this.resolveEndpoint(config.syncEndpoint, config.baseUrl, config.host),
      buildAuthHeaders: config =>
        this.buildBasicAuthHeaders(
          typeof config.username === 'string' ? config.username : undefined,
          typeof config.password === 'string' ? config.password : undefined
        ),
    },
    ESIC: {
      probeEndpoint: config => this.resolveEndpoint(config.baseUrl, config.host),
      syncEndpoint: config =>
        this.resolveEndpoint(config.syncEndpoint, config.baseUrl, config.host),
      buildAuthHeaders: config =>
        this.buildBasicAuthHeaders(
          typeof config.username === 'string' ? config.username : undefined,
          typeof config.password === 'string' ? config.password : undefined
        ),
    },
    INCOME_TAX: {
      probeEndpoint: config => this.resolveEndpoint(config.baseUrl, config.host),
      syncEndpoint: config =>
        this.resolveEndpoint(config.syncEndpoint, config.baseUrl, config.host),
      buildAuthHeaders: config =>
        this.buildBasicAuthHeaders(
          typeof config.username === 'string' ? config.username : undefined,
          typeof config.password === 'string' ? config.password : undefined
        ),
    },
    GST: {
      probeEndpoint: config => this.resolveEndpoint(config.baseUrl, config.host),
      syncEndpoint: config =>
        this.resolveEndpoint(config.syncEndpoint, config.baseUrl, config.host),
      buildAuthHeaders: config =>
        this.buildBasicAuthHeaders(
          typeof config.username === 'string' ? config.username : undefined,
          typeof config.password === 'string' ? config.password : undefined
        ),
    },
    MCA: {
      probeEndpoint: config => this.resolveEndpoint(config.baseUrl, config.host),
      syncEndpoint: config =>
        this.resolveEndpoint(config.syncEndpoint, config.baseUrl, config.host),
      buildAuthHeaders: config =>
        this.buildBasicAuthHeaders(
          typeof config.username === 'string' ? config.username : undefined,
          typeof config.password === 'string' ? config.password : undefined
        ),
    },
    STRIPE: {
      probeEndpoint: config =>
        this.resolveEndpoint(config.baseUrl, 'https://api.stripe.com/v1/charges'),
      syncEndpoint: config =>
        this.resolveEndpoint(
          config.syncEndpoint,
          config.baseUrl,
          'https://api.stripe.com/v1/charges'
        ),
      buildAuthHeaders: config => this.buildBearerHeaders(config.secretKey, config.apiKey),
    },
    RAZORPAY: {
      probeEndpoint: config =>
        this.resolveEndpoint(config.baseUrl, 'https://api.razorpay.com/v1/payments'),
      syncEndpoint: config =>
        this.resolveEndpoint(
          config.syncEndpoint,
          config.baseUrl,
          'https://api.razorpay.com/v1/payments'
        ),
      buildAuthHeaders: config =>
        this.buildBasicAuthHeaders(
          typeof config.keyId === 'string' ? config.keyId : undefined,
          typeof config.keySecret === 'string' ? config.keySecret : undefined
        ),
    },
    CUSTOM: {
      probeEndpoint: config => this.resolveEndpoint(config.baseUrl, config.host, config.webhookUrl),
      syncEndpoint: config =>
        this.resolveEndpoint(config.syncEndpoint, config.baseUrl, config.webhookUrl, config.host),
      buildAuthHeaders: config =>
        this.buildBearerHeaders(config.accessToken, config.apiKey, config.secret),
    },
  };

  constructor(protected readonly prisma: PrismaService) {}

  /**
   * Create a new integration configuration
   */

  getAvailableProviders() {
    const providers: ProviderMetadata[] = [
      {
        key: 'AZURE_AD',
        name: 'Azure Active Directory',
        category: 'SSO_AUTH',
        description: 'Microsoft Azure AD for SSO and directory sync',
        requiredFields: ['tenantId', 'clientId', 'clientSecret'],
        icon: 'azure-ad',
      },
      {
        key: 'GOOGLE_WORKSPACE',
        name: 'Google Workspace',
        category: 'SSO_AUTH',
        description: 'Google Workspace for SSO and directory integration',
        requiredFields: ['clientId', 'clientSecret', 'domain'],
        icon: 'google-workspace',
      },
      {
        key: 'OKTA',
        name: 'Okta',
        category: 'SSO_AUTH',
        description: 'Okta identity management and SSO',
        requiredFields: ['domain', 'clientId', 'clientSecret'],
        icon: 'okta',
      },
      {
        key: 'ONELOGIN',
        name: 'OneLogin',
        category: 'SSO_AUTH',
        description: 'OneLogin identity and access management',
        requiredFields: ['subdomain', 'clientId', 'clientSecret'],
        icon: 'onelogin',
      },
      {
        key: 'OAUTH2_GENERIC',
        name: 'OAuth 2.0 (Generic)',
        category: 'SSO_AUTH',
        description: 'Generic OAuth 2.0 identity provider',
        requiredFields: ['authorizationUrl', 'tokenUrl', 'clientId', 'clientSecret'],
        icon: 'oauth2',
      },
      {
        key: 'SAML',
        name: 'SAML 2.0',
        category: 'SSO_AUTH',
        description: 'Generic SAML 2.0 identity provider',
        requiredFields: ['entityId', 'ssoUrl', 'certificate'],
        icon: 'saml',
      },
      {
        key: 'LDAP',
        name: 'LDAP / Active Directory',
        category: 'SSO_AUTH',
        description: 'LDAP or on-premise Active Directory',
        requiredFields: ['host', 'port', 'baseDn', 'bindDn', 'bindPassword'],
        icon: 'ldap',
      },
      {
        key: 'SMTP',
        name: 'SMTP',
        category: 'COMMUNICATION',
        description: 'SMTP relay for outbound emails',
        requiredFields: ['host', 'port', 'username', 'password', 'fromEmail'],
        icon: 'smtp',
      },
      {
        key: 'SLACK',
        name: 'Slack',
        category: 'COMMUNICATION',
        description: 'Slack for notifications and team messaging',
        requiredFields: ['botToken', 'signingSecret'],
        icon: 'slack',
      },
      {
        key: 'MS_TEAMS',
        name: 'Microsoft Teams',
        category: 'COMMUNICATION',
        description: 'Microsoft Teams for notifications and collaboration',
        requiredFields: ['webhookUrl'],
        icon: 'ms-teams',
      },
      {
        key: 'WHATSAPP',
        name: 'WhatsApp Business',
        category: 'COMMUNICATION',
        description: 'WhatsApp Business API for employee communication',
        requiredFields: ['phoneNumberId', 'accessToken'],
        icon: 'whatsapp',
      },
      {
        key: 'TWILIO',
        name: 'Twilio',
        category: 'COMMUNICATION',
        description: 'Twilio for SMS and voice notifications',
        requiredFields: ['accountSid', 'authToken', 'fromNumber'],
        icon: 'twilio',
      },
      {
        key: 'MSG91',
        name: 'MSG91',
        category: 'COMMUNICATION',
        description: 'MSG91 for SMS notifications',
        requiredFields: ['authKey', 'senderId', 'templateId'],
        icon: 'msg91',
      },
      {
        key: 'SENDGRID',
        name: 'SendGrid',
        category: 'COMMUNICATION',
        description: 'SendGrid for transactional email delivery',
        requiredFields: ['apiKey', 'fromEmail'],
        icon: 'sendgrid',
      },
      {
        key: 'AWS_SES',
        name: 'AWS SES',
        category: 'COMMUNICATION',
        description: 'Amazon Simple Email Service for email delivery',
        requiredFields: ['accessKeyId', 'secretAccessKey', 'region', 'fromEmail'],
        icon: 'aws-ses',
      },
      {
        key: 'FCM',
        name: 'Firebase Cloud Messaging',
        category: 'COMMUNICATION',
        description: 'Push notifications via Firebase Cloud Messaging',
        requiredFields: ['serverKey'],
        icon: 'fcm',
      },
      {
        key: 'APNS',
        name: 'Apple Push Notification Service',
        category: 'COMMUNICATION',
        description: 'Push notifications via APNS',
        requiredFields: ['teamId', 'keyId', 'privateKey', 'bundleId'],
        icon: 'apns',
      },
      {
        key: 'ZOOM',
        name: 'Zoom',
        category: 'PRODUCTIVITY',
        description: 'Zoom for video meetings and webinars',
        requiredFields: ['clientId', 'clientSecret', 'accountId'],
        icon: 'zoom',
      },
      {
        key: 'GOOGLE_MEET',
        name: 'Google Meet',
        category: 'PRODUCTIVITY',
        description: 'Google Meet for video conferencing',
        requiredFields: ['clientId', 'clientSecret'],
        icon: 'google-meet',
      },
      {
        key: 'MICROSOFT_365',
        name: 'Microsoft 365',
        category: 'PRODUCTIVITY',
        description: 'Microsoft 365 for Calendar, OneDrive, and Teams',
        requiredFields: ['tenantId', 'clientId', 'clientSecret'],
        icon: 'microsoft-365',
      },
      {
        key: 'JIRA',
        name: 'Jira',
        category: 'PRODUCTIVITY',
        description: 'Atlassian Jira for project and task management',
        requiredFields: ['host', 'email', 'apiToken'],
        icon: 'jira',
      },
      {
        key: 'CONFLUENCE',
        name: 'Confluence',
        category: 'PRODUCTIVITY',
        description: 'Atlassian Confluence for documentation collaboration',
        requiredFields: ['host', 'email', 'apiToken'],
        icon: 'confluence',
      },
      {
        key: 'NOTION',
        name: 'Notion',
        category: 'PRODUCTIVITY',
        description: 'Notion workspace integration',
        requiredFields: ['accessToken'],
        icon: 'notion',
      },
      {
        key: 'SAP',
        name: 'SAP',
        category: 'FINANCE_ACCOUNTING',
        description: 'SAP ERP for finance and accounting integration',
        requiredFields: ['host', 'client', 'username', 'password'],
        icon: 'sap',
      },
      {
        key: 'ORACLE',
        name: 'Oracle Financials',
        category: 'FINANCE_ACCOUNTING',
        description: 'Oracle financial and ERP integration',
        requiredFields: ['host', 'username', 'password', 'serviceName'],
        icon: 'oracle',
      },
      {
        key: 'TALLY',
        name: 'Tally',
        category: 'FINANCE_ACCOUNTING',
        description: 'Tally for accounting and financial management',
        requiredFields: ['host', 'port', 'companyName'],
        icon: 'tally',
      },
      {
        key: 'QUICKBOOKS',
        name: 'QuickBooks',
        category: 'FINANCE_ACCOUNTING',
        description: 'Intuit QuickBooks for accounting and payroll',
        requiredFields: ['clientId', 'clientSecret', 'realmId'],
        icon: 'quickbooks',
      },
      {
        key: 'XERO',
        name: 'Xero',
        category: 'FINANCE_ACCOUNTING',
        description: 'Xero for cloud-based accounting',
        requiredFields: ['clientId', 'clientSecret', 'tenantId'],
        icon: 'xero',
      },
      {
        key: 'NETSUITE',
        name: 'NetSuite',
        category: 'FINANCE_ACCOUNTING',
        description: 'NetSuite ERP integration',
        requiredFields: ['accountId', 'consumerKey', 'consumerSecret', 'tokenId', 'tokenSecret'],
        icon: 'netsuite',
      },
      {
        key: 'CUSTOM_ERP',
        name: 'Custom ERP',
        category: 'FINANCE_ACCOUNTING',
        description: 'Custom ERP finance system integration',
        requiredFields: ['baseUrl', 'apiKey'],
        icon: 'custom-erp',
      },
      {
        key: 'ZKTECO',
        name: 'ZKTeco',
        category: 'BIOMETRIC_ACCESS',
        description: 'ZKTeco biometric attendance device integration',
        requiredFields: ['deviceIp', 'port', 'apiKey'],
        icon: 'zkteco',
      },
      {
        key: 'BIOMAX',
        name: 'Biomax',
        category: 'BIOMETRIC_ACCESS',
        description: 'Biomax biometric device integration',
        requiredFields: ['host', 'apiKey'],
        icon: 'biomax',
      },
      {
        key: 'HID_ACCESS',
        name: 'HID Access Control',
        category: 'BIOMETRIC_ACCESS',
        description: 'HID access control integration',
        requiredFields: ['baseUrl', 'clientId', 'clientSecret'],
        icon: 'hid',
      },
      {
        key: 'CUSTOM_BIOMETRIC',
        name: 'Custom Biometric API',
        category: 'BIOMETRIC_ACCESS',
        description: 'Custom biometric API integration',
        requiredFields: ['baseUrl', 'apiKey'],
        icon: 'custom-biometric',
      },
      {
        key: 'AUTHBRIDGE',
        name: 'AuthBridge',
        category: 'BACKGROUND_VERIFICATION',
        description: 'AuthBridge background verification services',
        requiredFields: ['apiKey', 'clientId'],
        icon: 'authbridge',
      },
      {
        key: 'SPRINGVERIFY',
        name: 'SpringVerify',
        category: 'BACKGROUND_VERIFICATION',
        description: 'SpringVerify background verification services',
        requiredFields: ['apiKey'],
        icon: 'springverify',
      },
      {
        key: 'FIRST_ADVANTAGE',
        name: 'First Advantage',
        category: 'BACKGROUND_VERIFICATION',
        description: 'First Advantage screening services',
        requiredFields: ['apiKey', 'accountId'],
        icon: 'first-advantage',
      },
      {
        key: 'HIRERIGHT',
        name: 'HireRight',
        category: 'BACKGROUND_VERIFICATION',
        description: 'HireRight background screening services',
        requiredFields: ['clientId', 'clientSecret'],
        icon: 'hireright',
      },
      {
        key: 'IDFY',
        name: 'IDfy',
        category: 'BACKGROUND_VERIFICATION',
        description: 'IDfy verification services',
        requiredFields: ['apiKey', 'accountId'],
        icon: 'idfy',
      },
      {
        key: 'HDFC_BANK',
        name: 'HDFC Bank',
        category: 'BANKING',
        description: 'HDFC corporate banking integration',
        requiredFields: ['corporateId', 'apiKey'],
        icon: 'hdfc',
      },
      {
        key: 'ICICI_BANK',
        name: 'ICICI Bank',
        category: 'BANKING',
        description: 'ICICI corporate banking integration',
        requiredFields: ['corporateId', 'apiKey'],
        icon: 'icici',
      },
      {
        key: 'SBI_BANK',
        name: 'SBI',
        category: 'BANKING',
        description: 'SBI corporate banking integration',
        requiredFields: ['corporateId', 'apiKey'],
        icon: 'sbi',
      },
      {
        key: 'AXIS_BANK',
        name: 'Axis Bank',
        category: 'BANKING',
        description: 'Axis corporate banking integration',
        requiredFields: ['corporateId', 'apiKey'],
        icon: 'axis',
      },
      {
        key: 'CUSTOM_BANK',
        name: 'Custom Bank Format',
        category: 'BANKING',
        description: 'Custom bank integration and payout file format',
        requiredFields: ['baseUrl', 'formatCode'],
        icon: 'custom-bank',
      },
      {
        key: 'NEFT_RTGS_IMPS',
        name: 'NEFT/RTGS/IMPS',
        category: 'BANKING',
        description: 'Domestic Indian payment rails integration',
        requiredFields: ['bankCode', 'sourceAccount'],
        icon: 'neft',
      },
      {
        key: 'SWIFT',
        name: 'SWIFT',
        category: 'BANKING',
        description: 'International wire transfer integration',
        requiredFields: ['bicCode', 'sourceAccount'],
        icon: 'swift',
      },
      {
        key: 'EPFO',
        name: 'EPFO Portal',
        category: 'GOVERNMENT_PORTAL',
        description: 'EPFO statutory filing integration',
        requiredFields: ['establishmentId', 'username', 'password'],
        icon: 'epfo',
      },
      {
        key: 'ESIC',
        name: 'ESIC Portal',
        category: 'GOVERNMENT_PORTAL',
        description: 'ESIC statutory filing integration',
        requiredFields: ['employerCode', 'username', 'password'],
        icon: 'esic',
      },
      {
        key: 'INCOME_TAX',
        name: 'Income Tax Portal',
        category: 'GOVERNMENT_PORTAL',
        description: 'Income Tax filing and challan integration',
        requiredFields: ['tan', 'username', 'password'],
        icon: 'income-tax',
      },
      {
        key: 'GST',
        name: 'GST Portal',
        category: 'GOVERNMENT_PORTAL',
        description: 'GST compliance and filing integration',
        requiredFields: ['gstin', 'username', 'password'],
        icon: 'gst',
      },
      {
        key: 'MCA',
        name: 'MCA Portal',
        category: 'GOVERNMENT_PORTAL',
        description: 'Ministry of Corporate Affairs portal integration',
        requiredFields: ['companyCin', 'username', 'password'],
        icon: 'mca',
      },
      {
        key: 'STRIPE',
        name: 'Stripe',
        category: 'FINANCE_ACCOUNTING',
        description: 'Stripe for payment processing',
        requiredFields: ['secretKey', 'webhookSecret'],
        icon: 'stripe',
      },
      {
        key: 'RAZORPAY',
        name: 'Razorpay',
        category: 'FINANCE_ACCOUNTING',
        description: 'Razorpay for payment processing (India)',
        requiredFields: ['keyId', 'keySecret'],
        icon: 'razorpay',
      },
      {
        key: 'LINKEDIN',
        name: 'LinkedIn Job Feed',
        category: 'JOB_PORTAL',
        description: 'LinkedIn-compatible company job feed integration',
        requiredFields: ['adapterMode'],
        icon: 'linkedin',
      },
      {
        key: 'ZWAYAM_AMPLIFY',
        name: 'Zwayam Amplify',
        category: 'JOB_PORTAL',
        description: 'Zwayam Amplify job portal adapter (contract pending)',
        requiredFields: ['apiKey', 'adapterMode'],
        icon: 'zwayam',
      },
      {
        key: 'CUSTOM',
        name: 'Custom Integration',
        category: 'CUSTOM',
        description: 'Custom API integration with configurable endpoints',
        requiredFields: ['baseUrl'],
        icon: 'custom',
      },
    ];

    return { data: providers };
  }

  /**
   * Return integration categories with descriptions
   */
  getCategories() {
    const categories = [
      {
        key: 'SSO_AUTH',
        name: 'SSO & Authentication',
        description: 'Single Sign-On and identity management providers',
        icon: 'shield-check',
      },
      {
        key: 'COMMUNICATION',
        name: 'Communication',
        description: 'Email, SMS, chat, and messaging platforms',
        icon: 'message-circle',
      },
      {
        key: 'FINANCE_ACCOUNTING',
        name: 'Finance & Accounting',
        description: 'ERP, accounting, and payment processing systems',
        icon: 'calculator',
      },
      {
        key: 'PRODUCTIVITY',
        name: 'Productivity',
        description: 'Video conferencing, project management, and collaboration tools',
        icon: 'layout-dashboard',
      },
      {
        key: 'BIOMETRIC_ACCESS',
        name: 'Biometric & Access',
        description: 'Biometric devices and access control systems',
        icon: 'fingerprint',
      },
      {
        key: 'BACKGROUND_VERIFICATION',
        name: 'Background Verification',
        description: 'Employee background check and verification services',
        icon: 'search-check',
      },
      {
        key: 'BANKING',
        name: 'Banking',
        description: 'Banking and financial institution integrations',
        icon: 'building-bank',
      },
      {
        key: 'GOVERNMENT_PORTAL',
        name: 'Government Portal',
        description: 'Government compliance and reporting portals',
        icon: 'landmark',
      },
      {
        key: 'PAYROLL',
        name: 'Payroll',
        description: 'Payroll processing and tax compliance systems',
        icon: 'wallet',
      },
      {
        key: 'STORAGE',
        name: 'Storage',
        description: 'Cloud storage and document management systems',
        icon: 'cloud',
      },
      {
        key: 'JOB_PORTAL',
        name: 'Job Portals',
        description: 'External job portal connections and publishing feeds',
        icon: 'briefcase-business',
      },
      {
        key: 'CUSTOM',
        name: 'Custom',
        description: 'Custom integrations and webhooks',
        icon: 'puzzle',
      },
    ];

    return { data: categories };
  }

  /**
   * Toggle the active status of an integration
   */

  protected validateProviderConfig(provider: string, config: Record<string, unknown>) {
    const providerMeta = this.getAvailableProviders().data.find(p => p.key === provider);

    if (!providerMeta) {
      return; // CUSTOM or unknown provider, skip validation
    }

    const missingFields = providerMeta.requiredFields.filter(field => !config[field]);

    if (missingFields.length > 0) {
      throw new BadRequestException(
        `Missing required configuration fields for ${provider}: ${missingFields.join(', ')}`
      );
    }

    if ((provider === 'LINKEDIN' || provider === 'ZWAYAM_AMPLIFY') &&
      !['SANDBOX', 'PRODUCTION'].includes(String(config.adapterMode || '').toUpperCase())) {
      throw new BadRequestException(
        `adapterMode must be SANDBOX or PRODUCTION for ${provider}`
      );
    }
  }

  protected evaluateConnectionReadiness(
    provider: string,
    config: unknown
  ): { success: boolean; message: string; error?: string } {
    const knownProviders = new Set(
      this.getAvailableProviders().data.map(providerMeta => providerMeta.key)
    );

    if (!knownProviders.has(provider)) {
      return {
        success: false,
        message: 'Unknown provider',
        error: `Provider "${provider}" is not recognized`,
      };
    }

    if (
      !config ||
      typeof config !== 'object' ||
      Array.isArray(config) ||
      Object.keys(config).length === 0
    ) {
      return {
        success: false,
        message: 'Connection readiness check failed',
        error: 'No configuration provided for the integration',
      };
    }

    const shapeErrors = this.validateProviderConfigShape(
      provider,
      config as Record<string, unknown>
    );
    if (shapeErrors.length > 0) {
      return {
        success: false,
        message: 'Connection readiness check failed',
        error: shapeErrors.join('; '),
      };
    }

    return {
      success: true,
      message: `Configuration validated for ${provider}.`,
    };
  }

  protected validateProviderConfigShape(
    provider: string,
    config: Record<string, unknown>
  ): string[] {
    const errors: string[] = [];

    if (provider === 'LINKEDIN' || provider === 'ZWAYAM_AMPLIFY') {
      const mode = String(config.adapterMode || '').toUpperCase();
      if (!['SANDBOX', 'PRODUCTION'].includes(mode)) {
        errors.push('adapterMode must be SANDBOX or PRODUCTION');
      }
    }
    const urlFieldsByProvider: Record<string, string[]> = {
      AZURE_AD: ['ssoUrl', 'graphEndpoint', 'syncEndpoint'],
      GOOGLE_WORKSPACE: ['discoveryUrl', 'syncEndpoint'],
      OKTA: ['issuer', 'baseUrl', 'syncEndpoint'],
      ONELOGIN: ['baseUrl', 'issuer', 'syncEndpoint'],
      OAUTH2_GENERIC: ['authorizationUrl', 'tokenUrl', 'syncEndpoint'],
      SAML: ['ssoUrl'],
      SLACK: ['apiUrl', 'webhookUrl', 'syncEndpoint'],
      MS_TEAMS: ['webhookUrl', 'baseUrl', 'syncEndpoint'],
      TWILIO: ['baseUrl', 'syncEndpoint'],
      MSG91: ['baseUrl', 'syncEndpoint'],
      SENDGRID: ['baseUrl', 'syncEndpoint'],
      AWS_SES: ['baseUrl', 'syncEndpoint'],
      FCM: ['baseUrl', 'syncEndpoint'],
      APNS: ['baseUrl', 'syncEndpoint'],
      ZOOM: ['baseUrl', 'syncEndpoint'],
      GOOGLE_MEET: ['baseUrl', 'syncEndpoint'],
      MICROSOFT_365: ['graphEndpoint', 'syncEndpoint'],
      JIRA: ['host', 'baseUrl', 'syncEndpoint'],
      CONFLUENCE: ['host', 'baseUrl', 'syncEndpoint'],
      NOTION: ['baseUrl', 'syncEndpoint'],
      SAP: ['host', 'baseUrl', 'syncEndpoint'],
      ORACLE: ['host', 'baseUrl', 'syncEndpoint'],
      TALLY: ['host', 'baseUrl', 'syncEndpoint'],
      QUICKBOOKS: ['baseUrl', 'syncEndpoint'],
      XERO: ['baseUrl', 'syncEndpoint'],
      NETSUITE: ['baseUrl', 'host', 'syncEndpoint'],
      CUSTOM_ERP: ['baseUrl', 'host', 'syncEndpoint'],
      ZKTECO: ['baseUrl', 'host', 'deviceIp', 'syncEndpoint'],
      BIOMAX: ['baseUrl', 'host', 'syncEndpoint'],
      HID_ACCESS: ['baseUrl', 'host', 'syncEndpoint'],
      CUSTOM_BIOMETRIC: ['baseUrl', 'host', 'syncEndpoint'],
      AUTHBRIDGE: ['baseUrl', 'host', 'syncEndpoint'],
      SPRINGVERIFY: ['baseUrl', 'host', 'syncEndpoint'],
      FIRST_ADVANTAGE: ['baseUrl', 'host', 'syncEndpoint'],
      HIRERIGHT: ['baseUrl', 'host', 'syncEndpoint'],
      IDFY: ['baseUrl', 'host', 'syncEndpoint'],
      HDFC_BANK: ['baseUrl', 'host', 'syncEndpoint'],
      ICICI_BANK: ['baseUrl', 'host', 'syncEndpoint'],
      SBI_BANK: ['baseUrl', 'host', 'syncEndpoint'],
      AXIS_BANK: ['baseUrl', 'host', 'syncEndpoint'],
      CUSTOM_BANK: ['baseUrl', 'host', 'syncEndpoint'],
      NEFT_RTGS_IMPS: ['baseUrl', 'host', 'syncEndpoint'],
      SWIFT: ['baseUrl', 'host', 'syncEndpoint'],
      EPFO: ['baseUrl', 'host', 'syncEndpoint'],
      ESIC: ['baseUrl', 'host', 'syncEndpoint'],
      INCOME_TAX: ['baseUrl', 'host', 'syncEndpoint'],
      GST: ['baseUrl', 'host', 'syncEndpoint'],
      MCA: ['baseUrl', 'host', 'syncEndpoint'],
      STRIPE: ['baseUrl', 'syncEndpoint'],
      RAZORPAY: ['baseUrl', 'syncEndpoint'],
      CUSTOM: ['baseUrl'],
      LDAP: ['host'],
    };

    const fields = urlFieldsByProvider[provider] || [];
    for (const field of fields) {
      const value = config[field];
      if (typeof value !== 'string' || value.trim().length === 0) continue;
      if (!this.isValidUrl(value)) {
        errors.push(`${field} must be a valid URL`);
      }
    }

    if (provider === 'LDAP' && config.port !== undefined && config.port !== null) {
      const numericPort = Number(config.port);
      if (!Number.isInteger(numericPort) || numericPort <= 0) {
        errors.push('port must be a positive integer');
      }
    }

    if (
      (provider === 'SMTP' || provider === 'TALLY' || provider === 'ZKTECO') &&
      config.port !== undefined &&
      config.port !== null
    ) {
      const numericPort = Number(config.port);
      if (!Number.isInteger(numericPort) || numericPort <= 0) {
        errors.push('port must be a positive integer');
      }
    }

    if (
      provider === 'WHATSAPP' &&
      config.phoneNumberId &&
      !/^\d+$/.test(String(config.phoneNumberId))
    ) {
      errors.push('phoneNumberId must contain only digits');
    }

    if (provider === 'OKTA' && config.domain && !/^[a-zA-Z0-9.-]+$/.test(String(config.domain))) {
      errors.push('domain format is invalid');
    }

    if (
      provider === 'ONELOGIN' &&
      config.subdomain &&
      !/^[a-zA-Z0-9-]+$/.test(String(config.subdomain))
    ) {
      errors.push('subdomain format is invalid');
    }

    return errors;
  }

  protected validateOperationalSettings(
    syncEnabled?: boolean,
    syncDirection?: string,
    syncSchedule?: string
  ) {
    if (!syncEnabled) {
      return;
    }

    const validDirections = ['inbound', 'outbound', 'bidirectional'];
    if (syncDirection && !validDirections.includes(syncDirection)) {
      throw new BadRequestException(`syncDirection must be one of: ${validDirections.join(', ')}`);
    }

    if (syncSchedule && !this.looksLikeCron(syncSchedule)) {
      throw new BadRequestException('syncSchedule must be a valid cron expression with 5 fields');
    }
  }

  protected looksLikeCron(value: string): boolean {
    const parts = value.trim().split(/\s+/);
    if (parts.length !== 5) {
      return false;
    }
    return parts.every(part => /^[0-9*/,-]+$/.test(part));
  }

  protected isValidUrl(value: string): boolean {
    const raw = String(value).trim();
    if (!raw) return false;

    try {
      const candidate = /^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`;
      const parsed = new URL(candidate);
      return Boolean(parsed.hostname);
    } catch {
      return false;
    }
  }

  protected resolveSyncEntityType(syncMapping: unknown, category: string): string {
    const requested =
      syncMapping && typeof syncMapping === 'object'
        ? String((syncMapping as Record<string, unknown>).entityType || '').toLowerCase()
        : '';

    if (requested) {
      return requested;
    }

    switch (category) {
      case 'BIOMETRIC_ACCESS':
        return 'attendance';
      case 'FINANCE_ACCOUNTING':
      case 'PAYROLL':
        return 'payroll';
      default:
        return 'employee';
    }
  }

  protected async probeProviderEndpoint(
    provider: string,
    config: Record<string, unknown>
  ): Promise<{ success: boolean; message: string; error?: string }> {
    const adapter = this.providerAdapters[provider];
    const endpoint = this.normalizeEndpoint(
      adapter?.probeEndpoint?.(config) ||
        this.resolveEndpoint(
          config.ssoUrl,
          config.baseUrl,
          config.host,
          config.apiUrl,
          config.webhookUrl
        )
    );

    if (!endpoint) {
      return {
        success: true,
        message: `No probe endpoint configured for ${provider}; configuration checks passed.`,
      };
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.integrationProbeTimeoutMs);
    const headers = adapter?.buildAuthHeaders?.(config) || {};

    try {
      const safeEndpoint = await this.validateOutboundEndpoint(endpoint);

      let response = await fetch(safeEndpoint, {
        method: 'HEAD',
        signal: controller.signal,
        headers,
      });
      if (!response.ok) {
        response = await fetch(safeEndpoint, {
          method: 'GET',
          signal: controller.signal,
          headers,
        });
      }

      if (!response.ok) {
        return {
          success: false,
          message: 'Endpoint probe failed',
          error: `Endpoint probe for ${provider} returned ${response.status}`,
        };
      }

      return {
        success: true,
        message: `Endpoint probe succeeded for ${provider}.`,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'unknown probe error';
      return {
        success: false,
        message: 'Endpoint probe failed',
        error: `Endpoint probe for ${provider} failed: ${message}`,
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  protected async validateOutboundEndpoint(endpoint: string): Promise<string> {
    return assertSafeOutboundUrl(endpoint, {
      allowHttp: false,
      allowPrivateHosts: this.integrationAllowPrivateNetwork,
      allowedHosts: this.integrationAllowedHosts,
    });
  }

  protected resolveEndpoint(...values: unknown[]): string | null {
    const candidate = values.find(value => typeof value === 'string' && value.trim().length > 0);
    if (typeof candidate !== 'string') {
      return null;
    }
    return candidate.trim();
  }

  protected normalizeEndpoint(value: string | null): string | null {
    if (!value) {
      return null;
    }
    return /^[a-z]+:\/\//i.test(value) ? value : `https://${value}`;
  }

  protected buildBearerHeaders(...tokens: unknown[]): Record<string, string> {
    const token = tokens.find(value => typeof value === 'string' && value.trim().length > 0);
    if (typeof token !== 'string') {
      return {};
    }
    return { authorization: `Bearer ${token.trim()}` };
  }

  protected buildBasicAuthHeaders(username?: string, password?: string): Record<string, string> {
    if (!username || !password) {
      return {};
    }
    const encoded = Buffer.from(`${username}:${password}`).toString('base64');
    return { authorization: `Basic ${encoded}` };
  }

  protected ensureObjectConfig(config: unknown): Record<string, unknown> {
    if (!config || typeof config !== 'object' || Array.isArray(config)) {
      return {};
    }
    return config as Record<string, unknown>;
  }
}
