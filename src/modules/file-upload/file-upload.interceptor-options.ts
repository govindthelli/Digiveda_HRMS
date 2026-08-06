import { BadRequestException } from '@nestjs/common';
import type { MulterOptions } from '@nestjs/platform-express/multer/interfaces/multer-options.interface';
import { diskStorage } from 'multer';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ALLOWED_MIME_TYPES } from './interfaces/file-upload.interface';

const TEMP_UPLOAD_DIR = path.join(os.tmpdir(), 'hrms-multer');

const EXECUTABLE_EXTENSIONS = new Set([
  '.apk',
  '.app',
  '.bat',
  '.bin',
  '.cmd',
  '.com',
  '.cpl',
  '.dll',
  '.dmg',
  '.exe',
  '.hta',
  '.jar',
  '.msi',
  '.ps1',
  '.scr',
  '.sh',
]);

const SAFE_MIME_TYPES = Array.from(
  new Set([
    ...ALLOWED_MIME_TYPES.IMAGE,
    ...ALLOWED_MIME_TYPES.PDF,
    ...ALLOWED_MIME_TYPES.DOCUMENT,
    ...ALLOWED_MIME_TYPES.VIDEO,
    ...ALLOWED_MIME_TYPES.AUDIO,
    ...ALLOWED_MIME_TYPES.ARCHIVE,
  ])
);

export const DEFAULT_UPLOAD_MAX_FILE_SIZE = 10 * 1024 * 1024;
export const IMAGE_UPLOAD_MAX_FILE_SIZE = 5 * 1024 * 1024;
export const DOCUMENT_UPLOAD_MAX_FILE_SIZE = 10 * 1024 * 1024;
export const LEARNING_CONTENT_UPLOAD_MAX_FILE_SIZE = 100 * 1024 * 1024;
export const MAX_MULTI_FILE_UPLOAD_COUNT = 10;

type UploadInterceptorOptions = {
  maxFileSize?: number;
  maxFiles?: number;
  allowedMimeTypes?: string[];
};

const ensureTempUploadDir = () => {
  fs.mkdirSync(TEMP_UPLOAD_DIR, { recursive: true });
};

const sanitizeExtension = (filename: string) => {
  const extension = path.extname(filename || '').toLowerCase();
  if (!extension) {
    return '.bin';
  }

  const sanitized = extension.replace(/[^a-z0-9.]/g, '');
  return sanitized || '.bin';
};

const isRejectedMimeType = (mimeType: string) => {
  const normalized = String(mimeType || '')
    .trim()
    .toLowerCase();
  return (
    normalized === '' ||
    normalized === 'application/x-msdownload' ||
    normalized === 'application/x-msdos-program' ||
    normalized === 'application/x-dosexec' ||
    normalized === 'application/x-sh' ||
    normalized === 'text/x-shellscript'
  );
};

export const createUploadInterceptorOptions = (
  options: UploadInterceptorOptions = {}
): MulterOptions => {
  const {
    maxFileSize = DEFAULT_UPLOAD_MAX_FILE_SIZE,
    maxFiles = 1,
    allowedMimeTypes = SAFE_MIME_TYPES,
  } = options;

  return {
    storage: diskStorage({
      destination: (_request, _file, callback) => {
        try {
          ensureTempUploadDir();
          callback(null, TEMP_UPLOAD_DIR);
        } catch (error) {
          callback(error as Error, TEMP_UPLOAD_DIR);
        }
      },
      filename: (_request, file, callback) => {
        const extension = sanitizeExtension(file.originalname);
        callback(null, `${Date.now()}-${crypto.randomUUID()}${extension}`);
      },
    }),
    limits: {
      fileSize: maxFileSize,
      files: maxFiles,
      fields: 20,
      parts: Math.max(25, maxFiles + 20),
    },
    fileFilter: (_request, file, callback) => {
      const extension = path.extname(file.originalname || '').toLowerCase();
      const normalizedMimeType = String(file.mimetype || '')
        .trim()
        .toLowerCase();

      if (EXECUTABLE_EXTENSIONS.has(extension) || isRejectedMimeType(normalizedMimeType)) {
        return callback(
          new BadRequestException('Executable and script uploads are not allowed'),
          false
        );
      }

      if (allowedMimeTypes.length > 0 && !allowedMimeTypes.includes(normalizedMimeType)) {
        return callback(new BadRequestException('Unsupported file type'), false);
      }

      return callback(null, true);
    },
  };
};
