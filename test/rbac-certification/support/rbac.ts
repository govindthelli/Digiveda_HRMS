import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';

const currentDir = path.dirname(fileURLToPath(import.meta.url));

// Package root, not the test tree: support/ -> rbac-certification/ -> test/ -> backend/.
export const reportDir = path.resolve(currentDir, '../../../test-results/rbac');

export { protectedRoutes } from './expected-access';

export type VisibleControl = {
  tag: string;
  type: string;
  role: string;
  label: string;
  disabled: boolean;
  testId: string;
};

/** Every interactive control rendered inside <main>, with its accessible label. */
export async function collectVisibleControls(page: Page): Promise<VisibleControl[]> {
  return page.locator('main').evaluate(container => {
    const elements = Array.from(
      container.querySelectorAll<HTMLElement>(
        'button, a[href], input:not([type="hidden"]), select, textarea, [role="button"], [role="tab"], [role="switch"], [role="checkbox"], [role="combobox"]'
      )
    );
    const normalize = (value: string | null | undefined) =>
      (value || '').replace(/\s+/g, ' ').trim();
    const labelFor = (element: HTMLElement) => {
      const labelledBy = element.getAttribute('aria-labelledby');
      const referenced = labelledBy
        ? labelledBy
            .split(/\s+/)
            .map(id => document.getElementById(id)?.textContent || '')
            .join(' ')
        : '';
      const explicit = element.id
        ? container.querySelector<HTMLLabelElement>('label[for="' + CSS.escape(element.id) + '"]')
            ?.textContent
        : '';
      return normalize(
        element.getAttribute('aria-label') ||
          referenced ||
          element.getAttribute('title') ||
          explicit ||
          element.closest('label')?.textContent ||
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
        testId: element.getAttribute('data-testid') || '',
      }));
  });
}
