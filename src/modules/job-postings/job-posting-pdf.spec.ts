import { renderJobDescriptionPdf, textRuns } from './job-posting-pdf';

function pageCount(buffer: Buffer): number {
  const text = buffer.toString('latin1');
  return text.match(/\/Type\s*\/Page(?!s)/g)?.length ?? 0;
}

describe('job description PDF', () => {
  const hindi =
    'यह एक सॉफ्टवेयर इंजीनियर की भूमिका है। उम्मीदवार को टाइपस्क्रिप्ट, डेटाबेस और सुरक्षित सिस्टम का अनुभव होना चाहिए। ';

  it('draws a mixed title, a Hindi paragraph, a rupee salary, and more than one page', async () => {
    const title = 'Platform Engineer सॉफ्टवेयर';
    expect(textRuns(title).map(run => run.font)).toEqual(['NotoSans', 'NotoSansDevanagari']);
    expect(textRuns('Salary ₹').every(run => run.font === 'NotoSans')).toBe(true);

    const buffer = await renderJobDescriptionPdf({
      title,
      description: Array.from({ length: 160 }, () => hindi).join('\n'),
      locationLabel: 'Noida',
      showSalary: true,
      salaryMin: 800000,
      salaryMax: 1200000,
      salaryCurrency: '₹',
      salaryFrequency: 'YEARLY',
    });

    expect(buffer.subarray(0, 4).toString()).toBe('%PDF');
    expect(pageCount(buffer)).toBeGreaterThanOrEqual(3);
    expect(buffer.includes(Buffer.from('NotoSans'))).toBe(true);
    expect(buffer.includes(Buffer.from('NotoSansDevanagari'))).toBe(true);
  });
});
