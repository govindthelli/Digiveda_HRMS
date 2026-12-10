import { BadRequestException } from '@nestjs/common';

/** Public career apply link. Job postings and portal queue share this so the URL is built once. */
export function buildCareerApplyUrl(slug: string): string {
  const webBaseUrl = String(process.env.WEB_URL || process.env.APP_BASE_URL || '')
    .trim()
    .replace(/\/$/, '');
  if (!webBaseUrl) {
    throw new BadRequestException('WEB_URL or APP_BASE_URL must be configured for career links');
  }
  return `${webBaseUrl}/careers/${slug}`;
}
