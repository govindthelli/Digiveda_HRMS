import { StreamableFile } from '@nestjs/common';
import { DocumentsController } from './documents.controller';

describe('DocumentsController', () => {
  let controller: DocumentsController;

  const service = {
    getSharedDownloadByToken: jest.fn(),
    streamSharedDownloadByToken: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    controller = new DocumentsController(service as any);
  });

  it('passes request metadata to shared download previews', async () => {
    service.getSharedDownloadByToken.mockResolvedValue({ document: { id: 'd1' } });
    const request = {
      ip: '::ffff:203.0.113.10',
      headers: { 'user-agent': 'jest' },
      originalUrl: '/api/v1/documents/shared/tok/download',
      url: '/api/v1/documents/shared/tok/download',
      method: 'GET',
    } as any;

    await controller.getSharedDownload('tok', request);

    expect(service.getSharedDownloadByToken).toHaveBeenCalledWith(
      'tok',
      expect.objectContaining({
        ipAddress: '203.0.113.10',
        requestMethod: 'GET',
        requestPath: '/api/v1/documents/shared/tok/download',
      })
    );
  });

  it('sanitizes streamed download filenames before setting response headers', async () => {
    service.streamSharedDownloadByToken.mockResolvedValue({
      buffer: Buffer.from('binary'),
      filename: '../../../payroll "export".pdf',
      mimeType: 'application/pdf',
    });

    const request = {
      ip: '203.0.113.10',
      headers: { 'user-agent': 'jest' },
      originalUrl: '/api/v1/documents/shared/tok/file',
      url: '/api/v1/documents/shared/tok/file',
      method: 'GET',
    } as any;
    const response = {
      set: jest.fn(),
    } as any;

    const file = await controller.streamSharedDownload('tok', request, response);

    expect(service.streamSharedDownloadByToken).toHaveBeenCalledWith(
      'tok',
      expect.objectContaining({
        ipAddress: '203.0.113.10',
        requestMethod: 'GET',
      })
    );
    expect(response.set).toHaveBeenCalledWith(
      expect.objectContaining({
        'Content-Disposition': 'attachment; filename="payroll__export_.pdf"',
      })
    );
    expect(file).toBeInstanceOf(StreamableFile);
  });
});
