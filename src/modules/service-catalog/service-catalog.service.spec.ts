import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ServiceItemStatus, ServiceRequestStatus } from '@prisma/client';
import { ServiceCatalogService } from './service-catalog.service';

describe('ServiceCatalogService', () => {
  let service: ServiceCatalogService;
  let prisma: any;

  const employeeActor = {
    employeeId: 'emp-1',
    companyId: 'company-1',
    roleCode: 'EMPLOYEE',
  };
  const approverActor = {
    employeeId: 'mgr-1',
    companyId: 'company-1',
    roleCode: 'EMPLOYEE',
  };
  const adminActor = {
    employeeId: 'admin-1',
    companyId: 'company-1',
    roleCode: 'HR_ADMIN',
  };

  beforeEach(() => {
    prisma = {
      serviceCatalogItem: {
        create: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
        groupBy: jest.fn(),
      },
      serviceRequest: {
        create: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
        groupBy: jest.fn(),
      },
      employee: {
        findFirst: jest.fn(),
      },
    };

    service = new ServiceCatalogService(prisma);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('requires company context and owner assignment for approval-based services', async () => {
    await expect(
      service.createServiceItem(
        {
          name: 'Laptop Request',
          category: 'IT',
        } as any,
        'admin-1'
      )
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      service.createServiceItem(
        {
          name: 'Laptop Request',
          category: 'IT',
          requiresApproval: true,
        } as any,
        'admin-1',
        adminActor
      )
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('creates company-scoped service items and validates same-company owners', async () => {
    prisma.employee.findFirst.mockResolvedValue({ id: 'mgr-1' });
    prisma.serviceCatalogItem.create.mockResolvedValue({
      id: 'svc-1',
      serviceCode: 'SVC-HR-01',
    });

    await service.createServiceItem(
      {
        serviceCode: 'SVC-HR-01',
        name: 'Laptop Request',
        category: 'IT',
        ownerId: 'mgr-1',
      } as any,
      'admin-1',
      adminActor
    );

    expect(prisma.serviceCatalogItem.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId: 'company-1',
          ownerId: 'mgr-1',
          serviceCode: 'SVC-HR-01',
        }),
      })
    );
  });

  it('allows approval-based services to be saved as drafts without an owner', async () => {
    prisma.serviceCatalogItem.create.mockResolvedValue({
      id: 'svc-draft-1',
      status: ServiceItemStatus.DRAFT,
      isActive: false,
    });

    await service.createServiceItem(
      {
        name: 'Laptop Request',
        category: 'IT',
        requiresApproval: true,
        status: ServiceItemStatus.DRAFT,
      } as any,
      'admin-1',
      adminActor
    );

    expect(prisma.serviceCatalogItem.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId: 'company-1',
          status: ServiceItemStatus.DRAFT,
          isActive: false,
          ownerId: undefined,
        }),
      })
    );
  });

  it('publishes draft services as active items', async () => {
    prisma.serviceCatalogItem.findUnique.mockResolvedValue({
      id: 'svc-1',
      companyId: 'company-1',
      ownerId: 'mgr-1',
      requiresApproval: true,
      status: ServiceItemStatus.DRAFT,
      isActive: false,
    });
    prisma.employee.findFirst.mockResolvedValue({ id: 'mgr-1' });
    prisma.serviceCatalogItem.update.mockResolvedValue({
      id: 'svc-1',
      status: ServiceItemStatus.ACTIVE,
      isActive: true,
    });

    await service.updateServiceItem(
      'svc-1',
      { status: ServiceItemStatus.ACTIVE } as any,
      adminActor
    );

    expect(prisma.serviceCatalogItem.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'svc-1' },
        data: expect.objectContaining({
          status: ServiceItemStatus.ACTIVE,
          isActive: true,
        }),
      })
    );
  });

  it('limits non-admin catalog listings to active services and scopes request listings to related employees', async () => {
    prisma.serviceCatalogItem.findMany.mockResolvedValue([{ id: 'svc-1' }]);
    prisma.serviceCatalogItem.count.mockResolvedValue(1);
    prisma.serviceRequest.findMany.mockResolvedValue([{ id: 'req-1' }]);
    prisma.serviceRequest.count.mockResolvedValue(1);

    await service.findServiceItems({ category: 'IT' }, employeeActor);
    expect(prisma.serviceCatalogItem.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          companyId: 'company-1',
          category: 'IT',
          isActive: true,
          status: ServiceItemStatus.ACTIVE,
        }),
      })
    );

    await service.findServiceRequests({ status: 'IN_PROGRESS' }, employeeActor);
    expect(prisma.serviceRequest.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([
            expect.objectContaining({
              companyId: 'company-1',
              status: ServiceRequestStatus.IN_PROGRESS,
            }),
            expect.objectContaining({
              OR: expect.arrayContaining([
                expect.objectContaining({ requesterId: 'emp-1' }),
                expect.objectContaining({ approverId: 'emp-1' }),
                expect.objectContaining({ assignedToId: 'emp-1' }),
              ]),
            }),
          ]),
        }),
      })
    );
  });

  it('enforces request-form validation and writes company-scoped service requests', async () => {
    prisma.serviceCatalogItem.findUnique
      .mockResolvedValueOnce({
        id: 'svc-1',
        companyId: 'company-1',
        isActive: true,
        status: ServiceItemStatus.ACTIVE,
        ownerId: 'mgr-1',
        requiresApproval: true,
        requestFormSchema: {
          fields: [{ key: 'deviceType', type: 'string', required: true }],
        },
        slaHours: 24,
      })
      .mockResolvedValueOnce({
        id: 'svc-1',
        companyId: 'company-1',
        isActive: true,
        status: ServiceItemStatus.ACTIVE,
        ownerId: 'mgr-1',
        requiresApproval: true,
        requestFormSchema: {
          fields: [{ key: 'deviceType', type: 'string', required: true }],
        },
        slaHours: 24,
      });
    prisma.serviceRequest.create.mockResolvedValue({
      id: 'req-1',
      status: ServiceRequestStatus.SUBMITTED,
    });

    await expect(
      service.createServiceRequest('svc-1', {} as any, 'emp-1', employeeActor)
    ).rejects.toBeInstanceOf(BadRequestException);

    await service.createServiceRequest(
      'svc-1',
      { formData: { deviceType: 'Laptop' } } as any,
      'emp-1',
      employeeActor
    );

    expect(prisma.serviceRequest.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId: 'company-1',
          requesterId: 'emp-1',
          serviceId: 'svc-1',
          status: ServiceRequestStatus.SUBMITTED,
        }),
      })
    );
  });

  it('restricts approval statuses and requester-only closing', async () => {
    prisma.serviceRequest.findUnique
      .mockResolvedValueOnce({
        id: 'req-1',
        companyId: 'company-1',
        status: ServiceRequestStatus.SUBMITTED,
        approverId: 'mgr-1',
        service: { ownerId: 'mgr-1', createdBy: null, owner: null },
        requester: { id: 'emp-1' },
        approver: null,
        assignedTo: null,
      })
      .mockResolvedValueOnce({
        id: 'req-2',
        companyId: 'company-1',
        status: ServiceRequestStatus.FULFILLED,
        requesterId: 'emp-1',
        service: { ownerId: 'mgr-1', createdBy: null, owner: null },
        requester: { id: 'emp-1' },
        approver: null,
        assignedTo: null,
      });

    await expect(
      service.approveServiceRequest(
        'req-1',
        { status: ServiceRequestStatus.IN_PROGRESS } as any,
        'mgr-1',
        approverActor
      )
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      service.closeServiceRequest('req-2', { satisfactionRating: 5 } as any, {
        employeeId: 'emp-9',
        companyId: 'company-1',
        roleCode: 'EMPLOYEE',
      })
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('hides inaccessible service items from employees', async () => {
    prisma.serviceCatalogItem.findUnique.mockResolvedValue({
      id: 'svc-9',
      companyId: 'company-1',
      isActive: false,
      status: ServiceItemStatus.INACTIVE,
    });

    await expect(service.findOneServiceItem('svc-9', employeeActor)).rejects.toBeInstanceOf(
      NotFoundException
    );
  });
});
