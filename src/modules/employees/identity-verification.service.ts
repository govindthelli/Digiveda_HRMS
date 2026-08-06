import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataVerificationStatus, EmployeeVerificationType } from '@prisma/client';
import { assertSafeOutboundUrl } from '../../common/utils/network-security.util';

type VerificationRequestPayload = Record<string, unknown>;

type VerificationProviderResult = {
  status: DataVerificationStatus;
  score?: number;
  referenceId?: string;
  provider: string;
  details?: Record<string, unknown>;
};

type ProviderConfig = {
  mode: 'DISABLED' | 'HTTP';
  url?: string;
  method: 'POST' | 'PUT' | 'PATCH';
  timeoutMs: number;
  headers: Record<string, string>;
};

@Injectable()
export class IdentityVerificationService {
  private readonly logger = new Logger(IdentityVerificationService.name);

  constructor(private readonly configService: ConfigService) {}

  async verify(
    verificationType: EmployeeVerificationType,
    payload: VerificationRequestPayload
  ): Promise<VerificationProviderResult | null> {
    const keyPrefix = this.getConfigKeyPrefix(verificationType);
    if (!keyPrefix) {
      return null;
    }

    const config = this.readProviderConfig(keyPrefix);
    if (config.mode === 'DISABLED') {
      return null;
    }

    if (!config.url) {
      throw new BadRequestException(
        `${keyPrefix}_HTTP_URL is required when ${keyPrefix}_PROVIDER=HTTP`
      );
    }

    const response = await this.callHttpProvider(config, payload);
    return this.normalizeProviderResponse(response, verificationType);
  }

  private getConfigKeyPrefix(verificationType: EmployeeVerificationType): string | null {
    if (verificationType === EmployeeVerificationType.PAN_VERIFICATION) {
      return 'VERIFICATION_PAN';
    }
    if (verificationType === EmployeeVerificationType.AADHAR_UIDAI) {
      return 'VERIFICATION_AADHAR';
    }
    if (verificationType === EmployeeVerificationType.BANK_ACCOUNT) {
      return 'VERIFICATION_BANK';
    }
    if (verificationType === EmployeeVerificationType.ADDRESS) {
      return 'VERIFICATION_ADDRESS';
    }
    return null;
  }

  private readProviderConfig(prefix: string): ProviderConfig {
    const provider = String(this.configService.get<string>(`${prefix}_PROVIDER`) || 'AUTO')
      .trim()
      .toUpperCase();

    const url =
      String(this.configService.get<string>(`${prefix}_HTTP_URL`) || '').trim() || undefined;

    // Mode resolution:
    // - DISABLED       -> explicitly off (skip verification, fall back to manual flow)
    // - HTTP           -> explicitly on (URL is required; verify() throws otherwise)
    // - AUTO (default) -> on automatically when a URL is configured, off otherwise.
    //   This lets operators enable a provider by simply setting <PREFIX>_HTTP_URL in env.
    let mode: ProviderConfig['mode'];
    if (provider === 'DISABLED') {
      mode = 'DISABLED';
    } else if (provider === 'HTTP') {
      mode = 'HTTP';
    } else {
      mode = url ? 'HTTP' : 'DISABLED';
    }
    const methodRaw = String(this.configService.get<string>(`${prefix}_HTTP_METHOD`) || 'POST')
      .trim()
      .toUpperCase();
    const method: ProviderConfig['method'] =
      methodRaw === 'PUT' || methodRaw === 'PATCH' ? methodRaw : 'POST';

    const timeoutRaw = Number(
      this.configService.get<string>(`${prefix}_HTTP_TIMEOUT_MS`) || '10000'
    );
    const timeoutMs = Number.isFinite(timeoutRaw) && timeoutRaw > 0 ? timeoutRaw : 10000;

    const headersRaw = String(
      this.configService.get<string>(`${prefix}_HTTP_HEADERS`) || ''
    ).trim();
    let headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (headersRaw) {
      try {
        const parsed = JSON.parse(headersRaw) as Record<string, unknown>;
        headers = {
          ...headers,
          ...Object.entries(parsed).reduce<Record<string, string>>((acc, [key, value]) => {
            if (typeof value === 'string') {
              acc[key] = value;
            }
            return acc;
          }, {}),
        };
      } catch {
        throw new BadRequestException(
          `${prefix}_HTTP_HEADERS must be a valid JSON object (e.g. {"Authorization":"Bearer ..."})`
        );
      }
    }

    return { mode, url, method, timeoutMs, headers };
  }

