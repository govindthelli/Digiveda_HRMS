import { pickScheme, schemeAllows, type SchemeRecord } from './attendance-scheme.util';

const base = (overrides: Partial<SchemeRecord>): SchemeRecord => ({
  id: 's',
  name: 'Scheme',
  isActive: true,
  webSignIn: true,
  manualMobile: false,
  geofence: true,
  geoMark: false,
  selfie: false,
  gpsTracking: false,
  ...overrides,
});

describe('attendance schemes', () => {
  const employee = { id: 'emp-1', departmentId: 'eng', locationId: 'blr', gradeId: 'g3' };

  it('prefers the employee group over the company-wide scheme', () => {
    const chosen = pickScheme(
      [
        base({ id: 'company', name: 'Everyone', employeeFilter: {} }),
        base({
          id: 'eng',
          name: 'Engineering',
          employeeFilter: { departmentIds: ['eng'] },
          geoMark: true,
        }),
      ],
      employee
    );
    expect(chosen?.id).toBe('eng');
  });

  it('ignores a group the employee is not in', () => {
    const chosen = pickScheme(
      [base({ id: 'qa', name: 'QA', employeeFilter: { departmentIds: ['qa'] }, geofence: false })],
      employee
    );
    expect(chosen).toBeNull();
    expect(schemeAllows(chosen, 'GEOFENCE')).toBe(true);
  });

  it('requires GeoMark before GPS tracking is treated as allowed', () => {
    const scheme = base({ geoMark: false, gpsTracking: true });
    expect(schemeAllows(scheme, 'GPS_TRACKING')).toBe(false);
    expect(schemeAllows({ ...scheme, geoMark: true }, 'GPS_TRACKING')).toBe(true);
  });
});
