import { ComplianceController } from './compliance.controller';
import { ComplianceService } from './compliance.service';

describe('ComplianceController', () => {
  let controller: ComplianceController;
  let service: jest.Mocked<ComplianceService>;
  const user = {
    id: 'user-1',
    role: { code: 'HR_ADMIN' },
    employee: { id: 'emp-1', companyId: 'company-1' },
  } as any;
  const actorContext = {
    userId: 'user-1',
    employeeId: 'emp-1',
    companyId: 'company-1',
    roleCode: 'HR_ADMIN',
  };

  beforeEach(() => {
    service = {
      createConsent: jest.fn(),
      listConsents: jest.fn(),
      updateConsent: jest.fn(),
      withdrawConsent: jest.fn(),
      createDataSubjectRequest: jest.fn(),
      listDataSubjectRequests: jest.fn(),
      updateDataSubjectRequest: jest.fn(),
      createDataBreachIncident: jest.fn(),
      listDataBreachIncidents: jest.fn(),
      updateDataBreachIncident: jest.fn(),
      notifyDataBreachIncident: jest.fn(),
      createPrivacyImpactAssessment: jest.fn(),
      listPrivacyImpactAssessments: jest.fn(),
      updatePrivacyImpactAssessment: jest.fn(),
      createStatutoryRequirement: jest.fn(),
      listStatutoryRequirements: jest.fn(),
      updateStatutoryRequirement: jest.fn(),
      completeStatutoryRequirement: jest.fn(),
      sendStatutoryReminder: jest.fn(),
      getStatutoryCalendar: jest.fn(),
      getStatutoryDueTracking: jest.fn(),
      getStatutoryDocumentRepository: jest.fn(),
      createInternalAudit: jest.fn(),
      listInternalAudits: jest.fn(),
      updateInternalAudit: jest.fn(),
      getInternalAuditReport: jest.fn(),
      getComplianceDashboard: jest.fn(),
      sendDueStatutoryReminders: jest.fn(),
    } as any;

    controller = new ComplianceController(service);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('delegates statutory requirement create/list/update', async () => {
    service.createStatutoryRequirement.mockResolvedValue({ id: 'req-1' } as any);
    service.listStatutoryRequirements.mockResolvedValue([{ id: 'req-1' }] as any);
    service.updateStatutoryRequirement.mockResolvedValue({ id: 'req-1', title: 'Updated' } as any);

    await controller.createStatutoryRequirement({} as any, user);
    await controller.listStatutoryRequirements({} as any, user);
    await controller.updateStatutoryRequirement('req-1', {} as any, user);

    expect(service.createStatutoryRequirement).toHaveBeenCalledWith({}, actorContext);
    expect(service.listStatutoryRequirements).toHaveBeenCalledWith({}, actorContext);
    expect(service.updateStatutoryRequirement).toHaveBeenCalledWith('req-1', {}, actorContext);
  });

  it('delegates privacy flows', async () => {
    service.createDataBreachIncident.mockResolvedValue({ id: 'b1' } as any);
    service.createPrivacyImpactAssessment.mockResolvedValue({ id: 'p1' } as any);
    service.notifyDataBreachIncident.mockResolvedValue({ incidentId: 'b1' } as any);

    await controller.createDataBreachIncident({} as any, user);
    await controller.notifyDataBreachIncident('b1', {} as any, user);
    await controller.createPrivacyImpactAssessment({} as any, user);

    expect(service.createDataBreachIncident).toHaveBeenCalledWith({}, actorContext);
    expect(service.notifyDataBreachIncident).toHaveBeenCalledWith('b1', {}, actorContext);
    expect(service.createPrivacyImpactAssessment).toHaveBeenCalledWith({}, actorContext);
  });

  it('delegates internal audit report and dashboard', async () => {
    service.getInternalAuditReport.mockResolvedValue({ totalAudits: 2 } as any);
    service.getComplianceDashboard.mockResolvedValue({ activeConsents: 10 } as any);

    await controller.getInternalAuditReport({} as any, user);
    await controller.getDashboard('company-1', user);

    expect(service.getInternalAuditReport).toHaveBeenCalledWith({}, actorContext);
    expect(service.getComplianceDashboard).toHaveBeenCalledWith('company-1', actorContext);
  });
});