  private async callHttpProvider(
    config: ProviderConfig,
    payload: VerificationRequestPayload
  ): Promise<Record<string, unknown>> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), config.timeoutMs);

    try {
      const safeUrl = await assertSafeOutboundUrl(config.url as string);
      const response = await fetch(safeUrl, {
        method: config.method,
        headers: config.headers,
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      const contentType = String(response.headers.get('content-type') || '').toLowerCase();
      const parsed = contentType.includes('application/json')
        ? ((await response.json()) as Record<string, unknown>)
        : { raw: await response.text() };

      if (!response.ok) {
        const message =
          typeof parsed.error === 'string'
            ? parsed.error
            : typeof parsed.message === 'string'
              ? parsed.message
              : `Verification provider HTTP ${response.status}`;
        throw new BadRequestException(message);
      }

      return parsed;
    } catch (error) {
      if (error instanceof BadRequestException) {
        throw error;
      }

      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Identity provider call failed: ${message}`);
      throw new BadRequestException(`Identity verification provider call failed: ${message}`);
    } finally {
      clearTimeout(timeout);
    }
  }

  private normalizeProviderResponse(
    response: Record<string, unknown>,
    verificationType: EmployeeVerificationType
  ): VerificationProviderResult {
    const status = this.normalizeStatus(response.status, response.isVerified);

    const scoreRaw = response.score;
    const score =
      typeof scoreRaw === 'number'
        ? scoreRaw
        : typeof scoreRaw === 'string' && scoreRaw.trim() !== ''
          ? Number(scoreRaw)
          : undefined;

    const referenceId =
      typeof response.referenceId === 'string'
        ? response.referenceId
        : typeof response.reference === 'string'
          ? response.reference
          : typeof response.txnId === 'string'
            ? response.txnId
            : undefined;

    const provider =
      typeof response.provider === 'string' && response.provider.trim()
        ? response.provider
        : this.defaultProviderName(verificationType);

    return {
      status,
      ...(Number.isFinite(score as number) ? { score } : {}),
      ...(referenceId ? { referenceId } : {}),
      provider,
      details: response,
    };
  }

  private normalizeStatus(rawStatus: unknown, rawIsVerified: unknown): DataVerificationStatus {
    const status = String(rawStatus || '')
      .trim()
      .toUpperCase();

    if (status === 'VERIFIED' || status === 'SUCCESS' || status === 'PASSED') {
      return DataVerificationStatus.VERIFIED;
    }
    if (status === 'REJECTED' || status === 'FAILED' || status === 'INVALID') {
      return DataVerificationStatus.REJECTED;
    }
    if (status === 'IN_PROGRESS' || status === 'PROCESSING' || status === 'PENDING') {
      return DataVerificationStatus.IN_PROGRESS;
    }

    if (typeof rawIsVerified === 'boolean') {
      return rawIsVerified ? DataVerificationStatus.VERIFIED : DataVerificationStatus.REJECTED;
    }

    return DataVerificationStatus.IN_PROGRESS;
  }

  private defaultProviderName(verificationType: EmployeeVerificationType): string {
    if (verificationType === EmployeeVerificationType.PAN_VERIFICATION) {
      return 'PAN_HTTP_PROVIDER';
    }
    if (verificationType === EmployeeVerificationType.AADHAR_UIDAI) {
      return 'AADHAR_HTTP_PROVIDER';
    }
    if (verificationType === EmployeeVerificationType.BANK_ACCOUNT) {
      return 'BANK_HTTP_PROVIDER';
    }
    if (verificationType === EmployeeVerificationType.ADDRESS) {
      return 'ADDRESS_HTTP_PROVIDER';
    }
    return 'HTTP_PROVIDER';
  }
}
