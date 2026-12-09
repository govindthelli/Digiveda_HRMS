import { buildScheduledReportEmail } from './scheduled-report-email.builder';

describe('buildScheduledReportEmail', () => {
  const generatedAt = new Date('2026-11-30T09:00:00.000Z');

  it('keeps the existing attachment wording and subject', () => {
    const email = buildScheduledReportEmail({ reportName: 'Headcount', generatedAt });
    expect(email.subject).toBe('[HRMS Reports] Headcount');
    expect(email.html).toContain('The report export is attached to this email.');
    expect(email.text).toBe(
      'Your report "Headcount" was generated at 2026-11-30T09:00:00.000Z. Export attached.'
    );
  });

  it('escapes the report name in HTML and strips line breaks from the subject', () => {
    const email = buildScheduledReportEmail({
      reportName: 'Pay <b>&</b>\r\nBcc: x@y.z',
      generatedAt,
    });
    expect(email.subject).not.toMatch(/[\r\n]/);
    expect(email.html).toContain('Pay &lt;b&gt;&amp;&lt;/b&gt;');
    expect(email.html).not.toContain('<b>&</b>');
  });

  it('sends a sign-in download link with its expiry instead of an attachment for large exports', () => {
    const email = buildScheduledReportEmail({
      reportName: 'Payroll register',
      generatedAt,
      download: {
        url: 'https://api.hrms.test/api/v1/report-deliveries/downloads/d-1',
        expiresAt: new Date('2026-12-07T09:00:00.000Z'),
        sizeBytes: 12 * 1024 * 1024,
      },
    });
    expect(email.html).toContain(
      'href="https://api.hrms.test/api/v1/report-deliveries/downloads/d-1"'
    );
    expect(email.html).toContain('12.0 MB');
    expect(email.text).toContain('until 2026-12-07T09:00:00.000Z');
    expect(email.html).not.toContain('attached');
  });
});
