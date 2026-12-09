import { DOMParser } from '@xmldom/xmldom';
import { buildLinkedInFeedXml, cdata, escapeXml, sanitizeLinkedInHtml, LinkedInFeedJob } from './linkedin-feed-xml';

const job = (overrides: Partial<LinkedInFeedJob> = {}): LinkedInFeedJob => ({
  partnerJobId: 'job-123',
  company: 'Acme',
  title: 'Engineer',
  description: `<p>Build systems.</p><script>alert(1)</script><b onclick="x">Bold</b>${' word'.repeat(30)}`,
  applyUrl: 'https://www.example.com/careers/engineer',
  companyId: '9988',
  posterEmail: 'hr@example.com',
  city: 'Pune',
  state: 'MH',
  country: 'IN',
  workplaceType: 'Hybrid',
  jobType: 'FULL_TIME',
  publisherUrl: 'https://www.example.com',
  ...overrides,
});

function parse(xml: string) {
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  expect(doc.getElementsByTagName('parsererror').length).toBe(0);
  return doc;
}

describe('LinkedIn feed XML', () => {
  it('escapes non-CDATA text and keeps markup inside CDATA', () => {
    expect(escapeXml(`a&b<c>"`)).toBe('a&amp;b&lt;c&gt;&quot;');
    const xml = buildLinkedInFeedXml([job({ title: 'A & B <C>' })]);
    const doc = parse(xml);
    expect(doc.getElementsByTagName('title')[0].textContent).toBe('A & B <C>');
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
  });

  it('round-trips a description that contains a CDATA terminator', () => {
    const raw = `Before ]]> after ${'x'.repeat(100)}`;
    expect(cdata(raw)).toContain(']]]]><![CDATA[>');
    const doc = parse(buildLinkedInFeedXml([job({ description: raw })]));
    expect(doc.getElementsByTagName('description')[0].textContent).toBe(raw);
  });

  it('keeps only the allowed HTML tags', () => {
    const clean = sanitizeLinkedInHtml('<p>Hi</p><script>bad()</script><img src=x><b onclick="y">Yes</b><ol><li>No</li></ol>');
    expect(clean).toBe('<p>Hi</p><b>Yes</b><li>No</li>');
    expect(clean).not.toContain('script');
    expect(clean).not.toContain('onclick');
  });

  it('keeps partnerJobId stable and reports the job count', () => {
    const first = buildLinkedInFeedXml([job(), job({ partnerJobId: 'job-456', title: 'Second' })]);
    const second = buildLinkedInFeedXml([job({ title: 'Engineer renamed' }), job({ partnerJobId: 'job-456', title: 'Second' })]);
    const firstDoc = parse(first);
    const secondDoc = parse(second);
    expect(firstDoc.getElementsByTagName('partnerJobId')[0].textContent).toBe('job-123');
    expect(secondDoc.getElementsByTagName('partnerJobId')[0].textContent).toBe('job-123');
    expect(firstDoc.getElementsByTagName('job').length).toBe(2);
    expect(firstDoc.getElementsByTagName('expectedJobCount')[0].textContent).toBe('2');
    expect(first.length).toBeGreaterThan(100);
  });
});
