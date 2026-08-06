import { ForbiddenException } from '@nestjs/common';
import { CommunicationHubController } from './communication-hub.controller';
import { CommunicationHubService } from './communication-hub.service';

describe('CommunicationHubController', () => {
  let controller: CommunicationHubController;
  const serviceMock = {
    findAnnouncements: jest.fn(),
    findNoticeBoard: jest.fn(),
    markAnnouncementRead: jest.fn(),
    acknowledgeAnnouncement: jest.fn(),
    findNewsletterTemplates: jest.fn(),
    findNewsletters: jest.fn(),
    findThreads: jest.fn(),
    searchMessages: jest.fn(),
    getDashboard: jest.fn(),
  };

  const employeeUser = {
    id: 'user-1',
    companyId: 'company-1',
    role: { code: 'EMPLOYEE' },
    employee: {
      id: 'employee-1',
      companyId: 'company-1',
      departmentId: 'department-1',
      locationId: 'location-1',
    },
  } as any;

  const managerUser = {
    ...employeeUser,
    role: { code: 'MANAGER' },
  } as any;

  beforeEach(() => {
    controller = new CommunicationHubController(serviceMock as unknown as CommunicationHubService);
    jest.clearAllMocks();
  });

  it('findAnnouncements should delegate with parsed booleans and actor context', async () => {
    serviceMock.findAnnouncements.mockResolvedValue([]);

    const result = await controller.findAnnouncements(
      'company-1',
      undefined,
      'true',
      'false',
      'employee-9',
      'department-9',
      'location-9',
      'policy',
      'HR',
      employeeUser
    );

    expect(result).toEqual([]);
    expect(serviceMock.findAnnouncements).toHaveBeenCalledWith(
      'company-1',
      {
        type: undefined,
        isPublished: true,
        isArchived: false,
        employeeId: 'employee-9',
        departmentId: 'department-9',
        locationId: 'location-9',
        search: 'policy',
        boardCategory: 'HR',
      },
      {
        companyId: 'company-1',
        employeeId: 'employee-1',
        roleCode: 'EMPLOYEE',
        departmentId: 'department-1',
        locationId: 'location-1',
        isSuperAdmin: false,
      }
    );
  });

  it('findAnnouncements should reject cross-company queries for non-super-admin users', async () => {
    expect(() =>
      controller.findAnnouncements(
        'company-2',
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        employeeUser
      )
    ).toThrow(ForbiddenException);
  });

  it('findNoticeBoard should delegate with actor context', async () => {
    serviceMock.findNoticeBoard.mockResolvedValue([]);

    const result = await controller.findNoticeBoard(
      'company-1',
      undefined,
      'holiday',
      'OPERATIONS',
      'true',
      undefined,
      undefined,
      undefined,
      employeeUser
    );

    expect(result).toEqual([]);
    expect(serviceMock.findNoticeBoard).toHaveBeenCalledWith(
      'company-1',
      {
        type: undefined,
        search: 'holiday',
        boardCategory: 'OPERATIONS',
        includeArchived: true,
        employeeId: undefined,
        departmentId: undefined,
        locationId: undefined,
      },
      {
        companyId: 'company-1',
        employeeId: 'employee-1',
        roleCode: 'EMPLOYEE',
        departmentId: 'department-1',
        locationId: 'location-1',
        isSuperAdmin: false,
      }
    );
  });

  it('markAnnouncementRead should use the authenticated actor instead of request body employeeId', async () => {
    serviceMock.markAnnouncementRead.mockResolvedValue({ id: 'receipt-1' });

    const result = await controller.markAnnouncementRead('announcement-1', employeeUser);

    expect(result).toEqual({ id: 'receipt-1' });
    expect(serviceMock.markAnnouncementRead).toHaveBeenCalledWith('announcement-1', {
      companyId: 'company-1',
      employeeId: 'employee-1',
      roleCode: 'EMPLOYEE',
      departmentId: 'department-1',
      locationId: 'location-1',
      isSuperAdmin: false,
    });
  });

  it('findNewsletterTemplates should parse optional active flag', async () => {
    serviceMock.findNewsletterTemplates.mockResolvedValue([]);

    const result = await controller.findNewsletterTemplates(
      'company-1',
      'false',
      'weekly',
      managerUser
    );

    expect(result).toEqual([]);
    expect(serviceMock.findNewsletterTemplates).toHaveBeenCalledWith('company-1', false, 'weekly', {
      companyId: 'company-1',
      employeeId: 'employee-1',
      roleCode: 'MANAGER',
      departmentId: 'department-1',
      locationId: 'location-1',
      isSuperAdmin: false,
    });
  });

  it('findNewsletters should delegate to service with actor context', async () => {
    serviceMock.findNewsletters.mockResolvedValue([]);

    const result = await controller.findNewsletters('company-1', undefined, undefined, managerUser);

    expect(result).toEqual([]);
    expect(serviceMock.findNewsletters).toHaveBeenCalledWith('company-1', undefined, undefined, {
      companyId: 'company-1',
      employeeId: 'employee-1',
      roleCode: 'MANAGER',
      departmentId: 'department-1',
      locationId: 'location-1',
      isSuperAdmin: false,
    });
  });

  it('findThreads should delegate with actor context', async () => {
    serviceMock.findThreads.mockResolvedValue([]);

    const result = await controller.findThreads('company-1', 'employee-9', 'standup', employeeUser);

    expect(result).toEqual([]);
    expect(serviceMock.findThreads).toHaveBeenCalledWith(
      'company-1',
      {
        companyId: 'company-1',
        employeeId: 'employee-1',
        roleCode: 'EMPLOYEE',
        departmentId: 'department-1',
        locationId: 'location-1',
        isSuperAdmin: false,
      },
      'standup',
      'employee-9'
    );
  });

  it('searchMessages should delegate with actor context', async () => {
    serviceMock.searchMessages.mockResolvedValue([]);

    const result = await controller.searchMessages(
      'company-1',
      'hello',
      'thread-1',
      'employee-9',
      employeeUser
    );

    expect(result).toEqual([]);
    expect(serviceMock.searchMessages).toHaveBeenCalledWith(
      'company-1',
      'hello',
      {
        companyId: 'company-1',
        employeeId: 'employee-1',
        roleCode: 'EMPLOYEE',
        departmentId: 'department-1',
        locationId: 'location-1',
        isSuperAdmin: false,
      },
      'thread-1',
      'employee-9'
    );
  });

  it('getDashboard should delegate with actor context', async () => {
    serviceMock.getDashboard.mockResolvedValue({ totalAnnouncements: 0 });

    const result = await controller.getDashboard('company-1', managerUser);

    expect(result).toEqual({ totalAnnouncements: 0 });
    expect(serviceMock.getDashboard).toHaveBeenCalledWith('company-1', {
      companyId: 'company-1',
      employeeId: 'employee-1',
      roleCode: 'MANAGER',
      departmentId: 'department-1',
      locationId: 'location-1',
      isSuperAdmin: false,
    });
  });
});
