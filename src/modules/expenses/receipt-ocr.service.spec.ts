import { BadRequestException } from '@nestjs/common';
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { promisify } from 'util';
import { ReceiptOcrService } from './receipt-ocr.service';

jest.mock('child_process', () => {
  const { promisify } = jest.requireActual('util');
  const execFile = jest.fn();
  execFile[promisify.custom] = jest.fn();
  return { execFile };
});

describe('ReceiptOcrService', () => {
  let service: ReceiptOcrService;
  let configValues: Record<string, string>;
  let tempDir: string;

  const execFileAsyncMock = (execFile as unknown as Record<symbol, jest.Mock>)[
    promisify.custom
  ] as jest.Mock;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hrms-receipt-spec-'));
    fs.writeFileSync(path.join(tempDir, 'receipt_ocr_paddle.py'), '# mocked');

    configValues = {
      PADDLEOCR_PYTHON_BIN: 'python3',
      PADDLEOCR_RECEIPT_SCRIPT_PATH: path.join(tempDir, 'receipt_ocr_paddle.py'),
      PADDLEOCR_TIMEOUT_MS: '2500',
      PADDLEOCR_RECEIPT_LANG: 'en',
      PADDLEOCR_RECEIPT_DET_MODEL_NAME: 'det-model',
      PADDLEOCR_RECEIPT_REC_MODEL_NAME: 'rec-model',
      PADDLE_PDX_MODEL_SOURCE: 'TestRegistry',
      UPLOAD_PATH: tempDir,
    };

    service = new ReceiptOcrService({
      get: jest.fn((key: string) => configValues[key]),
    } as any);

    execFileAsyncMock.mockReset();
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
    jest.clearAllMocks();
  });

  it('extracts text from a base64 receipt image and parses the final JSON line', async () => {
    execFileAsyncMock.mockResolvedValue({
      stdout: `warming up\n${JSON.stringify({
        confidence: 0.88,
        provider: 'PADDLEOCR_TEST',
        rawText: 'Hotel Invoice #42',
      })}`,
    });

    const base64Image = Buffer.from('receipt-image').toString('base64');
    const result = await service.extractText({
      base64Image: `data:image/png;base64,${base64Image}`,
    });

    expect(result).toEqual({
      confidence: 0.88,
      provider: 'PADDLEOCR_TEST',
      rawText: 'Hotel Invoice #42',
    });
    expect(execFileAsyncMock).toHaveBeenCalledWith(
      'python3',
      expect.arrayContaining([
        configValues.PADDLEOCR_RECEIPT_SCRIPT_PATH,
        '--lang',
        'en',
        '--det-model-name',
        'det-model',
        '--rec-model-name',
        'rec-model',
        '--model-source',
        'TestRegistry',
      ]),
      expect.objectContaining({
        timeout: 2500,
        windowsHide: true,
      })
    );

    const args = execFileAsyncMock.mock.calls[0][1] as string[];
    const imagePath = args[2];
    expect(fs.existsSync(imagePath)).toBe(false);
  });

  it('rejects OCR requests that do not provide an image source', async () => {
    await expect(service.extractText({})).rejects.toBeInstanceOf(BadRequestException);
    expect(execFileAsyncMock).not.toHaveBeenCalled();
  });
});
