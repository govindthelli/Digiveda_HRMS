# Live RBAC certification suite

End-to-end role-based coverage. It drives a real browser against a running web app and
verifies the results **in the database**, so it lives here rather than in the frontend
repository: this repo owns the schema, the migrations and the seed the assertions
depend on. The web app is just a URL to it.

## Prerequisites

Both halves running, seeded per [../../docs/LOCAL_SETUP.md](../../docs/LOCAL_SETUP.md):

```bash
# backend/  — NOT --watch, see the warning below
node run-with-env-local.cjs npx nest start
# frontend/ (separate checkout is fine)
corepack pnpm --filter @hrms/web dev
```

The suite uses the 12 accounts created by `prisma/seed.ts` +
`prisma/seed-org-hierarchy.ts`, declared once in [`support/local-seed.ts`](support/local-seed.ts)
— email, password, role, department and reporting manager. Nothing seeds or wipes them,
so the same fixtures serve every spec.

## Running

```bash
cd backend
PLAYWRIGHT_BASE_URL=http://localhost:5173 \
  node run-with-env-local.cjs npx playwright test --config playwright.rbac.config.ts
```

The env wrapper is required — the specs need `DIRECT_URL` for their Prisma assertions.
Shortcuts: `pnpm test:rbac` (all) and `pnpm test:rbac:matrix` (route matrix only).

- `--workers=1` is the default on purpose. Concurrent browsers against one dev API
  cause transient connect failures, and these specs mutate shared seed data.
- **Do not run the API with `--watch` during a sweep.** It restarts on every file
  write, and with `LOG_LEVEL=debug` the app's own logs land in `backend/logs/` inside
  the watched tree — the watcher then bounces the API every few seconds and every
  in-flight request fails. That invalidated two full runs before it was diagnosed.
- `RBAC_ROLES=EMPLOYEE,MANAGER` shards the route matrix by role.

## The expected-access specification

[`support/expected-access.json`](support/expected-access.json) declares which roles may
reach which routes. It is deliberately **this suite's own specification**, not a copy of
the web app's `route-access.ts`: the two ship separately, and a suite that reads the
implementation's rules can only confirm the implementation agrees with itself.

If the web app's gating drifts from this file, the run fails — that divergence is the
finding. Regenerate it only when the policy is meant to change, never to turn a failing
run green.

## The findings convention

Observations accumulate into an `issues: string[]` and each test ends with
`expect(issues, issues.join('\n')).toEqual([])`, so a failure lists concrete defects
rather than dying on the first drifted selector. Two rules follow:

- **Guard every interaction.** If a control may legitimately be absent, push an issue
  and continue — otherwise one missing button hides every finding after it.
- **Empty data is not a defect.** Never assert a business record exists unless the test
  created it. A crash, a 4xx/5xx, a missing heading or an unlabeled control *is*.

## Reading results — most leads are not bugs

Roughly half the raw findings from the first full run dissolved on investigation.
Before believing one:

- **`networkidle` races.** A fetch triggered by a click's state change starts *after*
  networkidle settles, so the panel is still "Loading…" when sampled. Findings shaped
  "X is not listed / not in the queue" are usually this — wait on the panel's own
  loading state instead.
- **Data-dependent controls.** Cards and rows render only when data exists, so a spec
  that creates data exposes controls earlier runs never saw. New findings after a
  data-creating run are often pre-existing defects, not regressions.
- **Correct backend rejections.** Attendance check-in really does require a location
  and GPS; a spec that omits either gets a correct 400.

`collectVisibleControls()` skips anything inside `[aria-hidden="true"]` — a decorative
combobox chevron is not in the accessibility tree, so having no accessible name is
correct for it. Counting those produced false "unlabeled control" findings on every
page with a dropdown.
