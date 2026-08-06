import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsObject, IsOptional } from 'class-validator';

/**
 * Validated payload for PATCH /companies/:id/settings.
 *
 * The company `settings` JSON blob drives application behaviour (branding, white-label,
 * formats, push gating, etc.), so it must NOT be bound to a bare `Record<string, unknown>`:
 * the global ValidationPipe (`whitelist` + `forbidNonWhitelisted`) only strips/rejects
 * unknown keys when the body is a decorated class. This DTO whitelists the known top-level
 * setting groups so arbitrary, unbounded keys are rejected before they ever reach the merge.
 *
 * Note: the dedicated, verification-gated state is intentionally NOT exposed here. Even when a
 * client supplies `whiteLabeling`/`module25`, the service preserves the sensitive sub-paths
 * (`whiteLabeling.customDomain` / `domainStatus` / `domainVerificationToken` / `domainVerifiedAt`
 * and `module25.systemAdministration.roleHierarchy`) from the persisted record, so this generic
 * endpoint can never self-verify a custom domain or self-promote the role hierarchy.
 */
export class UpdateCompanySettingsDto {
  @ApiPropertyOptional({ description: 'Branding (logo, colors, custom CSS)' })
  @IsOptional()
  @IsObject()
  branding?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'White-label / partner settings' })
  @IsOptional()
  @IsObject()
  whiteLabeling?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Module 25 admin & configuration settings' })
  @IsOptional()
  @IsObject()
  module25?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Push / notification channel settings' })
  @IsOptional()
  @IsObject()
  notifications?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Push notification gating settings' })
  @IsOptional()
  @IsObject()
  push?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Locale / date / number formatting settings' })
  @IsOptional()
  @IsObject()
  formats?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Custom translation overrides' })
  @IsOptional()
  @IsObject()
  customTranslations?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Feature toggles' })
  @IsOptional()
  @IsObject()
  features?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Theme settings' })
  @IsOptional()
  @IsObject()
  theme?: Record<string, unknown>;
}
