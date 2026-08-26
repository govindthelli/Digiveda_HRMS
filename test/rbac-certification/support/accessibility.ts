import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

export const expectNoSeriousAccessibilityViolations = async (page: Page) => {
  await page.addStyleTag({
    content: `
      *,
      *::before,
      *::after {
        animation: none !important;
        transition: none !important;
        scroll-behavior: auto !important;
      }
    `,
  });
  await page.evaluate(
    () =>
      new Promise<void>(resolve =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      )
  );
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();

  const seriousViolations = results.violations.filter(violation =>
    ['serious', 'critical'].includes(String(violation.impact || ''))
  );

  expect(
    seriousViolations,
    seriousViolations
      .map(
        violation =>
          `${violation.id}: ${violation.help} -> ${violation.nodes
            .map(node => node.target.join(' '))
            .join(', ')}`
      )
      .join('\n')
  ).toEqual([]);
};
