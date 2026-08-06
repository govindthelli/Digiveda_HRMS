import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CertificateDesignDto } from './index';

async function validateDesign(plain: Record<string, unknown>) {
  const dto = plainToInstance(CertificateDesignDto, { templateName: 'Default', ...plain });
  return validate(dto);
}

function backgroundErrors(errors: Awaited<ReturnType<typeof validate>>) {
  return errors.filter(error => error.property === 'backgroundUrl');
}

describe('CertificateDesignDto.backgroundUrl validation (SEC-025)', () => {
  it('allows backgroundUrl to be omitted', async () => {
    expect(backgroundErrors(await validateDesign({}))).toHaveLength(0);
  });

  it('accepts a PNG base64 data URI', async () => {
    const errors = await validateDesign({
      backgroundUrl:
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    });
    expect(backgroundErrors(errors)).toHaveLength(0);
  });

  it('accepts a JPEG base64 data URI', async () => {
    const errors = await validateDesign({
      backgroundUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
    });
    expect(backgroundErrors(errors)).toHaveLength(0);
  });

  it('accepts an https URL', async () => {
    const errors = await validateDesign({ backgroundUrl: 'https://cdn.example.com/bg.png' });
    expect(backgroundErrors(errors)).toHaveLength(0);
  });

  it('accepts a relative sandbox asset path', async () => {
    const errors = await validateDesign({ backgroundUrl: 'certificates/backgrounds/bg.png' });
    expect(backgroundErrors(errors)).toHaveLength(0);
  });

  it('REJECTS an absolute filesystem path (no readFileSync of arbitrary paths)', async () => {
    const errors = await validateDesign({ backgroundUrl: '/etc/passwd' });
    expect(backgroundErrors(errors)).not.toHaveLength(0);
  });

  it('REJECTS a Windows absolute path', async () => {
    const errors = await validateDesign({ backgroundUrl: 'C:\\app\\.env' });
    expect(backgroundErrors(errors)).not.toHaveLength(0);
  });

  it('REJECTS a path-traversal asset path', async () => {
    const errors = await validateDesign({ backgroundUrl: '../../etc/passwd' });
    expect(backgroundErrors(errors)).not.toHaveLength(0);
  });

  it('REJECTS a traversal segment embedded in a relative path', async () => {
    const errors = await validateDesign({ backgroundUrl: 'certificates/../../secret' });
    expect(backgroundErrors(errors)).not.toHaveLength(0);
  });

  it('REJECTS a file:// URL', async () => {
    const errors = await validateDesign({ backgroundUrl: 'file:///app/.env' });
    expect(backgroundErrors(errors)).not.toHaveLength(0);
  });

  it('REJECTS a non-image data URI', async () => {
    const errors = await validateDesign({ backgroundUrl: 'data:text/plain;base64,c2VjcmV0' });
    expect(backgroundErrors(errors)).not.toHaveLength(0);
  });
});
