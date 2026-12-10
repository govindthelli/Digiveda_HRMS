import { existsSync } from 'fs';
import path from 'path';
import PDFDocument from 'pdfkit';

export type JobDescriptionPdfInput = {
  title: string;
  description: string;
  locationLabel?: string | null;
  jobType?: string | null;
  skills?: unknown;
  minExperience?: number | null;
  maxExperience?: number | null;
  numberOfOpenings?: number | null;
  showSalary?: boolean | null;
  salaryMin?: unknown;
  salaryMax?: unknown;
  salaryCurrency?: string | null;
  salaryFrequency?: string | null;
};

export class UnsupportedPdfTextError extends Error {
  constructor() {
    super(
      'This PDF supports Latin and Devanagari text only. Rewrite the other characters, or download is not available for this posting.'
    );
    this.name = 'UnsupportedPdfTextError';
  }
}

const NOTO_SANS = 'NotoSans';
const NOTO_DEVANAGARI = 'NotoSansDevanagari';

function fontFile(name: string): string {
  const nextToSource = path.join(__dirname, 'fonts', name);
  if (existsSync(nextToSource)) return nextToSource;
  return path.join(process.cwd(), 'src', 'modules', 'job-postings', 'fonts', name);
}

function skillsOf(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
}

function money(value: unknown): string | null {
  if (value == null || value === '') return null;
  return String(value);
}

function isDevanagari(code: number): boolean {
  return (code >= 0x0900 && code <= 0x097f) || (code >= 0x1cd0 && code <= 0x1cff) || (code >= 0xa8e0 && code <= 0xa8ff);
}

/** Characters Noto Sans Regular can draw, plus whitespace. */
function isNotoSans(code: number): boolean {
  if (code === 0x09 || code === 0x0a || code === 0x0d) return true;
  if (code >= 0x20 && code <= 0x7e) return true;
  if (code >= 0xa0 && code <= 0x24f) return true;
  if (code >= 0x370 && code <= 0x3ff) return true;
  if (code >= 0x400 && code <= 0x52f) return true;
  if (code >= 0x2000 && code <= 0x206f) return true;
  if (code >= 0x20a0 && code <= 0x20cf) return true;
  if (code === 0x20b9) return true;
  return false;
}

type TextRun = { font: typeof NOTO_SANS | typeof NOTO_DEVANAGARI; text: string };

export function textRuns(value: string): TextRun[] {
  const runs: TextRun[] = [];
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    const font = isDevanagari(code) ? NOTO_DEVANAGARI : isNotoSans(code) ? NOTO_SANS : null;
    if (!font) throw new UnsupportedPdfTextError();
    const last = runs[runs.length - 1];
    if (last && last.font === font) last.text += char;
    else runs.push({ font, text: char });
  }
  return runs;
}

function writeLine(pdf: InstanceType<typeof PDFDocument>, value: string) {
  const runs = textRuns(value);
  if (runs.length === 0) {
    pdf.font(NOTO_SANS).text('');
    return;
  }
  runs.forEach((run, index) => {
    pdf.font(run.font).text(run.text, { continued: index < runs.length - 1 });
  });
}

export function renderJobDescriptionPdf(posting: JobDescriptionPdfInput): Promise<Buffer> {
  const pdf = new PDFDocument({ margin: 48, size: 'A4' });
  pdf.registerFont(NOTO_SANS, fontFile('NotoSans-Regular.ttf'));
  pdf.registerFont(NOTO_DEVANAGARI, fontFile('NotoSansDevanagari-Regular.ttf'));
  const chunks: Buffer[] = [];
  pdf.on('data', chunk => chunks.push(Buffer.from(chunk)));
  const completed = new Promise<Buffer>((resolve, reject) => {
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf.on('error', reject);
  });

  const lines = [
    posting.title || 'Job description',
    posting.locationLabel ? `Location: ${posting.locationLabel}` : '',
    posting.jobType ? `Job type: ${posting.jobType}` : '',
    posting.numberOfOpenings != null ? `Openings: ${posting.numberOfOpenings}` : '',
    posting.minExperience != null || posting.maxExperience != null
      ? `Experience: ${posting.minExperience ?? 0}–${posting.maxExperience ?? ''} years`
      : '',
    skillsOf(posting.skills).length > 0 ? `Skills: ${skillsOf(posting.skills).join(', ')}` : '',
  ];
  if (posting.showSalary === true) {
    const min = money(posting.salaryMin);
    const max = money(posting.salaryMax);
    if (min || max) {
      lines.push(
        `Salary: ${[min, max].filter(Boolean).join(' – ')} ${posting.salaryCurrency || ''} ${posting.salaryFrequency || ''}`.trim()
      );
    }
  }
  lines.push('', posting.description || '');

  pdf.fontSize(12);
  for (const line of lines) {
    if (!line) {
      pdf.moveDown(0.4);
      continue;
    }
    writeLine(pdf, line);
  }
  pdf.end();
  return completed;
}
