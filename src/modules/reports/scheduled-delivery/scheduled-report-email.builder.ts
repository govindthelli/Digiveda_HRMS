/**
 * Email content for a ledger delivery. Same wording as the existing scheduled-report email
 * (ReportsService.sendReportEmail), plus the download-link variant for oversized exports.
 * Kept in one place so Phase 3 notification templates can replace it without touching the
 * worker. The subject names only the report, never recipient or row data.
 */

export interface ScheduledReportEmailInput {
  reportName: string;
  generatedAt: Date;
  /** Set when the export is too large to attach (D5). */
  download?: { url: string; expiresAt: Date; sizeBytes: number };
}

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const toMb = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

export function buildScheduledReportEmail(input: ScheduledReportEmailInput) {
  const name = String(input.reportName || 'Report')
    .replace(/[\r\n]+/g, ' ')
    .trim();
  const generated = input.generatedAt.toISOString();
  const subject = `[HRMS Reports] ${name}`.slice(0, 200);

  if (input.download) {
    const expires = input.download.expiresAt.toISOString();
    const size = toMb(input.download.sizeBytes);
    return {
      subject,
      html: [
        `<p>Your scheduled report <strong>${escapeHtml(name)}</strong> is ready.</p>`,
        `<p>Generated at: ${generated}</p>`,
        `<p>The export (${size}) is too large to attach. Sign in to HRMS and download it here:</p>`,
        `<p><a href="${escapeHtml(input.download.url)}">Download the report</a></p>`,
        `<p>The link works only for you, after you sign in, until ${expires}.</p>`,
      ].join(''),
      text: [
        `Your report "${name}" was generated at ${generated}.`,
        `The export (${size}) is too large to attach. Sign in to HRMS and download it: ${input.download.url}`,
        `The link works only for you, after you sign in, until ${expires}.`,
      ].join('\n'),
    };
  }

  return {
    subject,
    html: [
      `<p>Your scheduled report <strong>${escapeHtml(name)}</strong> is ready.</p>`,
      `<p>Generated at: ${generated}</p>`,
      '<p>The report export is attached to this email.</p>',
    ].join(''),
    text: `Your report "${name}" was generated at ${generated}. Export attached.`,
  };
}
