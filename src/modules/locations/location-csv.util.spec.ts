import { parseLocationCsv } from './location-csv.util';

describe('parseLocationCsv', () => {
  it('accepts a valid row and rejects swapped coordinates', () => {
    const csv = [
      'name,code,latitude,longitude,radius_m,timezone,city,state,geo_fence_enabled',
      'Office A,BLR,12.9716,77.5946,150,Asia/Kolkata,Bengaluru,Karnataka,true',
      'Office B,BAD,77.5946,12.9716,150,Asia/Kolkata,,,true',
    ].join('\n');

    const parsed = parseLocationCsv(csv);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0].code).toBe('BLR');
    expect(parsed.issues[0].message).toMatch(/swapped/i);
  });

  it('allows an explicit geo-fence-off row without inventing coordinates', () => {
    const csv = [
      'name,code,latitude,longitude,radius_m,timezone,city,state,geo_fence_enabled',
      'Remote,REM,,,100,Asia/Kolkata,,,false',
    ].join('\n');
    const parsed = parseLocationCsv(csv);
    expect(parsed.issues).toHaveLength(0);
    expect(parsed.rows[0].geoFenceEnabled).toBe(false);
  });
});
