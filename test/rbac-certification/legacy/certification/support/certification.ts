import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page, type TestInfo } from '@playwright/test';
import { canAccessPath } from '../../../support/expected-access';
import { clearLiveUserSession, loginAsLiveUser } from '../../../support/live-coverage';
import {
  LOCAL_SEED_BY_ROLE,
  LOCAL_SEED_DEFAULT_PASSWORD,
  LOCAL_SEED_ROLE_CODES,
} from '../../../support/local-seed';

export type CertificationRoleCode = (typeof LOCAL_SEED_ROLE_CODES)[number];

export type VisibleControl = {
  tag: string;
  type: string;
  role: string;
  label: string;
  disabled: boolean;
};

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const evidenceDir = path.resolve(currentDir, '../../../test-results/certification-evidence');

const publicPrefixes = ['/careers', '/login', '/forgot-password', '/reset-password', '/auth/'];
const manualRoutes = ['/recruitment/background-verification'];

/**
 * Certification runs against the accounts the dev seeds already created (see
 * backend/docs/LOCAL_SETUP.md), so there is no per-spec seed/cleanup cycle and
 * the reporting tree under test is the real 4-level one.
 */
export const certificationRoles = LOCAL_SEED_ROLE_CODES as readonly CertificationRoleCode[];
export const certificationUsers = LOCAL_SEED_BY_ROLE;
export const LIVE_COVERAGE_PASSWORD = LOCAL_SEED_DEFAULT_PASSWORD;

export function getProtectedRoutes(): string[] {
  const appPath = path.resolve(currentDir, '../../../src/App.tsx');
  const source = fs.readFileSync(appPath, 'utf8');
  const discovered = [...source.matchAll(/path="([^"]+)"/g)].map(match => match[1]);
  const routes = new Set([...discovered, ...manualRoutes]);

  return [...routes]
    .filter(route => route.startsWith('/'))
    .filter(route => route !== '/' && route !== '*')
    .filter(route => !route.includes(':'))
    .filter(route => !publicPrefixes.some(prefix => route.startsWith(prefix)))
    .sort((left, right) => left.localeCompare(right));
}

export function roleCanAccessPath(roleCode: CertificationRoleCode, route: string): boolean {
  return canAccessPath({ role: { code: roleCode } }, route);
}

export async function loginAsRole(page: Page, roleCode: CertificationRoleCode) {
  const account = certificationUsers[roleCode];
  await loginAsLiveUser(page, account.email, account.password);
}

export async function logout(page: Page) {
  await clearLiveUserSession(page);
}

export async function captureEvidence(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, {
    body: await page.screenshot({ fullPage: true }),
    contentType: 'image/png',
  });
}

export function writeEvidence(name: string, payload: unknown) {
  fs.mkdirSync(evidenceDir, { recursive: true });
  fs.writeFileSync(path.join(evidenceDir, name), JSON.stringify(payload, null, 2));
}

export function writeMarkdownEvidence(name: string, contents: string) {
  fs.mkdirSync(evidenceDir, { recursive: true });
  fs.writeFileSync(path.join(evidenceDir, name), contents);
}

export async function collectVisibleControls(page: Page): Promise<VisibleControl[]> {
  return page.locator('main').evaluate(container => {
    const elements = Array.from(
      container.querySelectorAll<HTMLElement>(
        'button, a[href], input:not([type="hidden"]), select, textarea, [role="button"], [role="tab"]'
      )
    );
    const normalize = (value: string | null | undefined) =>
      (value || '').replace(/\s+/g, ' ').trim();
    const labelFor = (element: HTMLElement) => {
      const id = element.id;
      const explicit = id
        ? container.querySelector<HTMLLabelElement>(`label[for="${CSS.escape(id)}"]`)?.textContent
        : '';
      const wrapping = element.closest('label')?.textContent;
      return normalize(
        element.getAttribute('aria-label') ||
          element.getAttribute('title') ||
          explicit ||
          wrapping ||
          element.textContent ||
          element.getAttribute('placeholder') ||
          (element as HTMLInputElement).value
      );
    };
    const visible = (element: HTMLElement) => {
      const style = window.getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return (
        rect.width > 0 &&
        rect.height > 0 &&
        style.display !== 'none' &&
        style.visibility !== 'hidden'
      );
    };

    const inAccessibilityTree = (element: HTMLElement) =>
      // Decorative affordances (e.g. a combobox chevron rendered next to the real
      // control) are aria-hidden and unfocusable, so they are not in the
      // accessibility tree and having no accessible name is correct for them.
      !element.closest('[aria-hidden="true"]');

    return elements
      .filter(visible)
      .filter(inAccessibilityTree)
      .map(element => ({
        tag: element.tagName.toLowerCase(),
        type: element.getAttribute('type') || '',
        role: element.getAttribute('role') || '',
        label: labelFor(element),
        disabled:
          element.hasAttribute('disabled') || element.getAttribute('aria-disabled') === 'true',
      }));
  });
}

export async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1
  );
  expect(overflow).toBe(false);
}
