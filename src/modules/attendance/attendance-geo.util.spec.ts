import {
  assessLocationCoordinates,
  calculateDistanceMeters,
  isAccuracyTooPoor,
  pointInPolygon,
} from './attendance-geo.util';

describe('attendance-geo.util', () => {
  it('treats a point at the center as inside the radius', () => {
    expect(calculateDistanceMeters(12.9716, 77.5946, 12.9716, 77.5946)).toBe(0);
  });

  it('measures roughly 111km per degree of latitude', () => {
    const meters = calculateDistanceMeters(12.0, 77.0, 13.0, 77.0);
    expect(meters).toBeGreaterThan(110_000);
    expect(meters).toBeLessThan(112_000);
  });

  it('detects swapped India office coordinates even when both values are in range', () => {
    const result = assessLocationCoordinates({
      latitude: 77.5946,
      longitude: 12.9716,
      radiusMeters: 100,
    });
    expect(result.ok).toBe(false);
    expect(result.issues).toContain('swapped');
  });

  it('detects swapped coordinates when latitude is out of range', () => {
    const result = assessLocationCoordinates({
      latitude: 120,
      longitude: 12.9716,
      radiusMeters: 100,
    });
    expect(result.ok).toBe(false);
    expect(result.issues).toContain('swapped');
  });

  it('flags 0,0 and tiny radius', () => {
    const result = assessLocationCoordinates({
      latitude: 0,
      longitude: 0,
      radiusMeters: 5,
    });
    expect(result.issues).toEqual(expect.arrayContaining(['zero_island', 'radius_too_small']));
  });

  it('accepts a valid office pin', () => {
    const result = assessLocationCoordinates({
      latitude: 12.9716,
      longitude: 77.5946,
      radiusMeters: 150,
    });
    expect(result.ok).toBe(true);
  });

  it('polygon includes interior and excludes exterior; boundary is inside', () => {
    const square = [
      { latitude: 0, longitude: 0 },
      { latitude: 0, longitude: 1 },
      { latitude: 1, longitude: 1 },
      { latitude: 1, longitude: 0 },
    ];
    expect(pointInPolygon(0.5, 0.5, square)).toBe(true);
    expect(pointInPolygon(2, 2, square)).toBe(false);
    expect(pointInPolygon(0, 0.5, square)).toBe(true);
  });

  it('rejects GPS readings worse than the allowed accuracy', () => {
    expect(isAccuracyTooPoor(200, 150)).toBe(true);
    expect(isAccuracyTooPoor(40, 150)).toBe(false);
    expect(isAccuracyTooPoor(undefined, 150)).toBe(false);
  });
});
