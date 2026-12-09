/**
 * Explicit local opt-in. The flag is ignored when NODE_ENV is production,
 * so a production process cannot run the unlocked pass or the dev endpoint.
 */
export function isDevRunnerEnabled(): boolean {
  if (process.env.NODE_ENV === 'production') return false;
  return process.env.ENABLE_DEV_RUNNERS === 'true';
}
