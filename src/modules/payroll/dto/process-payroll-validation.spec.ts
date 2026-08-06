import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ProcessPayrollDto } from './index';

const VALID_UUID = '11111111-1111-4111-8111-111111111111';

async function validateProcessPayroll(plain: Record<string, unknown>) {
  const dto = plainToInstance(ProcessPayrollDto, plain);
  return validate(dto);
}

describe('ProcessPayrollDto per-employee amount map validation', () => {
  it('accepts a map of UUID -> non-negative finite number', async () => {
    const errors = await validateProcessPayroll({
      variablePayByEmployeeId: { [VALID_UUID]: 10000 },
    });
    expect(errors).toHaveLength(0);
  });

  it('rejects negative amounts', async () => {
    const errors = await validateProcessPayroll({
      arrearsByEmployeeId: { [VALID_UUID]: -500 },
    });
    expect(errors).not.toHaveLength(0);
    expect(errors[0].property).toBe('arrearsByEmployeeId');
  });

  it('rejects non-finite amounts', async () => {
    const errors = await validateProcessPayroll({
      variablePayByEmployeeId: { [VALID_UUID]: Number.POSITIVE_INFINITY },
    });
    expect(errors).not.toHaveLength(0);
  });

  it('rejects non-UUID keys', async () => {
    const errors = await validateProcessPayroll({
      reimbursementByEmployeeId: { 'not-a-uuid': 100 },
    });
    expect(errors).not.toHaveLength(0);
    expect(errors[0].property).toBe('reimbursementByEmployeeId');
  });

  it('allows the maps to be omitted', async () => {
    const errors = await validateProcessPayroll({});
    expect(errors).toHaveLength(0);
  });
});
