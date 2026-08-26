import { test } from '@playwright/test';
import { LOCAL_SEED_BY_ROLE, type LocalSeedRoleCode } from './support/local-seed';
import { loginAsLiveUser } from './support/live-coverage';
import { collectVisibleControls } from './support/rbac';

/**
 * Ad-hoc probe: PROBE_ROLE + PROBE_ROUTES (comma separated) dumps every visible
 * control and its accessible label, plus the outerHTML of any control missing one.
 */
test('probe unlabeled controls', async ({ page }) => {
  test.setTimeout(10 * 60 * 1000);
  const role = (process.env.PROBE_ROLE || 'EMPLOYEE') as LocalSeedRoleCode;
  const routes = (process.env.PROBE_ROUTES || '/profile').split(',').map(value => value.trim());
  const account = LOCAL_SEED_BY_ROLE[role];

  await loginAsLiveUser(page, account.email, account.password);

  for (const route of routes) {
    await page.goto(route, { waitUntil: 'domcontentloaded' });
    await page.locator('main').waitFor({ state: 'visible', timeout: 20000 });
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => undefined);

    const controls = await collectVisibleControls(page);
    const unlabeled = controls.filter(control => !control.label);
    console.log(`\n### ${role} ${route}: ${controls.length} controls, ${unlabeled.length} unlabeled`);

    const details = await page.locator('main').evaluate(container => {
      const elements = Array.from(
        container.querySelectorAll<HTMLElement>(
          'button, a[href], input:not([type="hidden"]), select, textarea, [role="button"], [role="tab"], [role="switch"], [role="checkbox"], [role="combobox"]'
        )
      );
      const normalize = (value: string | null | undefined) =>
        (value || '').replace(/\s+/g, ' ').trim();
      return elements
        .filter(element => {
          const style = window.getComputedStyle(element);
          const rect = element.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) return false;
          if (style.display === 'none' || style.visibility === 'hidden') return false;
          const labelledBy = element.getAttribute('aria-labelledby');
          const referenced = labelledBy
            ? labelledBy
                .split(/\s+/)
                .map(id => document.getElementById(id)?.textContent || '')
                .join(' ')
            : '';
          const explicit = element.id
            ? container.querySelector<HTMLLabelElement>(
                'label[for="' + CSS.escape(element.id) + '"]'
              )?.textContent
            : '';
          return !normalize(
            element.getAttribute('aria-label') ||
              referenced ||
              element.getAttribute('title') ||
              explicit ||
              element.closest('label')?.textContent ||
              element.textContent ||
              element.getAttribute('placeholder') ||
              (element as HTMLInputElement).value
          );
        })
        .map(element => ({
          html: element.outerHTML.slice(0, 400),
          ancestorText: normalize(element.parentElement?.textContent).slice(0, 120),
          section: normalize(
            element.closest('section, [data-testid], .rounded-xl, .rounded-lg')?.querySelector('h1, h2, h3, h4')
              ?.textContent
          ).slice(0, 80),
        }));
    });

    for (const item of details) {
      console.log(`  section="${item.section}" parentText="${item.ancestorText}"\n    ${item.html}\n`);
    }
  }
});
