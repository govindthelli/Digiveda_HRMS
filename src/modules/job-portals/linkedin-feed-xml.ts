/**
 * LinkedIn Basic Jobs XML. Field names follow the XML Feeds Development Guide
 * (learn.microsoft.com, view li-lts-2026-04). Optional fields we do not store
 * are omitted rather than invented: industryCodes, experienceLevel, skills,
 * salaries (no currency is stored), alternateLocations, listDate,
 * expirationDate, and jobPostingAvailability.
 * UNVERIFIED: LinkedIn has not accepted a feed from this app. The guide's
 * ordered-list tag is not in the allow-list below.
 */

const ALLOWED_HTML = new Set(['b', 'strong', 'u', 'i', 'em', 'br', 'p', 'ul', 'li']);
const JOB_TYPES = new Set(['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERNSHIP', 'VOLUNTEER']);
const WORKPLACE_TYPES: Record<string, string> = {
  'on-site': 'On-site',
  onsite: 'On-site',
  hybrid: 'Hybrid',
  remote: 'Remote',
};

export type LinkedInFeedJob = {
  partnerJobId: string;
  company: string;
  title: string;
  description: string;
  applyUrl: string;
  companyId: string;
  posterEmail: string;
  city: string;
  state: string;
  country: string;
  workplaceType?: string;
  jobType?: string;
  publisherUrl?: string;
};

export function sanitizeLinkedInHtml(input: string): string {
  const withoutDanger = input
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '');
  return withoutDanger.replace(/<\/?([a-zA-Z0-9]+)(\s[^>]*)?\/?>/g, match => {
    const name = (match.match(/<\/?([a-zA-Z0-9]+)/) || [])[1]?.toLowerCase() || '';
    if (!ALLOWED_HTML.has(name)) return '';
    if (name === 'br') return '<br>';
    return match.startsWith('</') ? `</${name}>` : `<${name}>`;
  });
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** CDATA cannot contain "]]>". Split it so the parsed text is unchanged. */
export function cdata(value: string): string {
  return `<![CDATA[${value.replace(/]]>/g, ']]]]><![CDATA[>')}]]>`;
}

function locationText(job: LinkedInFeedJob): string {
  const country = job.country.trim();
  const city = job.city.trim();
  const state = job.state.trim();
  const isUs = ['us', 'usa', 'united states'].includes(country.toLowerCase());
  if (isUs) return [city, state].filter(Boolean).join(', ');
  return [city, country].filter(Boolean).join(', ');
}

function element(name: string, value: string): string {
  return `<${name}>${cdata(value)}</${name}>`;
}

export function buildLinkedInFeedXml(jobs: LinkedInFeedJob[], builtAt = new Date()): string {
  const publisher = jobs[0]?.company || '';
  const publisherUrl = jobs.find(job => job.publisherUrl)?.publisherUrl || '';
  const body = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<source>',
    `<lastBuildDate>${escapeXml(builtAt.toUTCString())}</lastBuildDate>`,
    publisher ? element('publisher', publisher) : '',
    publisherUrl ? element('publisherUrl', publisherUrl) : '',
    `<expectedJobCount>${escapeXml(String(jobs.length))}</expectedJobCount>`,
    ...jobs.map(job => {
      const workplace = WORKPLACE_TYPES[(job.workplaceType || '').trim().toLowerCase()] || '';
      const jobType = JOB_TYPES.has((job.jobType || '').trim().toUpperCase())
        ? (job.jobType || '').trim().toUpperCase()
        : '';
      return [
        '<job>',
        element('partnerJobId', job.partnerJobId),
        element('company', job.company),
        element('title', job.title),
        element('description', sanitizeLinkedInHtml(job.description)),
        element('applyUrl', job.applyUrl),
        element('companyId', job.companyId),
        element('location', locationText(job)),
        job.city.trim() ? element('city', job.city.trim()) : '',
        job.state.trim() ? element('state', job.state.trim()) : '',
        job.country.trim() ? element('country', job.country.trim()) : '',
        workplace ? element('workplaceTypes', workplace) : '',
        jobType ? element('jobtype', jobType) : '',
        element('posterEmail', job.posterEmail),
        '</job>',
      ].filter(Boolean).join('');
    }),
    '</source>',
  ];
  return body.filter(Boolean).join('');
}
