import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { OnboardingTemplatesService } from './onboarding-templates.service';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';

describe('OnboardingTemplatesService (own-or-global scoping)', () => {
  const prisma = {
    $transaction: jest.fn(),
    onboardingTemplate: {
      create: jest.fn(),
      findMany: jest.fn(),
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      delete: jest.fn(),
      count: jest.fn(),
    },
    onboardingTemplateTask: {
      create: jest.fn(),
      findFirst: jest.fn(),
      delete: jest.fn(),
      deleteMany: jest.fn(),
    },
  };

  const companyUser: AuthenticatedUser = {
    id: 'user-a',
    email: 'a@acme.test',
    companyId: 'company-a',
    role: { code: 'HR_ADMIN' },
  };

  const superAdmin: AuthenticatedUser = {
    id: 'root',
    email: 'root@hrms.test',
    isSuperAdmin: true,
    role: { code: 'SUPER_ADMIN' },
  } as AuthenticatedUser;

  let service: OnboardingTemplatesService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new OnboardingTemplatesService(prisma as any);
  });

  describe('findAll', () => {
    it('constrains a company actor to its own templates plus global defaults', async () => {
      prisma.onboardingTemplate.findMany.mockResolvedValue([]);
      prisma.onboardingTemplate.count.mockResolvedValue(0);

      await service.findAll({}, companyUser);

      const where = prisma.onboardingTemplate.findMany.mock.calls[0][0].where;
      expect(where.OR).toEqual([{ companyId: 'company-a' }, { companyId: null }]);
      // count is scoped identically
      expect(prisma.onboardingTemplate.count.mock.calls[0][0].where.OR).toEqual([
        { companyId: 'company-a' },
        { companyId: null },
      ]);
    });

    it('applies no company filter for a super-admin', async () => {
      prisma.onboardingTemplate.findMany.mockResolvedValue([]);
      prisma.onboardingTemplate.count.mockResolvedValue(0);

      await service.findAll({}, superAdmin);

      const where = prisma.onboardingTemplate.findMany.mock.calls[0][0].where;
      expect(where.OR).toBeUndefined();
    });
  });

  describe('findOne', () => {
    it('scopes the lookup to own-or-global and throws NotFound when out of scope', async () => {
      prisma.onboardingTemplate.findFirst.mockResolvedValue(null);

      await expect(service.findOne('tpl-x', companyUser)).rejects.toBeInstanceOf(NotFoundException);

      const where = prisma.onboardingTemplate.findFirst.mock.calls[0][0].where;
      expect(where).toMatchObject({
        id: 'tpl-x',
        OR: [{ companyId: 'company-a' }, { companyId: null }],
      });
    });
  });

  describe('create', () => {
    it('stamps the actor company onto the created template', async () => {
      prisma.onboardingTemplate.create.mockResolvedValue({ id: 'tpl-1', companyId: 'company-a' });

      await service.create({ name: 'Eng Onboarding' } as any, companyUser);

      const data = prisma.onboardingTemplate.create.mock.calls[0][0].data;
      expect(data.companyId).toBe('company-a');
    });

    it('stamps null companyId (global) for a super-admin', async () => {
      prisma.onboardingTemplate.create.mockResolvedValue({ id: 'tpl-g', companyId: null });

      await service.create({ name: 'Global Onboarding' } as any, superAdmin);

      const data = prisma.onboardingTemplate.create.mock.calls[0][0].data;
      expect(data.companyId).toBeNull();
    });
  });

  describe('update', () => {
    it('throws NotFound when a company actor targets another company template', async () => {
      prisma.onboardingTemplate.findUnique.mockResolvedValue({
        id: 'tpl-b',
        companyId: 'company-b',
      });

      await expect(
        service.update('tpl-b', { name: 'Hijack' } as any, companyUser)
      ).rejects.toBeInstanceOf(NotFoundException);

      expect(prisma.onboardingTemplate.update).not.toHaveBeenCalled();
    });

    it('forbids a company actor from mutating a global template', async () => {
      prisma.onboardingTemplate.findUnique.mockResolvedValue({ id: 'tpl-g', companyId: null });

      await expect(
        service.update('tpl-g', { name: 'Edit global' } as any, companyUser)
      ).rejects.toBeInstanceOf(ForbiddenException);

      expect(prisma.onboardingTemplate.update).not.toHaveBeenCalled();
    });

    it('allows a company actor to mutate its own template', async () => {
      prisma.onboardingTemplate.findUnique.mockResolvedValue({
        id: 'tpl-a',
        companyId: 'company-a',
      });
      prisma.onboardingTemplate.update.mockResolvedValue({ id: 'tpl-a' });

      await service.update('tpl-a', { name: 'Refresh' } as any, companyUser);

      expect(prisma.onboardingTemplate.update).toHaveBeenCalled();
    });

    it('allows a super-admin to mutate a global template', async () => {
      prisma.onboardingTemplate.findUnique.mockResolvedValue({ id: 'tpl-g', companyId: null });
      prisma.onboardingTemplate.update.mockResolvedValue({ id: 'tpl-g' });

      await service.update('tpl-g', { name: 'Refresh global' } as any, superAdmin);

      expect(prisma.onboardingTemplate.update).toHaveBeenCalled();
    });
  });

  describe('remove', () => {
    it('throws NotFound when a company actor targets another company template', async () => {
      prisma.onboardingTemplate.findUnique.mockResolvedValue({
        id: 'tpl-b',
        companyId: 'company-b',
      });

      await expect(service.remove('tpl-b', companyUser)).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.onboardingTemplate.delete).not.toHaveBeenCalled();
    });
  });

  describe('findScopedById (onboarding flow)', () => {
    it('scopes the lookup to the supplied company plus global', async () => {
      prisma.onboardingTemplate.findFirst.mockResolvedValue({ id: 'tpl-1' });

      await service.findScopedById('tpl-1', 'company-a');

      const where = prisma.onboardingTemplate.findFirst.mock.calls[0][0].where;
      expect(where).toMatchObject({
        id: 'tpl-1',
        OR: [{ companyId: 'company-a' }, { companyId: null }],
      });
    });

    it('applies no company filter when scope is null (super-admin/global)', async () => {
      prisma.onboardingTemplate.findFirst.mockResolvedValue({ id: 'tpl-1' });

      await service.findScopedById('tpl-1', null);

      const where = prisma.onboardingTemplate.findFirst.mock.calls[0][0].where;
      expect(where.OR).toBeUndefined();
      expect(where.id).toBe('tpl-1');
    });
  });

  describe('getDefault', () => {
    it('prefers a company-owned default over a global one', async () => {
      prisma.onboardingTemplate.findFirst.mockResolvedValue({ id: 'tpl-default' });

      await service.getDefault('company-a');

      const call = prisma.onboardingTemplate.findFirst.mock.calls[0][0];
      expect(call.where.OR).toEqual([{ companyId: 'company-a' }, { companyId: null }]);
      // company-owned rows (non-null companyId) sort before global (null) rows
      expect(call.orderBy[0]).toEqual({ companyId: { sort: 'desc', nulls: 'last' } });
    });
  });
});
