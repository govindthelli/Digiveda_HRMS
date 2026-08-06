/**
 * Aggregate ("blind-spot") coverage configuration.
 *
 * WHY THIS EXISTS (finding H#75):
 *   The phased coverage configs (jest-phase1-foundation.json,
 *   jest-runtime-hardening.json, jest-phase11-12.json) each measure only the
 *   handful of modules they explicitly enumerate (~26 modules total). Every
 *   other backend module was therefore INVISIBLE to the CI coverage gate.
 *
 * WHAT THIS DOES:
 *   Runs the ENTIRE backend unit test suite (every *.spec.ts under src/) once,
 *   while collecting coverage across ALL modules (src/modules/**) and shared
 *   code (src/common/**, src/config/**, src/app.module.ts). This makes coverage
 *   for the whole codebase measurable instead of blind.
 *
 * THRESHOLDS ARE DELIBERATELY CONSERVATIVE.
 *   Because this is the first time the previously-unmeasured ~78 modules are
 *   gated, the global thresholds below are intentionally LOW so CI does not
 *   hard-fail on day one. The goal here is broad MEASUREMENT, not an aggressive
 *   gate.
 *
 *   >>> RATCHET ME UP OVER TIME. <<<
 *   After the first CI runs publish real numbers, raise these global thresholds
 *   incrementally (e.g. in steps toward the 70-80% that the phased configs
 *   already enforce for their well-tested slices). Treat any drop below the
 *   current floor as a regression to fix, then tighten the floor again.
 *
 * NOTE: The phased configs are intentionally kept as-is. They continue to apply
 *   their stricter, slice-specific thresholds to mature modules; this config
 *   adds a wide, shallow safety net on top so nothing is unmeasured.
 */
module.exports = {
  moduleFileExtensions: ['js', 'json', 'ts'],
  rootDir: '..',
  // Every unit spec lives under src/. Contract/chaos/e2e specs live under
  // test/ (e.g. *.e2e-spec.ts, *.contract.spec.ts) and are excluded by anchoring
  // the regex to the src/ tree.
  testRegex: 'src/.*\\.spec\\.ts$',
  transform: {
    '^.+\\.(t|j)s$': 'ts-jest',
  },
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/src/$1',
    '^@common/(.*)$': '<rootDir>/src/common/$1',
    '^@config/(.*)$': '<rootDir>/src/config/$1',
    '^@modules/(.*)$': '<rootDir>/src/modules/$1',
  },
  collectCoverage: true,
  collectCoverageFrom: [
    // Broad measurement: ALL modules + shared code.
    'src/modules/**/*.ts',
    'src/common/**/*.ts',
    'src/config/**/*.ts',
    'src/app.module.ts',
    // Exclusions: non-executable / wiring-only files that distort the signal.
    '!**/*.module.ts',
    '!**/dto/**',
    '!**/*.spec.ts',
    '!**/index.ts',
    '!**/*.interface.ts',
    '!**/interfaces/**',
    '!**/*.d.ts',
  ],
  coverageDirectory: './coverage/all',
  coverageThreshold: {
    // Conservative global floor. See the RATCHET note in the header comment:
    // raise these numbers over time as real coverage is established.
    global: {
      branches: 20,
      functions: 25,
      lines: 30,
      statements: 30,
    },
  },
  setupFiles: ['<rootDir>/src/jest.env.setup.ts'],
  testEnvironment: 'node',
};
