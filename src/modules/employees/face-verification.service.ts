import {
  Injectable,
  Logger,
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFile } from 'child_process';
import { randomUUID } from 'crypto';
import { promisify } from 'util';
import { assertSafeOutboundUrl } from '../../common/utils/network-security.util';
import { resolveSafeUploadPath } from '../../common/utils/storage-path.util';

const execFileAsync = promisify(execFile);

type FaceVerificationInput = {
  referenceImagePath: string;
  probeImagePath: string;
  threshold?: number;
  requireLiveness?: boolean;
  livenessThreshold?: number;
};

type FaceLivenessResult = {
  score: number;
  isLive: boolean;
  threshold: number;
  details?: Record<string, unknown>;
};

type FaceVerificationResult = {
  score: number;
  isMatch: boolean;
  provider: string;
  liveness: FaceLivenessResult;
  details?: Record<string, unknown>;
};

@Injectable()
export class FaceVerificationService {
  private readonly logger = new Logger(FaceVerificationService.name);

  constructor(private readonly configService: ConfigService) {}

  async verifyWithOpenCv(input: FaceVerificationInput): Promise<FaceVerificationResult> {
    const pythonBinary = String(
      this.configService.get<string>('OPENCV_PYTHON_BIN') || 'python'
    ).trim();
    const scriptPath = this.resolveScriptPath();
    const threshold =
      input.threshold ??
      Number(this.configService.get<string>('FACE_VERIFICATION_MATCH_THRESHOLD') || '0.75');
    const requireLiveness = input.requireLiveness ?? this.isLivenessRequired();
    const livenessThreshold =
      input.livenessThreshold ??
      Number(this.configService.get<string>('FACE_LIVENESS_THRESHOLD') || '0.55');

    const preparedFiles: string[] = [];
    try {
      const referencePath = await this.resolveImagePath(input.referenceImagePath, preparedFiles);
      const probePath = await this.resolveImagePath(input.probeImagePath, preparedFiles);
      const timeoutMs =
        Math.max(
          1_000,
          Number(this.configService.get<string>('FACE_VERIFY_TIMEOUT_MS') || 20_000)
        ) || 20_000;
      const maxBufferBytes =
        Math.max(
          1_048_576,
          Number(this.configService.get<string>('FACE_VERIFY_MAX_BUFFER') || 1_048_576)
        ) || 1_048_576;

      const { stdout } = await execFileAsync(
        pythonBinary,
        [
          scriptPath,
          '--reference',
          referencePath,
          '--probe',
          probePath,
          '--threshold',
          String(threshold),
          ...(requireLiveness ? ['--require-liveness'] : []),
          '--liveness-threshold',
          String(livenessThreshold),
        ],
        { timeout: timeoutMs, maxBuffer: maxBufferBytes }
      );

      const parsed = JSON.parse(String(stdout || '{}')) as {
        score?: number;
        isMatch?: boolean;
        provider?: string;
        liveness?: Record<string, unknown>;
        details?: Record<string, unknown>;
        error?: string;
      };

      if (parsed.error) {
        throw new BadRequestException(`OpenCV verification failed: ${parsed.error}`);
      }

      const score = Number(parsed.score ?? 0);
      if (!Number.isFinite(score)) {
        throw new BadRequestException('OpenCV verification returned invalid score');
      }
      const liveness = this.normalizeLivenessResult(parsed.liveness, livenessThreshold);
      if (requireLiveness && !liveness.isLive) {
        this.logger.warn(`OpenCV liveness check rejected probe image with score ${liveness.score}`);
      }

      return {
        score,
        isMatch: Boolean(parsed.isMatch) && (!requireLiveness || liveness.isLive),
        provider: parsed.provider || 'OPENCV',
        liveness,
        details: parsed.details ?? {},
      };
    } catch (error) {
      // Preserve explicit validation errors raised inside the try block as-is.
      if (error instanceof BadRequestException) {
        throw error;
      }

      const friendly = this.describeRuntimeFailure(error, pythonBinary);
      const rawMessage = error instanceof Error ? error.message : String(error);
      this.logger.error(`OpenCV face verification failed: ${rawMessage}`);
      throw new ServiceUnavailableException(friendly);
    } finally {
      for (const file of preparedFiles) {
        try {
          if (fs.existsSync(file)) fs.unlinkSync(file);
        } catch {
          // Best-effort cleanup.
        }
      }
    }
  }

  private resolveScriptPath(): string {
    const configured = String(
      this.configService.get<string>('OPENCV_FACE_SCRIPT_PATH') || ''
    ).trim();
    if (configured && fs.existsSync(configured)) {
      return configured;
    }

    const candidates = [
      path.resolve(process.cwd(), 'scripts', 'face_verify_opencv.py'),
      path.resolve(process.cwd(), 'apps', 'api', 'scripts', 'face_verify_opencv.py'),
    ];

    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }

