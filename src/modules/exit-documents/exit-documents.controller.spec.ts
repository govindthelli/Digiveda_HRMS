import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ExitDocumentsController } from './exit-documents.controller';
import { ExitDocumentsService } from './exit-documents.service';

describe('ExitDocumentsController', () => {
  let controller: ExitDocumentsController;
  let service: jest.Mocked<ExitDocumentsService>;

  // Tenant-bound HR actor for company-1.
  const hrUser: any = {
    id: 'user-1',
    sessionId: 'session-1',
    role: { code: 'HR_ADMIN' },
    companyId: 'company-1',
    activeCompanyId: 'company-1',
    employee: { id: 'emp-1', companyId: 'company-1' },
  };

  // Tenant-bound HR actor whose company context is momentarily unresolved. Must
  // fail CLOSED — relation-scoped ExitDocument is not covered by the Prisma
  // tenant middleware, so a null scope would otherwise read across all tenants.
  const hrUserNoCompany: any = {
    id: 'user-2',
    role: { code: 'HR_ADMIN' },
  };

  // Super-admin with no bound company → may operate across tenants (scope null).
  const superAdmin: any = {
    id: 'super-1',
    sessionId: 'session-super',
    isSuperAdmin: true,
    role: { code: 'SUPER_ADMIN' },
  };

  beforeEach(() => {
    service = {
      create: jest.fn(),
      findAll: jest.fn(),
      getPendingDocuments: jest.fn(),
      findByResignation: jest.fn(),
      initializeDocumentsForResignation: jest.fn(),
      findOneForResponse: jest.fn(),
      getDownloadDetails: jest.fn(),
      update: jest.fn(),
      markAsGenerated: jest.fn(),
      generateDocument: jest.fn(),
      markAsDelivered: jest.fn(),
    } as any;

    controller = new ExitDocumentsController(service);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('tenant scope resolution (boundary)', () => {
    it('forwards the resolved company scope and actor context on findOne', async () => {
      service.findOneForResponse.mockResolvedValue({ id: 'doc-1' } as any);

      await controller.findOne('doc-1', hrUser);

      expect(service.findOneForResponse).toHaveBeenCalledWith(
        'doc-1',
        'company-1',
        expect.objectContaining({
          userId: 'user-1',
          companyId: 'company-1',
          sessionId: 'session-1',
        })
      );
    });

    it('passes a null scope for a super-admin (cross-tenant operation)', async () => {
      service.findOneForResponse.mockResolvedValue({ id: 'doc-1' } as any);

      await controller.findOne('doc-1', superAdmin);

      expect(service.findOneForResponse).toHaveBeenCalledWith(
        'doc-1',
        null,
        expect.any(Object)
      );
    });

    it('fails CLOSED (403) for a tenant actor with no resolvable company on every route', async () => {
      // resolveScopeOrFail throws synchronously at the top of each (non-async)
      // route handler, so wrap each call to normalise a sync throw into a
      // rejection that toBeInstanceOf can assert against uniformly.
      const expectForbidden = (fn: () => unknown) =>
        expect(Promise.resolve().then(fn)).rejects.toBeInstanceOf(ForbiddenException);

      await expectForbidden(() => controller.create({ resignationId: 'res-1' } as any, hrUserNoCompany));
      await expectForbidden(() => controller.findAll(hrUserNoCompany));
      await expectForbidden(() => controller.getPendingDocuments(hrUserNoCompany));
      await expectForbidden(() => controller.findByResignation('res-1', hrUserNoCompany));
      await expectForbidden(() => controller.initializeDocuments('res-1', hrUserNoCompany));
      await expectForbidden(() => controller.findOne('doc-1', hrUserNoCompany));
      await expectForbidden(() => controller.download('doc-1', hrUserNoCompany));
      await expectForbidden(() => controller.update('doc-1', {} as any, hrUserNoCompany));
      await expectForbidden(() => controller.markAsGenerated('doc-1', {} as any, hrUserNoCompany));
      await expectForbidden(() => controller.generate('doc-1', hrUserNoCompany));
      await expectForbidden(() => controller.markAsDelivered('doc-1', {} as any, hrUserNoCompany));

      // No service call may have leaked through with a widened (null) scope.
      expect(service.create).not.toHaveBeenCalled();
      expect(service.findAll).not.toHaveBeenCalled();
      expect(service.findOneForResponse).not.toHaveBeenCalled();
      expect(service.findByResignation).not.toHaveBeenCalled();
      expect(service.getDownloadDetails).not.toHaveBeenCalled();
    });

    it('forwards the company scope on findByResignation', async () => {
      service.findByResignation.mockResolvedValue([] as any);

      await controller.findByResignation('res-1', hrUser);

      expect(service.findByResignation).toHaveBeenCalledWith(
        'res-1',
        'company-1',
        expect.objectContaining({ companyId: 'company-1' })
      );
    });

    it('forwards the company scope on findAll', async () => {
      service.findAll.mockResolvedValue({ data: [], total: 0 } as any);

      await controller.findAll(hrUser, undefined, undefined, undefined, undefined, 'res-1');

      expect(service.findAll).toHaveBeenCalledWith(
        expect.objectContaining({ companyId: 'company-1', resignationId: 'res-1' })
      );
    });
  });

  describe('cross-tenant denial propagation', () => {
    it('propagates the service NotFound when a doc belongs to another tenant (findOne)', async () => {
      // Relation-only scoping: the service throws NotFound for a cross-tenant id.
      service.findOneForResponse.mockRejectedValue(
        new NotFoundException('Exit document with ID doc-x not found')
      );

      await expect(controller.findOne('doc-x', hrUser)).rejects.toBeInstanceOf(NotFoundException);
      expect(service.findOneForResponse).toHaveBeenCalledWith('doc-x', 'company-1', expect.any(Object));
    });

    it('propagates the service NotFound for a cross-tenant resignation (findByResignation)', async () => {
      service.findByResignation.mockRejectedValue(
        new NotFoundException('Resignation with ID res-x not found')
      );

      await expect(controller.findByResignation('res-x', hrUser)).rejects.toBeInstanceOf(
        NotFoundException
      );
    });

    it('propagates the service NotFound for a cross-tenant download', async () => {
      service.getDownloadDetails.mockRejectedValue(
        new NotFoundException('Exit document with ID doc-x not found')
      );

      await expect(controller.download('doc-x', hrUser)).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('generated artifacts are served only via authenticated signed URLs', () => {
    it('returns a signed download URL (not a raw storage locator) bound to the actor', async () => {
      service.getDownloadDetails.mockResolvedValue({
        id: 'doc-1',
        documentType: 'RELIEVING_LETTER',
        fileName: 'emp-1-relieving_letter.pdf',
        fileUrl: 'https://signed.example/exit/doc-1?sig=abc',
        downloadUrl: 'https://signed.example/exit/doc-1?sig=abc',
        mimeType: 'application/pdf',
      } as any);

      const result = await controller.download('doc-1', hrUser);

      // The actor context (user/session) is forwarded so the URL can be minted
      // session-bound rather than as a permanent public link.
      expect(service.getDownloadDetails).toHaveBeenCalledWith(
        'doc-1',
        'company-1',
        expect.objectContaining({ userId: 'user-1', sessionId: 'session-1' })
      );
      expect(result.downloadUrl).toContain('sig=');
    });
  });
});
