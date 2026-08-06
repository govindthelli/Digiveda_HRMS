import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { LoginDto } from './login.dto';

const BASE = { email: 'user@example.com', password: 'Secret@123' };

async function validateLogin(plain: Record<string, unknown>) {
  const dto = plainToInstance(LoginDto, plain);
  return validate(dto);
}

function mfaErrors(errors: Awaited<ReturnType<typeof validate>>) {
  return errors.filter(error => error.property === 'mfaCode');
}

describe('LoginDto mfaCode validation (BUG-001)', () => {
  it('accepts a 6-digit authenticator (TOTP) code', async () => {
    const errors = await validateLogin({ ...BASE, mfaCode: '123456' });
    expect(mfaErrors(errors)).toHaveLength(0);
  });

  it('accepts an 8-character email one-time code', async () => {
    const errors = await validateLogin({ ...BASE, mfaCode: 'A7C9K2M4' });
    expect(mfaErrors(errors)).toHaveLength(0);
  });

  it('accepts an XXXX-XXXX recovery code (with dash)', async () => {
    const errors = await validateLogin({ ...BASE, mfaCode: 'A1B2-C3D4' });
    expect(mfaErrors(errors)).toHaveLength(0);
  });

  it('accepts an 8-character recovery code without dash', async () => {
    const errors = await validateLogin({ ...BASE, mfaCode: 'A1B2C3D4' });
    expect(mfaErrors(errors)).toHaveLength(0);
  });

  it('allows mfaCode to be omitted', async () => {
    const errors = await validateLogin({ ...BASE });
    expect(mfaErrors(errors)).toHaveLength(0);
  });

  it('rejects a 5-digit code', async () => {
    const errors = await validateLogin({ ...BASE, mfaCode: '12345' });
    expect(mfaErrors(errors)).not.toHaveLength(0);
  });

  it('rejects a 7-character alphanumeric code', async () => {
    const errors = await validateLogin({ ...BASE, mfaCode: 'ABC1234' });
    expect(mfaErrors(errors)).not.toHaveLength(0);
  });

  it('rejects a code containing illegal characters', async () => {
    const errors = await validateLogin({ ...BASE, mfaCode: '12 345' });
    expect(mfaErrors(errors)).not.toHaveLength(0);
  });
});