    throw new ServiceUnavailableException(
      'Face verification is not configured: the OpenCV script (face_verify_opencv.py) was not found. ' +
        'Set OPENCV_FACE_SCRIPT_PATH or place the script under apps/api/scripts/.'
    );
  }

  /**
   * Maps low-level runtime failures (missing Python, missing opencv-python, timeouts)
   * to clear, actionable "not configured" messages so operators know how to enable it.
   */
  private describeRuntimeFailure(error: unknown, pythonBinary: string): string {
    const err = error as { code?: string; stderr?: string; killed?: boolean; message?: string };
    const stderr = String(err?.stderr || '');
    const message = String(err?.message || '');
    const setupHint =
      'Install Python 3 with OpenCV (`pip install -r apps/api/requirements-face.txt`) ' +
      'and set OPENCV_PYTHON_BIN to the Python executable.';

    if (err?.code === 'ENOENT') {
      return `Face verification is not configured: the Python runtime "${pythonBinary}" was not found. ${setupHint}`;
    }

    if (
      /no module named ['"]?(cv2|numpy)['"]?/i.test(stderr) ||
      /modulenotfounderror/i.test(stderr)
    ) {
      return `Face verification is not configured: required Python packages are missing. ${setupHint}`;
    }

    if (err?.killed || /timed? ?out/i.test(message)) {
      return 'Face verification timed out. Try a smaller image or increase FACE_VERIFY_TIMEOUT_MS.';
    }

    return `Face verification is currently unavailable: ${message || 'unknown OpenCV error'}. ${setupHint}`;
  }

  private isRemoteImageFetchEnabled(): boolean {
    return (
      String(this.configService.get<string>('FILE_UPLOAD_ALLOW_REMOTE_IMAGE_URLS') || 'false')
        .trim()
        .toLowerCase() === 'true'
    );
  }

  private isLivenessRequired(): boolean {
    return (
      String(this.configService.get<string>('FACE_LIVENESS_REQUIRED') || 'true')
        .trim()
        .toLowerCase() !== 'false'
    );
  }

  private normalizeLivenessResult(
    value: Record<string, unknown> | undefined,
    fallbackThreshold: number
  ): FaceLivenessResult {
    if (!value || typeof value !== 'object') {
      throw new BadRequestException('OpenCV verification did not return liveness evidence');
    }

    const score = Number(value.score);
    const threshold = Number(value.threshold ?? fallbackThreshold);
    if (!Number.isFinite(score)) {
      throw new BadRequestException('OpenCV verification returned invalid liveness score');
    }

    const { score: _score, isLive: _isLive, threshold: _threshold, ...details } = value;
    return {
      score,
      isLive: Boolean(value.isLive),
      threshold: Number.isFinite(threshold) ? threshold : fallbackThreshold,
      details,
    };
  }

  private getAllowedRemoteHosts(): string[] {
    return String(this.configService.get<string>('FILE_UPLOAD_ALLOWED_REMOTE_HOSTS') || '')
      .split(',')
      .map(value => value.trim())
      .filter(Boolean);
  }

  private async resolveImagePath(source: string, tempFiles: string[]): Promise<string> {
    const value = String(source || '').trim();
    if (!value) {
      throw new BadRequestException('Image path is required for OpenCV verification');
    }

    if (value.startsWith('http://') || value.startsWith('https://')) {
      if (!this.isRemoteImageFetchEnabled()) {
        throw new BadRequestException(
          'Remote face image URLs are disabled. Upload the file first and pass its relative storage path.'
        );
      }

      const safeUrl = await assertSafeOutboundUrl(value, {
        allowHttp: false,
        allowPrivateHosts: false,
        allowedHosts: this.getAllowedRemoteHosts(),
      });
      const response = await fetch(safeUrl);
      if (!response.ok) {
        throw new BadRequestException(`Unable to download image from URL (${response.status})`);
      }
      const arrayBuffer = await response.arrayBuffer();
      const tempFile = path.join(os.tmpdir(), `hrms-face-${Date.now()}-${randomUUID()}.img`);
      fs.writeFileSync(tempFile, Buffer.from(arrayBuffer));
      tempFiles.push(tempFile);
      return tempFile;
    }

    if (value.startsWith('data:image/')) {
      const base64 = value.split(',')[1];
      if (!base64) {
        throw new BadRequestException('Invalid base64 image payload');
      }
      const tempFile = path.join(os.tmpdir(), `hrms-face-${Date.now()}-${randomUUID()}.png`);
      fs.writeFileSync(tempFile, Buffer.from(base64, 'base64'));
      tempFiles.push(tempFile);
      return tempFile;
    }

    const uploadRoot = path.resolve(
      String(this.configService.get<string>('UPLOAD_PATH') || './uploads')
    );

    return resolveSafeUploadPath(uploadRoot, value);
  }
}
