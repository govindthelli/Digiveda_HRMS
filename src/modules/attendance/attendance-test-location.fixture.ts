/**
 * TEST ONLY. Never import this from production seeds or live CSV imports.
 * Coordinates are a synthetic pin used by unit tests, not a real office.
 */
export const TEST_SAMPLE_LOCATION = {
  name: 'TEST_ONLY_Sample_Office',
  code: 'TEST_ONLY',
  latitude: 12.9,
  longitude: 77.5,
  radiusMeters: 100,
  timezone: 'Asia/Kolkata',
} as const;
