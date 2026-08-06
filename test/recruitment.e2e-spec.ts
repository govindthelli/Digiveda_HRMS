import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { JobRequisitionsController } from '../src/modules/job-requisitions/job-requisitions.controller';
import { JobRequisitionsService } from '../src/modules/job-requisitions/job-requisitions.service';
import { CandidatesController } from '../src/modules/candidates/candidates.controller';
import { CandidatesService } from '../src/modules/candidates/candidates.service';
import { JobApplicationsController } from '../src/modules/job-applications/job-applications.controller';
import { JobApplicationsService } from '../src/modules/job-applications/job-applications.service';
import { InterviewsController } from '../src/modules/interviews/interviews.controller';
import { InterviewsService } from '../src/modules/interviews/interviews.service';
import { OffersController } from '../src/modules/offers/offers.controller';
import { OffersService } from '../src/modules/offers/offers.service';
import { OnboardingController } from '../src/modules/onboarding/onboarding.controller';
import { OnboardingService } from '../src/modules/onboarding/onboarding.service';
import { RolesGuard } from '../src/common/guards/roles.guard';
import { PermissionsGuard } from '../src/common/guards/permissions.guard';

import request from 'supertest';

describe('Recruitment & Hiring Pipeline (e2e)', () => {
  let app: INestApplication;

  const COMPANY_ID = '595845e6-10bf-439a-bf2d-4fabeb51e058';
  const DEPARTMENT_ID = '86244f08-8cc0-4165-bd2d-9d8eb00a8a5f';
  const LOCATION_ID = 'f2f4a64b-baf3-4b90-8a39-8ec7aa5d598f';
  const EMPLOYEE_ID = '549dea38-a10a-4f61-bb6f-0ea06de023f8';
  const REQUISITION_ID = 'c6fa2dc2-6a9f-4c55-8d70-e1d2f5b4e11e';
  const CANDIDATE_ID = '5f1dc2bf-ea41-4f7a-aa01-9f11d8859c2f';
  const APPLICATION_ID = '83efc82f-566a-4a47-a9d2-00261c5aafab';
  const INTERVIEW_ID = 'e5c1f51f-2940-4f35-a80a-f4fa5a60d7e0';
  const OFFER_ID = 'ab6b0e1c-7297-4a6f-9c4c-6f1f9fbac8d7';
  const ONBOARDING_ID = 'd7505a36-07ac-4867-9aca-b19601f2c61d';

  const jobRequisitionServiceMock = {
    create: jest.fn(),
    approve: jest.fn(),
  };

  const candidatesServiceMock = {
    create: jest.fn(),
  };

  const jobApplicationsServiceMock = {
    create: jest.fn(),
  };

  const interviewsServiceMock = {
    create: jest.fn(),
  };

  const offersServiceMock = {
    create: jest.fn(),
  };

  const onboardingServiceMock = {
    startOnboarding: jest.fn(),
    getDashboardStats: jest.fn(),
  };

  beforeAll(async () => {
    const moduleBuilder = Test.createTestingModule({
      controllers: [
        JobRequisitionsController,
        CandidatesController,
        JobApplicationsController,
        InterviewsController,
        OffersController,
        OnboardingController,
      ],
      providers: [
        { provide: JobRequisitionsService, useValue: jobRequisitionServiceMock },
        { provide: CandidatesService, useValue: candidatesServiceMock },
        { provide: JobApplicationsService, useValue: jobApplicationsServiceMock },
        { provide: InterviewsService, useValue: interviewsServiceMock },
        { provide: OffersService, useValue: offersServiceMock },
        { provide: OnboardingService, useValue: onboardingServiceMock },
        { provide: RolesGuard, useValue: { canActivate: () => true } },
        { provide: PermissionsGuard, useValue: { canActivate: () => true } },
      ],
    })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(PermissionsGuard)
      .useValue({ canActivate: () => true });

    const moduleRef: TestingModule = await moduleBuilder.compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));

    app.use((req: any, _res: any, next: () => void) => {
      req.user = {
        id: EMPLOYEE_ID,
        employee: { id: EMPLOYEE_ID },
        role: { code: 'SUPER_ADMIN' },
      };
      next();
    });

    await app.init();
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterAll(async () => {
    await app.close();
  });

  it('creates a job requisition with current route contract', async () => {
    jobRequisitionServiceMock.create.mockResolvedValue({
      id: REQUISITION_ID,
      title: 'Senior Software Engineer',
      companyId: COMPANY_ID,
      departmentId: DEPARTMENT_ID,
      locationId: LOCATION_ID,
      status: 'DRAFT',
    });

    const response = await request(app.getHttpServer())
      .post('/job-requisitions')
      .send({
        title: 'Senior Software Engineer',
        description: 'Node + React role',
        companyId: COMPANY_ID,
        departmentId: DEPARTMENT_ID,
        locationId: LOCATION_ID,
        minSalary: 1200000,
        maxSalary: 2200000,
        requisitionType: 'NEW_POSITION',
        priority: 'HIGH',
      })
      .expect(201);

    expect(response.body.id).toBe(REQUISITION_ID);
    expect(jobRequisitionServiceMock.create).toHaveBeenCalledWith(EMPLOYEE_ID, expect.any(Object));
  });

  it('approves a job requisition with current route contract', async () => {
    jobRequisitionServiceMock.approve.mockResolvedValue({
      id: REQUISITION_ID,
      status: 'APPROVED',
      approvedById: EMPLOYEE_ID,
    });

    const response = await request(app.getHttpServer())
      .post(`/job-requisitions/${REQUISITION_ID}/approve`)
      .send({})
      .expect(201);

    expect(response.body.status).toBe('APPROVED');
    expect(jobRequisitionServiceMock.approve).toHaveBeenCalledWith(
      REQUISITION_ID,
      EMPLOYEE_ID,
      undefined,
      undefined,
      expect.objectContaining({
        id: EMPLOYEE_ID,
        employee: { id: EMPLOYEE_ID },
        role: { code: 'SUPER_ADMIN' },
      })
    );
  });

  it('creates a candidate profile', async () => {
    candidatesServiceMock.create.mockResolvedValue({
      id: CANDIDATE_ID,
      firstName: 'Jane',
      lastName: 'Smith',
      email: 'jane.smith@example.com',
    });

    const response = await request(app.getHttpServer())
      .post('/candidates')
      .send({
        firstName: 'Jane',
        lastName: 'Smith',
        email: 'jane.smith@example.com',
      })
      .expect(201);

    expect(response.body.id).toBe(CANDIDATE_ID);
  });

  it('creates a job application', async () => {
    jobApplicationsServiceMock.create.mockResolvedValue({
      id: APPLICATION_ID,
      candidateId: CANDIDATE_ID,
      requisitionId: REQUISITION_ID,
      stage: 'APPLIED',
    });

    const response = await request(app.getHttpServer())
      .post('/job-applications')
      .send({
        candidateId: CANDIDATE_ID,
        requisitionId: REQUISITION_ID,
      })
      .expect(201);

    expect(response.body.id).toBe(APPLICATION_ID);
  });

  it('schedules an interview', async () => {
    interviewsServiceMock.create.mockResolvedValue({
      id: INTERVIEW_ID,
      applicationId: APPLICATION_ID,
      round: 'TECHNICAL',
      status: 'SCHEDULED',
    });

    const response = await request(app.getHttpServer())
      .post('/interviews')
      .send({
        applicationId: APPLICATION_ID,
        round: 'TECHNICAL',
        scheduledAt: '2026-03-15T10:00:00.000Z',
        interviewerId: EMPLOYEE_ID,
      })
      .expect(201);

    expect(response.body.id).toBe(INTERVIEW_ID);
  });

  it('creates an offer', async () => {
    offersServiceMock.create.mockResolvedValue({
      id: OFFER_ID,
      applicationId: APPLICATION_ID,
      status: 'DRAFT',
    });

    const response = await request(app.getHttpServer())
      .post('/offers')
      .send({
        applicationId: APPLICATION_ID,
        designation: 'Senior Software Engineer',
        departmentId: DEPARTMENT_ID,
        locationId: LOCATION_ID,
        joiningDate: '2026-04-01',
        ctc: 2400000,
        basicSalary: 100000,
      })
      .expect(201);

    expect(response.body.id).toBe(OFFER_ID);
  });

  it('starts onboarding and returns dashboard stats', async () => {
    onboardingServiceMock.startOnboarding.mockResolvedValue({
      id: ONBOARDING_ID,
      employeeId: EMPLOYEE_ID,
      status: 'IN_PROGRESS',
    });

    onboardingServiceMock.getDashboardStats.mockResolvedValue({
      totalActive: 1,
      completedThisMonth: 0,
      overdueTasksCount: 0,
      pendingDocuments: 0,
    });

    const start = await request(app.getHttpServer())
      .post('/onboarding')
      .send({
        employeeId: EMPLOYEE_ID,
      })
      .expect(201);

    expect(start.body.id).toBe(ONBOARDING_ID);

    const stats = await request(app.getHttpServer())
      .get('/onboarding/dashboard/stats')
      .query({ companyId: COMPANY_ID })
      .expect(200);

    expect(stats.body.totalActive).toBe(1);
    expect(onboardingServiceMock.getDashboardStats).toHaveBeenCalledWith(COMPANY_ID);
  });
});
