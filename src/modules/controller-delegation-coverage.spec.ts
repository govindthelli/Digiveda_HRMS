import {
  createControllerServiceHarness,
  expectControllerToDelegate,
} from '../test-utils/controller-delegation-spec.util';
import { AdvancesController } from './advances/advances.controller';
import { AlumniController } from './alumni/alumni.controller';
import { AssetsController } from './assets/assets.controller';
import { BackgroundVerificationController } from './background-verification/background-verification.controller';
import { CertificationsController } from './certifications/certifications.controller';
import { EmployeeReferralsController } from './employee-referrals/employee-referrals.controller';
import { ExitClearancesController } from './exit-clearances/exit-clearances.controller';
import { ExitDocumentsController } from './exit-documents/exit-documents.controller';
import { ExitInterviewsController } from './exit-interviews/exit-interviews.controller';
import { ExpensesController } from './expenses/expenses.controller';
import { HelpdeskController } from './helpdesk/helpdesk.controller';
import { IdeasController } from './ideas/ideas.controller';
import { InterviewsController } from './interviews/interviews.controller';
import { JobApplicationsController } from './job-applications/job-applications.controller';
import { JobRequisitionsController } from './job-requisitions/job-requisitions.controller';
import { LearningAnalyticsController } from './learning-analytics/learning-analytics.controller';
import { LearningPathsController } from './learning-paths/learning-paths.controller';
import { LettersController } from './letters/letters.controller';
import { MoodWellnessController } from './mood-wellness/mood-wellness.controller';
import { OffersController } from './offers/offers.controller';
import { OnboardingController } from './onboarding/onboarding.controller';
import { OneOnOnesController } from './one-on-ones/one-on-ones.controller';
import { PerformanceReviewsController } from './performance-reviews/performance-reviews.controller';
import { PipController } from './pip/pip.controller';
import { PolicyManagementController } from './policy-management/policy-management.controller';
import { RecognitionController } from './recognition/recognition.controller';
import { SalaryStructuresController } from './salary-structures/salary-structures.controller';
import { ServiceCatalogController } from './service-catalog/service-catalog.controller';
import { SkillsController } from './skills/skills.controller';
import { SocialController } from './social/social.controller';
import { SurveysController } from './surveys/surveys.controller';
import { TalentMatrixController } from './talent-matrix/talent-matrix.controller';
import { ThreeSixtyFeedbackController } from './three-sixty-feedback/three-sixty-feedback.controller';
import { TrainingController } from './training/training.controller';

const controllerCases = [
  ['AlumniController', AlumniController],
  ['AdvancesController', AdvancesController],
  ['AssetsController', AssetsController],
  ['BackgroundVerificationController', BackgroundVerificationController],
  ['CertificationsController', CertificationsController],
  ['EmployeeReferralsController', EmployeeReferralsController],
  ['ExitClearancesController', ExitClearancesController],
  ['ExitDocumentsController', ExitDocumentsController],
  ['ExitInterviewsController', ExitInterviewsController],
  ['ExpensesController', ExpensesController],
  ['HelpdeskController', HelpdeskController],
  ['IdeasController', IdeasController],
  ['InterviewsController', InterviewsController],
  ['JobApplicationsController', JobApplicationsController],
  ['JobRequisitionsController', JobRequisitionsController],
  ['LearningAnalyticsController', LearningAnalyticsController],
  ['LearningPathsController', LearningPathsController],
  ['LettersController', LettersController],
  ['MoodWellnessController', MoodWellnessController],
  ['OffersController', OffersController],
  ['OnboardingController', OnboardingController],
  ['OneOnOnesController', OneOnOnesController],
  ['PerformanceReviewsController', PerformanceReviewsController],
  ['PipController', PipController],
  ['PolicyManagementController', PolicyManagementController],
  ['RecognitionController', RecognitionController],
  ['SalaryStructuresController', SalaryStructuresController],
  ['ServiceCatalogController', ServiceCatalogController],
  ['SkillsController', SkillsController],
  ['SocialController', SocialController],
  ['SurveysController', SurveysController],
  ['TalentMatrixController', TalentMatrixController],
  ['ThreeSixtyFeedbackController', ThreeSixtyFeedbackController],
  ['TrainingController', TrainingController],
] as const;

describe('controller delegation coverage', () => {
  it.each(controllerCases)(
    '%s delegates at least one route handler to its service',
    async (_, ControllerClass) => {
      const harness = createControllerServiceHarness();
      const controller = new ControllerClass(harness.service as never);

      await expectControllerToDelegate(controller, harness);
    }
  );
});
