import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { execFile } from 'child_process';
import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { promisify } from 'util';
import { assertSafeOutboundUrl } from '../../common/utils/network-security.util';
import { resolveSafeUploadPath } from '../../common/utils/storage-path.util';

const execFileAsync = promisify(execFile);

type ExecFileError = Error & {
  stderr?: string | Buffer;
  stdout?: string | Buffer;
};

type ReceiptOcrInput = {
  imageUrl?: string;
  base64Image?: string;
};

type ReceiptOcrOutput = {
  confidence: number | null;
  provider: string;
  rawText: string;
};

type ReceiptOcrScriptOutput = {
  confidence?: number | null;
  error?: string;
  provider?: string;
  rawText?: string;
};

const DEFAULT_REMOTE_IMAGE_MAX_BYTES = 10 * 1024 * 1024;
const MAX_REMOTE_REDIRECTS = 3;
const ALLOWED_REMOTE_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/bmp',
  'image/tiff',
]);

@Injectable()
export class ReceiptOcrService {
  private readonly logger = new Logger(ReceiptOcrService.name);

  constructor(private readonly configService: ConfigService) {}

  async extractText(input: ReceiptOcrInput): Promise<ReceiptOcrOutput> {
    const pythonBinary = this.resolvePythonBinary();
    const scriptPath = this.resolveScriptPath();
    const preparedFiles: string[] = [];

    try {
      const imagePath = await this.resolveImagePath(input, preparedFiles);
      const args = [
        scriptPath,
        '--image',
        imagePath,
        '--lang',
        String(this.configService.get<string>('PADDLEOCR_RECEIPT_LANG') || 'en').trim() || 'en',
        '--det-model-name',
        String(
          this.configService.get<string>('PADDLEOCR_RECEIPT_DET_MODEL_NAME') ||
            'PP-OCRv5_mobile_det'
        ).trim(),
        '--rec-model-name',
        String(
          this.configService.get<string>('PADDLEOCR_RECEIPT_REC_MODEL_NAME') ||
            'PP-OCRv5_mobile_rec'
        ).trim(),
      ];

      const detectionModelDir = String(
        this.configService.get<string>('PADDLEOCR_RECEIPT_DET_MODEL_DIR') || ''
      ).trim();
      const recognitionModelDir = String(
        this.configService.get<string>('PADDLEOCR_RECEIPT_REC_MODEL_DIR') || ''
      ).trim();
      const modelSource = String(
        this.configService.get<string>('PADDLE_PDX_MODEL_SOURCE') || 'HuggingFace'
      ).trim();

      if (detectionModelDir) {
        args.push('--det-model-dir', detectionModelDir);
      }
      if (recognitionModelDir) {
        args.push('--rec-model-dir', recognitionModelDir);
      }
      if (modelSource) {
        args.push('--model-source', modelSource);
      }

      let stdout = '';
      try {
        const maxBufferBytes =
          Math.max(
            1_048_576,
            Number(this.configService.get<string>('OCR_MAX_BUFFER_BYTES') || 8 * 1024 * 1024)
          ) || 8 * 1024 * 1024;
        const execution = await execFileAsync(pythonBinary, args, {
          timeout: this.resolveTimeoutMs(),
          maxBuffer: maxBufferBytes,
          windowsHide: true,
          env: {
            ...process.env,
            PYTHONIOENCODING: 'utf-8',
          },
        });
        stdout = String(execution.stdout || '');
      } catch (error) {
        throw this.normalizeExecError(error);
      }

      const parsed = this.parseScriptOutput(stdout);
      if (parsed.error) {
        throw new BadRequestException(parsed.error);
      }

      const rawText = String(parsed.rawText || '').trim();
      if (!rawText) {
        throw new BadRequestException('PaddleOCR did not return any text');
      }

      const confidenceValue = parsed.confidence;
      return {
        rawText,
        confidence:
          typeof confidenceValue === 'number' && Number.isFinite(confidenceValue)
            ? confidenceValue
            : null,
        provider: String(parsed.provider || 'PADDLEOCR_V5_MOBILE_LOCAL').trim(),
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Receipt OCR failed: ${message}`);
      throw new BadRequestException(message);
    } finally {
      for (const file of preparedFiles) {
        try {
          if (fs.existsSync(file)) {
            fs.unlinkSync(file);
          }
        } catch {
          // Best-effort cleanup only.
        }
      }
    }
  }

  private resolvePythonBinary(): string {
    const configured = String(this.configService.get<string>('PADDLEOCR_PYTHON_BIN') || '').trim();
    if (configured) {
      const configuredPath = this.resolveConfiguredPath(configured);
      return configuredPath || configured;
    }

    const executableSuffix =
      process.platform === 'win32'
        ? path.join('Scripts', 'python.exe')
        : path.join('bin', 'python');

    const virtualEnv = String(process.env.VIRTUAL_ENV || '').trim();
    const candidates = [
      virtualEnv ? path.join(virtualEnv, executableSuffix) : '',
      path.resolve(process.cwd(), '.venv-paddleocr', executableSuffix),
      path.resolve(process.cwd(), 'apps', 'api', '.venv-paddleocr', executableSuffix),
      path.resolve(process.cwd(), '.venv', executableSuffix),
      path.resolve(process.cwd(), 'apps', 'api', '.venv', executableSuffix),
    ];

    for (const candidate of candidates) {
      if (candidate && fs.existsSync(candidate)) {
        return candidate;
      }
    }

    return process.platform === 'win32' ? 'python' : 'python3';
  }

  private resolveConfiguredPath(value: string): string | null {
    const absoluteCandidate = path.isAbsolute(value) ? value : path.resolve(process.cwd(), value);
    return fs.existsSync(absoluteCandidate) ? absoluteCandidate : null;
  }

  private resolveTimeoutMs(): number {
    const raw = Number(this.configService.get<string>('PADDLEOCR_TIMEOUT_MS') || 300_000);
    return Number.isFinite(raw) && raw > 0 ? raw : 300_000;
  }

  private parseScriptOutput(stdout: string): ReceiptOcrScriptOutput {
    const payload = String(stdout || '').trim();
    if (!payload) {
      throw new BadRequestException('PaddleOCR did not produce any output');
    }

    try {
      return JSON.parse(payload) as ReceiptOcrScriptOutput;
    } catch {
      const lastLine =
        payload
          .split(/\r?\n/)
          .map(line => line.trim())
          .filter(Boolean)
          .at(-1) || '';
      if (lastLine) {
        try {
          return JSON.parse(lastLine) as ReceiptOcrScriptOutput;
        } catch {
          // Fall through to the generic error below.
        }
      }
      throw new BadRequestException(`Unexpected PaddleOCR response: ${payload}`);
    }
  }

  private normalizeExecError(error: unknown): BadRequestException {
    if (error && typeof error === 'object') {
      const execError = error as ExecFileError;
      const stdout = String(execError.stdout || '').trim();
      if (stdout) {
        try {
          const parsed = this.parseScriptOutput(stdout);
          if (parsed.error) {
            return new BadRequestException(parsed.error);
          }
        } catch (parseError) {
          if (parseError instanceof BadRequestException) {
            return parseError;
          }
        }
      }

      const stderr = String(execError.stderr || '').trim();
      if (stderr) {
        return new BadRequestException(stderr);
      }
    }

    return new BadRequestException(error instanceof Error ? error.message : String(error));
  }

  private resolveScriptPath(): string {
    const configured = String(
      this.configService.get<string>('PADDLEOCR_RECEIPT_SCRIPT_PATH') || ''
    ).trim();
    if (configured) {
      const configuredPath = this.resolveConfiguredPath(configured);
      if (configuredPath) {
        return configuredPath;
      }
    }

    const candidates = [
      path.resolve(process.cwd(), 'scripts', 'receipt_ocr_paddle.py'),
      path.resolve(process.cwd(), 'apps', 'api', 'scripts', 'receipt_ocr_paddle.py'),
    ];

    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }

    throw new BadRequestException('PaddleOCR receipt script not found');
  }

  private isRemoteImageFetchEnabled(): boolean {
    return (
      String(this.configService.get<string>('FILE_UPLOAD_ALLOW_REMOTE_IMAGE_URLS') || 'false')
        .trim()
        .toLowerCase() === 'true'
    );
  }

  private getAllowedRemoteHosts(): string[] {
    return String(this.configService.get<string>('FILE_UPLOAD_ALLOWED_REMOTE_HOSTS') || '')
      .split(',')
      .map(value => value.trim())
      .filter(Boolean);
  }

  private getRemoteImageMaxBytes(): number {
    const configured = Number(
      this.configService.get<string>('PADDLEOCR_REMOTE_IMAGE_MAX_BYTES') || ''
    );
    return Number.isFinite(configured) && configured > 0
      ? Math.min(configured, 50 * 1024 * 1024)
      : DEFAULT_REMOTE_IMAGE_MAX_BYTES;
  }

  private async fetchRemoteImage(url: string): Promise<Buffer> {
    let currentUrl = await assertSafeOutboundUrl(url, {
      allowHttp: false,
      allowPrivateHosts: false,
      allowedHosts: this.getAllowedRemoteHosts(),
    });
    const maxBytes = this.getRemoteImageMaxBytes();
    const timeoutMs = this.resolveTimeoutMs();

    for (let redirectCount = 0; redirectCount <= MAX_REMOTE_REDIRECTS; redirectCount += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let response: Response;
      try {
        response = await fetch(currentUrl, {
          redirect: 'manual',
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) {
          throw new BadRequestException('Remote receipt image redirect is missing Location');
        }
        if (redirectCount === MAX_REMOTE_REDIRECTS) {
          throw new BadRequestException('Remote receipt image redirected too many times');
        }
        currentUrl = await assertSafeOutboundUrl(new URL(location, currentUrl).toString(), {
          allowHttp: false,
          allowPrivateHosts: false,
          allowedHosts: this.getAllowedRemoteHosts(),
        });
        continue;
      }

      if (!response.ok) {
        throw new BadRequestException(`Unable to download receipt image (${response.status})`);
      }

      const contentType = String(response.headers.get('content-type') || '')
        .split(';')[0]
        .trim()
        .toLowerCase();
      if (contentType && !ALLOWED_REMOTE_IMAGE_TYPES.has(contentType)) {
        throw new BadRequestException('Remote receipt URL did not return a supported image type');
      }

      const contentLength = Number(response.headers.get('content-length') || 0);
      if (Number.isFinite(contentLength) && contentLength > maxBytes) {
        throw new BadRequestException('Remote receipt image exceeds the configured size limit');
      }

      const body = response.body;
      if (!body) {
        throw new BadRequestException('Remote receipt image response body is empty');
      }

      const reader = body.getReader();
      const chunks: Buffer[] = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          throw new BadRequestException('Remote receipt image exceeds the configured size limit');
        }
        chunks.push(Buffer.from(value));
      }

      return Buffer.concat(chunks);
    }

    throw new BadRequestException('Remote receipt image could not be downloaded safely');
  }

  private async resolveImagePath(input: ReceiptOcrInput, tempFiles: string[]): Promise<string> {
    const imageUrl = String(input.imageUrl || '').trim();
    const base64Image = String(input.base64Image || '').trim();

    if (imageUrl) {
      if (/^https?:\/\//i.test(imageUrl)) {
        if (!this.isRemoteImageFetchEnabled()) {
          throw new BadRequestException(
            'Remote receipt image URLs are disabled. Upload the file first and pass its relative storage path.'
          );
        }

        const buffer = await this.fetchRemoteImage(imageUrl);
        const tempFile = path.join(os.tmpdir(), `hrms-receipt-${Date.now()}-${randomUUID()}.img`);
        fs.writeFileSync(tempFile, buffer);
        tempFiles.push(tempFile);
        return tempFile;
      }

      const uploadRoot = path.resolve(
        String(this.configService.get<string>('UPLOAD_PATH') || './uploads')
      );
      return resolveSafeUploadPath(uploadRoot, imageUrl);
    }

    if (base64Image) {
      const base64Payload = base64Image.includes(',') ? base64Image.split(',')[1] : base64Image;
      if (!base64Payload) {
        throw new BadRequestException('Invalid base64 receipt payload');
      }
      const buffer = Buffer.from(base64Payload, 'base64');
      if (buffer.byteLength > this.getRemoteImageMaxBytes()) {
        throw new BadRequestException('Receipt image exceeds the configured size limit');
      }
      const tempFile = path.join(os.tmpdir(), `hrms-receipt-${Date.now()}-${randomUUID()}.png`);
      fs.writeFileSync(tempFile, buffer);
      tempFiles.push(tempFile);
      return tempFile;
    }

    throw new BadRequestException('Either imageUrl or base64Image is required for receipt OCR');
  }
}
