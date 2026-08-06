import { BadRequestException } from '@nestjs/common';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { normalizeSafeRelativePath, resolveSafeUploadPath } from './storage-path.util';

describe('storage-path util', () => {
  it('normalizes a safe relative path', () => {
    expect(normalizeSafeRelativePath('docs/file.pdf')).toBe('docs/file.pdf');
  });

  it('rejects remote and absolute paths', () => {
    expect(() => normalizeSafeRelativePath('https://example.com/test')).toThrow(
      BadRequestException
    );
    expect(() => normalizeSafeRelativePath('/etc/passwd')).toThrow(BadRequestException);
  });

  it('resolves an existing file under the upload root only', () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hrms-storage-path-'));
    const nestedDir = path.join(tempRoot, 'docs');
    fs.mkdirSync(nestedDir, { recursive: true });
    const target = path.join(nestedDir, 'a.txt');
    fs.writeFileSync(target, 'ok');

    expect(resolveSafeUploadPath(tempRoot, 'docs/a.txt')).toBe(target);
    expect(() => resolveSafeUploadPath(tempRoot, '../outside.txt')).toThrow(BadRequestException);
  });
});
