import { ROLES_KEY } from '../../common/decorators/roles.decorator';
import { EmployeesController } from './employees.controller';
import { EmployeesService } from './employees.service';

describe('EmployeesController', () => {
  let controller: EmployeesController;
  let service: jest.Mocked<EmployeesService>;
  const privilegedUser = {
    role: { code: 'SUPER_ADMIN' },
    employee: { id: 'admin-employee-id' },
  } as any;
  const selfUser = (employeeId: string) =>
    ({
      role: { code: 'EMPLOYEE' },
      companyId: 'company-1',
      employee: { id: employeeId, companyId: 'company-1' },
    }) as any;

  beforeEach(() => {
    service = {
      create: jest.fn(),
      findAll: jest.fn(),
      getDirectory: jest.fn(),
      getOrgChart: jest.fn(),
      getHeadcountStats: jest.fn(),
      listBusinessUnits: jest.fn(),
      streamCsvExport: jest.fn(),
      listLifecycleEvents: jest.fn(),
      reviewLifecycleEvent: jest.fn(),
      listProfileChangeRequests: jest.fn(),
      reviewProfileChangeRequest: jest.fn(),
      findOne: jest.fn(),
      getReportees: jest.fn(),
      update: jest.fn(),
      updateDirectoryPrivacy: jest.fn(),
      createLifecycleEvent: jest.fn(),
      createProfileChangeRequest: jest.fn(),
      remove: jest.fn(),
      upsertAddress: jest.fn(),
      getAddressHistory: jest.fn(),
      removeAddress: jest.fn(),
      addDocument: jest.fn(),
      updateDocument: jest.fn(),
      removeDocument: jest.fn(),
      addBankAccount: jest.fn(),
      updateBankAccount: jest.fn(),
      removeBankAccount: jest.fn(),
      addFamilyMember: jest.fn(),
      updateFamilyMember: jest.fn(),
      removeFamilyMember: jest.fn(),
      addEducation: jest.fn(),
      updateEducation: jest.fn(),
      removeEducation: jest.fn(),
      addExperience: jest.fn(),
      updateExperience: jest.fn(),
      removeExperience: jest.fn(),
      recordVerificationEvent: jest.fn(),
      assertEmployeeCompanyScope: jest.fn(),
    } as any;

    service.assertEmployeeCompanyScope.mockResolvedValue({ id: 'emp-1', companyId: 'company-1' });

    controller = new EmployeesController(service);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should create an employee', async () => {
    const dto = { firstName: 'John', lastName: 'Doe' } as any;
    service.create.mockResolvedValue({ id: 'emp-1', ...dto });

    const result = await controller.create(dto);

    expect(service.create).toHaveBeenCalledWith(dto);
    expect(result.id).toBe('emp-1');
  });

  it('should find all employees and expose contact details to privileged viewers', async () => {
    const filters = { companyId: 'company-1' } as any;
    service.findAll.mockResolvedValue({ data: [], total: 0 } as any);

    await controller.findAll(filters, privilegedUser);

    expect(service.findAll).toHaveBeenCalledWith(filters, { canViewContact: true });
  });

  it('masks contact details in the list for non-privileged viewers', async () => {
    const filters = { companyId: 'company-1' } as any;
    service.findAll.mockResolvedValue({ data: [], total: 0 } as any);

    await controller.findAll(filters, selfUser('emp-1'));

    expect(service.findAll).toHaveBeenCalledWith(filters, { canViewContact: false });
  });

  it('should get employee directory', async () => {
    service.getDirectory.mockResolvedValue([]);

    await controller.getDirectory('company-1', 'John', undefined, selfUser('emp-1'));

    expect(service.getDirectory).toHaveBeenCalledWith('company-1', 'John', undefined);
  });

  it('should stream employee CSV export to the response', async () => {
    service.streamCsvExport.mockReturnValue(
      (async function* () {
        yield 'Employee Code,First Name\n';
        yield 'EMP001,John\n';
      })() as any
    );

    const response = {
      setHeader: jest.fn(),
      flushHeaders: jest.fn(),
      write: jest.fn(() => true),
      end: jest.fn(),
    } as any;

    await controller.exportEmployees({ companyId: 'company-1' } as any, response);

    expect(service.streamCsvExport).toHaveBeenCalledWith({ companyId: 'company-1' });
    expect(response.setHeader).toHaveBeenCalledWith('Content-Type', 'text/csv; charset=utf-8');
    expect(response.flushHeaders).toHaveBeenCalledTimes(1);
    expect(response.write).toHaveBeenCalledWith('Employee Code,First Name\n');
    expect(response.write).toHaveBeenCalledWith('EMP001,John\n');
    expect(response.end).toHaveBeenCalledTimes(1);
  });

  it('should get org chart', async () => {
    service.getOrgChart.mockResolvedValue([]);

    await controller.getOrgChart({
      companyId: 'company-1',
      rootEmployeeId: 'emp-1',
    } as any);

    expect(service.getOrgChart).toHaveBeenCalledWith('company-1', {
      rootEmployeeId: 'emp-1',
      departmentId: undefined,
      locationId: undefined,
      viewMode: undefined,
      includeVacancies: undefined,
      includeDottedLines: undefined,
    });
  });

  it('should get headcount stats', async () => {
    service.getHeadcountStats.mockResolvedValue({ total: 100 });

    await controller.getStats('company-1', selfUser('emp-1'));

    expect(service.getHeadcountStats).toHaveBeenCalledWith('company-1');
  });

  it('restricts GET /employees/stats to company-admin roles', () => {
    expect(Reflect.getMetadata(ROLES_KEY, EmployeesController.prototype.getStats)).toEqual([
      'SUPER_ADMIN',
      'ADMIN',
      'HR_ADMIN',
      'HR_MANAGER',
    ]);
  });

  it('should list active business units in the actor company scope', async () => {
    service.listBusinessUnits.mockResolvedValue([{ id: 'bu-1', name: 'Enterprise', code: 'ENT' }]);

    const result = await controller.listBusinessUnits('company-1', 'ent', selfUser('emp-1'));

    expect(service.listBusinessUnits).toHaveBeenCalledWith('company-1', 'ent');
    expect(result).toEqual([{ id: 'bu-1', name: 'Enterprise', code: 'ENT' }]);
  });

  it('rejects directory access outside the actor company scope', async () => {
    expect(() =>
      controller.getDirectory('company-2', 'John', undefined, selfUser('emp-1'))
    ).toThrow('Cross-company employee directory access is not allowed');
  });

  it('exposes full record when an employee views their own profile', async () => {
    const id = 'emp-1';
    service.findOne.mockResolvedValue({ id, firstName: 'John' } as any);

    const result = await controller.findOne(id, selfUser(id));

    expect(service.findOne).toHaveBeenCalledWith(id, { canViewSensitive: true });
    expect(result.id).toBe(id);
  });

  it('exposes full record to HR-privileged viewers', async () => {
    const id = 'emp-2';
    service.findOne.mockResolvedValue({ id } as any);

    await controller.findOne(id, privilegedUser);

    expect(service.findOne).toHaveBeenCalledWith(id, { canViewSensitive: true });
  });

  it('returns a privacy-masked colleague profile when a non-privileged user views someone else', async () => {
    const id = 'emp-2';
    service.findOne.mockResolvedValue({ id } as any);

    await controller.findOne(id, selfUser('emp-1'));

    expect(service.assertEmployeeCompanyScope).toHaveBeenCalledWith(id, 'company-1');
    expect(service.findOne).toHaveBeenCalledWith(id, { canViewSensitive: false });
  });

  it('should get reportees with full visibility for privileged viewers', async () => {
    service.getReportees.mockResolvedValue([]);

    await controller.getReportees('emp-1', 'true', privilegedUser);

    expect(service.getReportees).toHaveBeenCalledWith('emp-1', true, { canViewPrivate: true });
  });

  it('restricts reportees to directory-visible records for non-privileged viewers', async () => {
    service.getReportees.mockResolvedValue([]);

    await controller.getReportees('emp-2', 'true', selfUser('emp-1'));

    expect(service.assertEmployeeCompanyScope).toHaveBeenCalledWith('emp-2', 'company-1');
    expect(service.getReportees).toHaveBeenCalledWith('emp-2', true, { canViewPrivate: false });
  });

  it('should update an employee', async () => {
    const id = 'emp-1';
    const dto = { firstName: 'Jane' } as any;
    service.update.mockResolvedValue({ id, ...dto });

    await controller.update(id, dto, privilegedUser);

    expect(service.update).toHaveBeenCalledWith(id, dto);
  });

  it('should remove an employee', async () => {
    const id = 'emp-1';
    service.remove.mockResolvedValue({ success: true });

    await controller.remove(id);

    expect(service.remove).toHaveBeenCalledWith(id);
  });

  it('limits lifecycle event list queries to the actor employee for self-service roles', async () => {
    service.listLifecycleEvents.mockResolvedValue({ data: [], total: 0 });

    await controller.listLifecycleEvents({ companyId: 'company-1' } as any, selfUser('emp-1'));

    expect(service.listLifecycleEvents).toHaveBeenCalledWith(
      {
        companyId: 'company-1',
        employeeId: 'emp-1',
      },
      'company-1'
    );
  });

  it('should create a lifecycle event for the current employee', async () => {
    const dto = {
      eventType: 'TRANSFER',
      effectiveDate: '2026-04-10',
      reason: 'Role mobility request',
    } as any;
    service.createLifecycleEvent.mockResolvedValue({ id: 'life-1' });

    const result = await controller.createLifecycleEvent('emp-1', dto, selfUser('emp-1'));

    expect(service.assertEmployeeCompanyScope).toHaveBeenCalledWith('emp-1', 'company-1');
    expect(service.createLifecycleEvent).toHaveBeenCalledWith('emp-1', dto, 'emp-1');
    expect(result).toEqual({ id: 'life-1' });
  });

  it('limits profile change request list queries to the actor employee for self-service roles', async () => {
    service.listProfileChangeRequests.mockResolvedValue({ data: [], total: 0 });

    await controller.listProfileChangeRequests(
      { companyId: 'company-1' } as any,
      selfUser('emp-1')
    );

    expect(service.listProfileChangeRequests).toHaveBeenCalledWith(
      {
        companyId: 'company-1',
        employeeId: 'emp-1',
      },
      'company-1'
    );
  });

  it('should create a profile change request for the current employee', async () => {
    const dto = {
      section: 'PERSONAL_PROFILE',
      proposedData: { mobilePersonal: '+919999999999' },
    } as any;
    service.createProfileChangeRequest.mockResolvedValue({ id: 'req-1' });

    const result = await controller.createProfileChangeRequest('emp-1', dto, selfUser('emp-1'));

    expect(service.assertEmployeeCompanyScope).toHaveBeenCalledWith('emp-1', 'company-1');
    expect(service.createProfileChangeRequest).toHaveBeenCalledWith('emp-1', dto, 'emp-1');
    expect(result).toEqual({ id: 'req-1' });
  });

  it('should add address to employee', async () => {
    const id = 'emp-1';
    const addressData = {
      type: 'CURRENT' as const,
      addressLine1: '123 Main St',
      city: 'City',
      state: 'State',
      pincode: '12345',
    };
    service.upsertAddress.mockResolvedValue({ success: true });

    await controller.addAddress(id, addressData, selfUser(id));

    expect(service.upsertAddress).toHaveBeenCalledWith(id, addressData);
  });

  it('should get address history for employee', async () => {
    const id = 'emp-1';
    service.getAddressHistory.mockResolvedValue([{ id: 'history-1' }]);

    const result = await controller.getAddressHistory(id, 'CURRENT', selfUser(id));

    expect(service.getAddressHistory).toHaveBeenCalledWith(id, 'CURRENT');
    expect(result).toEqual([{ id: 'history-1' }]);
  });

  it('should update address for employee', async () => {
    const id = 'emp-1';
    const addressId = 'addr-1';
    const addressData = {
      type: 'CURRENT' as const,
      addressLine1: '456 High St',
      city: 'City',
      state: 'State',
      pincode: '54321',
    };
    service.upsertAddress.mockResolvedValue({ id: addressId });

    const result = await controller.updateAddress(id, addressId, addressData, selfUser(id));

    expect(service.upsertAddress).toHaveBeenCalledWith(id, {
      ...addressData,
      addressId,
    });
    expect(result).toEqual({ id: addressId });
  });

  it('should remove address for employee', async () => {
    const id = 'emp-1';
    service.removeAddress.mockResolvedValue({ message: 'Address removed successfully' });

    const result = await controller.removeAddress(id, 'addr-1', selfUser(id));

    expect(service.removeAddress).toHaveBeenCalledWith(id, 'addr-1');
    expect(result).toEqual({ message: 'Address removed successfully' });
  });

  it('should add document to employee', async () => {
    const id = 'emp-1';
    const documentData = { documentType: 'PAN_CARD' as const, documentNumber: 'ABC123' };
    service.addDocument.mockResolvedValue({ success: true });

    await controller.addDocument(id, documentData, selfUser(id));

    expect(service.addDocument).toHaveBeenCalledWith(id, documentData);
  });

  it('should update document for employee', async () => {
    const id = 'emp-1';
    const documentData = { documentName: 'PAN Copy' };
    service.updateDocument.mockResolvedValue({ id: 'doc-1' });

    const result = await controller.updateDocument(id, 'doc-1', documentData, selfUser(id));

    expect(service.updateDocument).toHaveBeenCalledWith(id, 'doc-1', documentData);
    expect(result).toEqual({ id: 'doc-1' });
  });

  it('should remove document for employee', async () => {
    const id = 'emp-1';
    service.removeDocument.mockResolvedValue({ message: 'Document removed successfully' });

    const result = await controller.removeDocument(id, 'doc-1', selfUser(id));

    expect(service.removeDocument).toHaveBeenCalledWith(id, 'doc-1');
    expect(result).toEqual({ message: 'Document removed successfully' });
  });

  it('should add bank account to employee', async () => {
    const id = 'emp-1';
    const bankData = { bankName: 'Bank', accountNumber: '123', ifscCode: 'ABC123' };
    service.addBankAccount.mockResolvedValue({ success: true });

    await controller.addBankAccount(id, bankData, selfUser(id));

    expect(service.addBankAccount).toHaveBeenCalledWith(id, bankData);
  });

  it('should update bank account for employee', async () => {
    const id = 'emp-1';
    const bankData = { bankName: 'Updated Bank', isPrimary: true };
    service.updateBankAccount.mockResolvedValue({ id: 'bank-1' });

    const result = await controller.updateBankAccount(id, 'bank-1', bankData, selfUser(id));

    expect(service.updateBankAccount).toHaveBeenCalledWith(id, 'bank-1', bankData);
    expect(result).toEqual({ id: 'bank-1' });
  });

  it('should remove bank account for employee', async () => {
    const id = 'emp-1';
    service.removeBankAccount.mockResolvedValue({ message: 'Bank account removed successfully' });

    const result = await controller.removeBankAccount(id, 'bank-1', selfUser(id));

    expect(service.removeBankAccount).toHaveBeenCalledWith(id, 'bank-1');
    expect(result).toEqual({ message: 'Bank account removed successfully' });
  });

  it('should add family member to employee', async () => {
    const id = 'emp-1';
    const familyData = { name: 'Jane Doe', relationship: 'SPOUSE' as const };
    service.addFamilyMember.mockResolvedValue({ success: true });

    await controller.addFamilyMember(id, familyData, selfUser(id));

    expect(service.addFamilyMember).toHaveBeenCalledWith(id, familyData);
  });

  it('should update family member for employee', async () => {
    const id = 'emp-1';
    const familyData = { name: 'Updated Name', isDependent: true };
    service.updateFamilyMember.mockResolvedValue({ id: 'family-1' });

    const result = await controller.updateFamilyMember(id, 'family-1', familyData, selfUser(id));

    expect(service.updateFamilyMember).toHaveBeenCalledWith(id, 'family-1', familyData);
    expect(result).toEqual({ id: 'family-1' });
  });

  it('should remove family member for employee', async () => {
    const id = 'emp-1';
    service.removeFamilyMember.mockResolvedValue({ message: 'Family member removed successfully' });

    const result = await controller.removeFamilyMember(id, 'family-1', selfUser(id));

    expect(service.removeFamilyMember).toHaveBeenCalledWith(id, 'family-1');
    expect(result).toEqual({ message: 'Family member removed successfully' });
  });

  it('should add education to employee', async () => {
    const id = 'emp-1';
    const educationData = { degree: 'B.Tech', institution: 'University' };
    service.addEducation.mockResolvedValue({ success: true });

    await controller.addEducation(id, educationData, selfUser(id));

    expect(service.addEducation).toHaveBeenCalledWith(id, educationData);
  });

  it('should update education for employee', async () => {
    const id = 'emp-1';
    const educationData = { grade: '8.9 CGPA' };
    service.updateEducation.mockResolvedValue({ id: 'edu-1' });

    const result = await controller.updateEducation(id, 'edu-1', educationData, selfUser(id));

    expect(service.updateEducation).toHaveBeenCalledWith(id, 'edu-1', educationData);
    expect(result).toEqual({ id: 'edu-1' });
  });

  it('should remove education for employee', async () => {
    const id = 'emp-1';
    service.removeEducation.mockResolvedValue({ message: 'Education record removed successfully' });

    const result = await controller.removeEducation(id, 'edu-1', selfUser(id));

    expect(service.removeEducation).toHaveBeenCalledWith(id, 'edu-1');
    expect(result).toEqual({ message: 'Education record removed successfully' });
  });

  it('should add experience to employee', async () => {
    const id = 'emp-1';
    const experienceData = { companyName: 'Company', designation: 'Developer' };
    service.addExperience.mockResolvedValue({ success: true });

    await controller.addExperience(id, experienceData, selfUser(id));

    expect(service.addExperience).toHaveBeenCalledWith(id, experienceData);
  });

  it('should update experience for employee', async () => {
    const id = 'emp-1';
    const experienceData = { designation: 'Senior Developer' };
    service.updateExperience.mockResolvedValue({ id: 'exp-1' });

    const result = await controller.updateExperience(id, 'exp-1', experienceData, selfUser(id));

    expect(service.updateExperience).toHaveBeenCalledWith(id, 'exp-1', experienceData);
    expect(result).toEqual({ id: 'exp-1' });
  });

  it('should remove experience for employee', async () => {
    const id = 'emp-1';
    service.removeExperience.mockResolvedValue({
      message: 'Experience record removed successfully',
    });

    const result = await controller.removeExperience(id, 'exp-1', selfUser(id));

    expect(service.removeExperience).toHaveBeenCalledWith(id, 'exp-1');
    expect(result).toEqual({ message: 'Experience record removed successfully' });
  });

  it('should record verification event for employee', async () => {
    const id = 'emp-1';
    const verificationData = {
      verificationType: 'FACE_MATCH',
      status: 'VERIFIED',
      score: 0.97,
    } as any;
    service.recordVerificationEvent.mockResolvedValue({ id: 'verify-1' });

    const result = await controller.addVerificationEvent(id, verificationData, selfUser(id));

    expect(service.recordVerificationEvent).toHaveBeenCalledWith(id, verificationData, {
      canManageIdentity: false,
    });
    expect(result).toEqual({ id: 'verify-1' });
  });
});
