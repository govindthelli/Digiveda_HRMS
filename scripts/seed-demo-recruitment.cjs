/**
 * Demo rows so the recruitment and onboarding screens have something to open.
 * Safe to run again: if DEMO-REQ-SE-001 already exists, it inserts nothing.
 * Does not update or delete existing rows.
 */
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

const COMPANY_ID = '63a7ffd3-9d30-49dc-bd8a-2e6914efcf6a';
const ENGINEERING_ID = '064086e0-6d97-480f-b06c-794bb42bd068';
const QA_ID = '5862a2d3-8a5d-4f95-ae87-2fef89ca01fe';
const BENGALURU_ID = 'e15b84ed-48a9-482f-b0ea-9101a96949fa';
const HR_ADMIN_ID = '40357c0c-0329-4280-bf7f-4c9e6ea4c6fb';
const DEV_RAO_ID = '68adaf9c-bfae-4401-badd-b9291fe88a83';

async function main() {
  const existing = await prisma.jobRequisition.findUnique({
    where: { requisitionCode: 'DEMO-REQ-SE-001' },
    select: { id: true },
  });
  if (existing) {
    console.log('Demo recruitment rows already exist. Nothing inserted.');
    return;
  }

  const created = await prisma.$transaction(async tx => {
    const softwareRole = await tx.jobRequisition.create({
      data: {
        requisitionCode: 'DEMO-REQ-SE-001',
        title: 'Software Engineer',
        description: 'Demo role so the job workspace, interviews, and offers have people to show.',
        companyId: COMPANY_ID,
        departmentId: ENGINEERING_ID,
        locationId: BENGALURU_ID,
        requiredSkills: ['TypeScript', 'React'],
        minExperience: 2,
        maxExperience: 5,
        qualifications: ['B.Tech'],
        minSalary: 1200000,
        maxSalary: 1800000,
        positions: 2,
        requisitionType: 'NEW_POSITION',
        priority: 'HIGH',
        targetJoinDate: new Date('2026-11-20'),
        status: 'OPEN',
        requesterId: HR_ADMIN_ID,
        recruiterId: HR_ADMIN_ID,
        approverId: HR_ADMIN_ID,
        approvedAt: new Date('2026-10-20'),
        hiringReason: 'Demo data for the hiring walkthrough.',
      },
    });

    const qaRole = await tx.jobRequisition.create({
      data: {
        requisitionCode: 'DEMO-REQ-QA-001',
        title: 'QA Analyst',
        description: 'Demo request waiting for approval.',
        companyId: COMPANY_ID,
        departmentId: QA_ID,
        locationId: BENGALURU_ID,
        requiredSkills: ['Manual testing'],
        minExperience: 1,
        qualifications: ['Any graduate'],
        minSalary: 600000,
        maxSalary: 900000,
        positions: 1,
        requisitionType: 'NEW_POSITION',
        priority: 'MEDIUM',
        status: 'PENDING_APPROVAL',
        requesterId: DEV_RAO_ID,
        hiringReason: 'Demo data. Still waiting for approval.',
      },
    });

    const posting = await tx.jobPosting.create({
      data: {
        requisitionId: softwareRole.id,
        companyId: COMPANY_ID,
        title: 'Software Engineer',
        description: 'Build product features with the engineering team. Demo posting.',
        slug: 'demo-software-engineer',
        status: 'PUBLISHED',
        careerPortalEnabled: true,
        publishedAt: new Date('2026-10-22'),
        createdByEmployeeId: HR_ADMIN_ID,
        applicationFormSchema: {
          fields: [
            { key: 'noticePeriod', label: 'Notice period in days', type: 'NUMBER', required: true },
            { key: 'workMode', label: 'Preferred work mode', type: 'SELECT', required: true, options: ['Office', 'Hybrid'] },
          ],
        },
      },
    });

    const aisha = await tx.candidate.create({
      data: {
        companyId: COMPANY_ID,
        firstName: 'Aisha',
        lastName: 'Khan',
        email: 'aisha.khan.demo@example.com',
        phone: '9000000001',
        gender: 'FEMALE',
        skills: ['React', 'TypeScript'],
        totalExperience: 3,
        currentCompany: 'Northwind',
        currentTitle: 'Frontend Engineer',
        source: 'CAREER_PORTAL',
        tags: ['demo'],
      },
    });
    const rohan = await tx.candidate.create({
      data: {
        companyId: COMPANY_ID,
        firstName: 'Rohan',
        lastName: 'Mehta',
        email: 'rohan.mehta.demo@example.com',
        phone: '9000000002',
        gender: 'MALE',
        skills: ['Node.js'],
        totalExperience: 4,
        currentTitle: 'Backend Engineer',
        source: 'LINKEDIN',
        tags: ['demo'],
      },
    });
    const neha = await tx.candidate.create({
      data: {
        companyId: COMPANY_ID,
        firstName: 'Neha',
        lastName: 'Iyer',
        email: 'neha.iyer.demo@example.com',
        phone: '9000000003',
        gender: 'FEMALE',
        skills: ['TypeScript'],
        totalExperience: 5,
        source: 'NAUKRI',
        tags: ['demo'],
      },
    });
    const vikram = await tx.candidate.create({
      data: {
        companyId: COMPANY_ID,
        firstName: 'Vikram',
        lastName: 'Shah',
        email: 'vikram.shah.demo@example.com',
        phone: '9000000004',
        gender: 'MALE',
        source: 'INDEED',
        tags: ['demo'],
      },
    });

    const aishaApp = await tx.jobApplication.create({
      data: {
        candidateId: aisha.id,
        requisitionId: softwareRole.id,
        stage: 'SCREENING',
        status: 'ACTIVE',
        createdAt: new Date('2026-10-24'),
      },
    });
    const rohanApp = await tx.jobApplication.create({
      data: {
        candidateId: rohan.id,
        requisitionId: softwareRole.id,
        stage: 'TECHNICAL',
        status: 'ACTIVE',
        createdAt: new Date('2026-10-25'),
      },
    });
    const nehaApp = await tx.jobApplication.create({
      data: {
        candidateId: neha.id,
        requisitionId: softwareRole.id,
        stage: 'HIRED',
        status: 'HIRED',
        hiredAt: new Date('2026-10-28'),
        createdAt: new Date('2026-10-18'),
      },
    });
    const vikramApp = await tx.jobApplication.create({
      data: {
        candidateId: vikram.id,
        requisitionId: softwareRole.id,
        stage: 'REJECTED',
        status: 'REJECTED',
        rejectionReason: 'Demo: skills did not match the role.',
        rejectedAt: new Date('2026-10-26'),
        createdAt: new Date('2026-10-23'),
      },
    });

    const interview = await tx.interview.create({
      data: {
        applicationId: rohanApp.id,
        round: 'Technical',
        scheduledAt: new Date('2026-11-05T10:30:00.000Z'),
        durationMinutes: 60,
        meetingLink: 'https://example.com/demo-interview',
        interviewerId: DEV_RAO_ID,
        status: 'SCHEDULED',
      },
    });

    const nehaEmployee = await tx.employee.create({
      data: {
        employeeCode: 'DEMO-NEHA',
        firstName: 'Neha',
        lastName: 'Iyer',
        gender: 'FEMALE',
        personalEmail: 'neha.iyer.demo@example.com',
        mobilePersonal: '9000000003',
        companyId: COMPANY_ID,
        departmentId: ENGINEERING_ID,
        locationId: BENGALURU_ID,
        employmentStatus: 'PROBATION',
        dateOfJoining: new Date('2026-11-06'),
        reportingManagerId: DEV_RAO_ID,
      },
    });
    const arjunEmployee = await tx.employee.create({
      data: {
        employeeCode: 'DEMO-ARJUN',
        firstName: 'Arjun',
        lastName: 'Patel',
        gender: 'MALE',
        personalEmail: 'arjun.patel.demo@example.com',
        mobilePersonal: '9000000005',
        companyId: COMPANY_ID,
        departmentId: ENGINEERING_ID,
        locationId: BENGALURU_ID,
        employmentStatus: 'PROBATION',
        dateOfJoining: new Date('2026-10-20'),
        reportingManagerId: DEV_RAO_ID,
      },
    });

    const offer = await tx.offer.create({
      data: {
        applicationId: nehaApp.id,
        designation: 'Software Engineer',
        departmentId: ENGINEERING_ID,
        locationId: BENGALURU_ID,
        joiningDate: new Date('2026-11-06'),
        ctc: 1600000,
        basicSalary: 640000,
        status: 'ACCEPTED',
        approvedAt: new Date('2026-10-27'),
        approverId: HR_ADMIN_ID,
        respondedAt: new Date('2026-10-28'),
        hiredEmployeeId: nehaEmployee.id,
        joiningStatus: 'PRE_JOINING',
        onboardingInitiatedAt: new Date('2026-10-28'),
      },
    });

    const nehaOnboarding = await tx.onboarding.create({
      data: {
        employeeId: nehaEmployee.id,
        status: 'IN_PROGRESS',
        joiningStatus: 'PRE_JOINING',
        startDate: new Date('2026-11-06'),
        completionPercentage: 33,
        notes: 'Demo joiner. Joining this week.',
      },
    });
    const arjunOnboarding = await tx.onboarding.create({
      data: {
        employeeId: arjunEmployee.id,
        status: 'IN_PROGRESS',
        joiningStatus: 'DOCUMENTS_PENDING',
        startDate: new Date('2026-10-20'),
        completionPercentage: 0,
        notes: 'Demo joiner whose joining date has passed.',
      },
    });

    await tx.onboardingDocument.createMany({
      data: [
        {
          onboardingId: nehaOnboarding.id,
          documentType: 'Identity',
          documentName: 'PAN',
          fileName: 'pan.pdf',
          isSubmitted: true,
          submittedAt: new Date('2026-11-01'),
          isVerified: false,
        },
        {
          onboardingId: nehaOnboarding.id,
          documentType: 'Identity',
          documentName: 'Aadhaar',
          isSubmitted: false,
          isVerified: false,
        },
        {
          onboardingId: nehaOnboarding.id,
          documentType: 'Photo',
          documentName: 'Passport photo',
          fileName: 'photo.jpg',
          isSubmitted: true,
          submittedAt: new Date('2026-11-01'),
          isVerified: true,
          verifiedAt: new Date('2026-11-02'),
          verifiedById: HR_ADMIN_ID,
        },
        {
          onboardingId: arjunOnboarding.id,
          documentType: 'Address',
          documentName: 'Address proof',
          fileName: 'address.pdf',
          isSubmitted: true,
          submittedAt: new Date('2026-10-18'),
          isVerified: false,
        },
      ],
    });

    await tx.onboardingTask.createMany({
      data: [
        {
          onboardingId: nehaOnboarding.id,
          title: 'Confirm the offer documents',
          assigneeType: 'HR',
          status: 'PENDING',
          dueDate: new Date('2026-11-05'),
        },
        {
          onboardingId: nehaOnboarding.id,
          title: 'Create the email account',
          assigneeType: 'IT',
          status: 'PENDING',
          dueDate: new Date('2026-11-06'),
        },
        {
          onboardingId: nehaOnboarding.id,
          title: 'Manager introduction',
          assigneeType: 'MANAGER',
          status: 'COMPLETED',
          dueDate: new Date('2026-11-04'),
          completedAt: new Date('2026-11-02'),
        },
        {
          onboardingId: arjunOnboarding.id,
          title: 'Issue the laptop',
          assigneeType: 'IT',
          status: 'PENDING',
          dueDate: new Date('2026-10-21'),
        },
      ],
    });

    await tx.onboardingFormSubmission.create({
      data: {
        onboardingId: nehaOnboarding.id,
        formType: 'PERSONAL',
        formData: {
          dateOfBirth: '1996-04-12',
          gender: 'Female',
          phone: '9000000003',
          address: 'Bengaluru',
        },
      },
    });

    return {
      softwareRole: softwareRole.id,
      qaRole: qaRole.id,
      posting: posting.id,
      candidates: [aisha.id, rohan.id, neha.id, vikram.id],
      applications: [aishaApp.id, rohanApp.id, nehaApp.id, vikramApp.id],
      interview: interview.id,
      employees: [nehaEmployee.id, arjunEmployee.id],
      offer: offer.id,
      onboardings: [nehaOnboarding.id, arjunOnboarding.id],
    };
  });

  console.log(JSON.stringify(created, null, 2));
}

main()
  .catch(error => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
