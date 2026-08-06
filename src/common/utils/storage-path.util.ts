import { BadRequestException } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';

export function resolveSafeUploadPath(uploadRoot: string, relativePath: string): string {
  const normalizedPath = normalizeSafeRelativePath(relativePath);
  const root = path.resolve(uploadRoot);
  const resolved = path.resolve(root, normalizedPath);
  assertPathWithinRoot(root, resolved);

  if (!fs.existsSync(resolved)) {
    throw new BadRequestException(`File not found: ${normalizedPath}`);
  }

  return resolved;
}

export function normalizeSafeRelativePath(value: string): string {
  if (!value || typeof value !== 'string' || value.includes('\0')) {
    throw new BadRequestException('Invalid file path');
  }

  const normalized = value.replace(/\\/g, '/').trim();
  if (!normalized) {
    throw new BadRequestException('Invalid file path');
  }

  if (/^https?:\/\//i.test(normalized)) {
    throw new BadRequestException('Remote URLs are not allowed for this operation');
  }

  if (path.isAbsolute(normalized)) {
    throw new BadRequestException('Absolute file paths are not allowed');
  }

  const safePath = path.posix.normalize(normalized).replace(/^\/+/, '');
  if (!safePath || safePath === '.' || safePath.startsWith('../') || safePath.includes('/../')) {
    throw new BadRequestException('Invalid file path');
  }

  return safePath;
}

function assertPathWithinRoot(root: string, candidate: string): void {
  const rootWithSeparator = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
  if (candidate !== root && !candidate.startsWith(rootWithSeparator)) {
    throw new BadRequestException('Invalid file path');
  }
}
