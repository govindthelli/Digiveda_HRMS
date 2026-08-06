import { BadRequestException } from '@nestjs/common';
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { promisify } from 'util';
import { FaceVerificationService } from './face-verification.service';

jest.mock('child_process', () => {
  const { promisify } = jest.requireActual('util');
  const execFile = jest.fn();
  execFile[promisify.custom] = jest.fn();
  return { execFile };
});

describe('FaceVerificationService', () => {
  let service: FaceVerificationService;
  let configValues: Record<string, string>;
  let tempDir: string;

  const execFileAsyncMock = (execFile as unknown as Record<symbol, jest.Mock>)[
    promisify.custom
  ] as jest.Mock;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hrms-face-spec-'));
    fs.writeFileSync(path.join(tempDir, 'face_verify_opencv.py'), '# mocked');

    configValues = {
      OPENCV_PYTHON_BIN: 'python3',
      OPENCV_FACE_SCRIPT_PATH: path.join(tempDir, 'face_verify_opencv.py'),
      FACE_VERIFICATION_MATCH_THRESHOLD: '0.85',
      FACE_LIVENESS_THRESHOLD: '0.6',
      FACE_VERIFY_TIMEOUT_MS: '2000',
      FACE_VERIFY_MAX_BUFFER: '2097152',
      UPLOAD_PATH: tempDir,
    };

    service = new FaceVerificationService({
      get: jest.fn((key: string) => configValues[key]),
    } as any);

    execFileAsyncMock.mockReset();
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
    jest.clearAllMocks();
  });

  it('verifies base64 images through the OpenCV script and cleans up temp files', async () => {
    execFileAsyncMock.mockResolvedValue({
      stdout: JSON.stringify({
        score: 0.92,
        isMatch: true,
        provider: 'OPENCV',
        liveness: {
          score: 0.88,
          isLive: true,
          threshold: 0.6,
          sharpnessScore: 0.9,
        },
        details: { distance: 0.08 },
      }),
    });

    const base64Image = Buffer.from('face-image').toString('base64');
    const result = await service.verifyWithOpenCv({
      referenceImagePath: `data:image/png;base64,${base64Image}`,
      probeImagePath: `data:image/png;base64,${base64Image}`,
    });

    expect(result).toEqual({
      score: 0.92,
      isMatch: true,
      provider: 'OPENCV',
      liveness: {
        score: 0.88,
        isLive: true,
        threshold: 0.6,
        details: { sharpnessScore: 0.9 },
      },
      details: { distance: 0.08 },
    });
    expect(execFileAsyncMock).toHaveBeenCalledWith(
      'python3',
      expect.any(Array),
      expect.objectContaining({
        timeout: 2000,
        maxBuffer: 2097152,
      })
    );

    const args = execFileAsyncMock.mock.calls[0][1] as string[];
    expect(args[0]).toBe(configValues.OPENCV_FACE_SCRIPT_PATH);
    expect(args[5]).toBe('--threshold');
    expect(args[6]).toBe('0.85');
    expect(args).toContain('--require-liveness');
    expect(args).toContain('--liveness-threshold');
    expect(args).toContain('0.6');
    expect(fs.existsSync(args[2])).toBe(false);
    expect(fs.existsSync(args[4])).toBe(false);
  });

  it('marks a face comparison as non-match when the liveness score fails', async () => {
    execFileAsyncMock.mockResolvedValue({
      stdout: JSON.stringify({
        score: 0.95,
        isMatch: true,
        provider: 'OPENCV',
        liveness: {
          score: 0.2,
          isLive: false,
          threshold: 0.6,
        },
      }),
    });

    const base64Image = Buffer.from('face-image').toString('base64');
    const result = await service.verifyWithOpenCv({
      referenceImagePath: `data:image/png;base64,${base64Image}`,
      probeImagePath: `data:image/png;base64,${base64Image}`,
    });

    expect(result.isMatch).toBe(false);
    expect(result.liveness).toEqual({
      score: 0.2,
      isLive: false,
      threshold: 0.6,
      details: {},
    });
  });

  it('rejects remote image URLs when remote fetching is disabled', async () => {
    const base64Image = Buffer.from('probe-image').toString('base64');

    await expect(
      service.verifyWithOpenCv({
        referenceImagePath: 'https://example.com/reference.png',
        probeImagePath: `data:image/png;base64,${base64Image}`,
      })
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(execFileAsyncMock).not.toHaveBeenCalled();
  });
});
