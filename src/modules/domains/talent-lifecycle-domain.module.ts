import { Module } from '@nestjs/common';
import { ManpowerPlanningModule } from '../manpower-planning/manpower-planning.module';
import { JobPostingsModule } from '../job-postings/job-postings.module';
import { JobPortalsModule } from '../job-portals/job-portals.module';
import { JobRequisitionsModule } from '../job-requisitions/job-requisitions.module';
import { CandidatesModule } from '../candidates/candidates.module';
import { JobApplicationsModule } from '../job-applications/job-applications.module';
import { InterviewsModule } from '../interviews/interviews.module';
import { CalendarModule } from '../calendar/calendar.module';
import { OffersModule } from '../offers/offers.module';
import { BackgroundVerificationModule } from '../background-verification/background-verification.module';
import { EmployeeReferralsModule } from '../employee-referrals/employee-referrals.module';
import { CandidateAssessmentsModule } from '../candidate-assessments/candidate-assessments.module';
import { OnboardingTemplatesModule } from '../onboarding-templates/onboarding-templates.module';
import { OnboardingModule } from '../onboarding/onboarding.module';
import { ResignationsModule } from '../resignations/resignations.module';
import { ExitInterviewsModule } from '../exit-interviews/exit-interviews.module';
import { ExitClearancesModule } from '../exit-clearances/exit-clearances.module';
import { ExitDocumentsModule } from '../exit-documents/exit-documents.module';
import { AlumniModule } from '../alumni/alumni.module';
import { GoalsModule } from '../goals/goals.module';
import { FeedbackModule } from '../feedback/feedback.module';
import { OneOnOnesModule } from '../one-on-ones/one-on-ones.module';
import { PerformanceReviewsModule } from '../performance-reviews/performance-reviews.module';
import { ThreeSixtyFeedbackModule } from '../three-sixty-feedback/three-sixty-feedback.module';
import { PipModule } from '../pip/pip.module';
import { TalentMatrixModule } from '../talent-matrix/talent-matrix.module';
import { CoursesModule } from '../courses/courses.module';
import { LearningPathsModule } from '../learning-paths/learning-paths.module';
import { TrainingModule } from '../training/training.module';
import { SkillsModule } from '../skills/skills.module';
import { CertificationsModule } from '../certifications/certifications.module';
import { LearningAnalyticsModule } from '../learning-analytics/learning-analytics.module';
import { RecognitionModule } from '../recognition/recognition.module';
import { SurveysModule } from '../surveys/surveys.module';
import { MoodWellnessModule } from '../mood-wellness/mood-wellness.module';
import { SocialModule } from '../social/social.module';
import { IdeasModule } from '../ideas/ideas.module';
import { SuccessionModule } from '../succession/succession.module';

@Module({
  imports: [
    ManpowerPlanningModule,
    JobPostingsModule,
    JobPortalsModule,
    JobRequisitionsModule,
    CandidatesModule,
    JobApplicationsModule,
    InterviewsModule,
    CalendarModule,
    OffersModule,
    BackgroundVerificationModule,
    EmployeeReferralsModule,
    CandidateAssessmentsModule,
    OnboardingTemplatesModule,
    OnboardingModule,
    ResignationsModule,
    ExitInterviewsModule,
    ExitClearancesModule,
    ExitDocumentsModule,
    AlumniModule,
    GoalsModule,
    FeedbackModule,
    OneOnOnesModule,
    PerformanceReviewsModule,
    ThreeSixtyFeedbackModule,
    PipModule,
    TalentMatrixModule,
    CoursesModule,
    LearningPathsModule,
    TrainingModule,
    SkillsModule,
    CertificationsModule,
    LearningAnalyticsModule,
    RecognitionModule,
    SurveysModule,
    MoodWellnessModule,
    SocialModule,
    IdeasModule,
    SuccessionModule,
  ],
})
export class TalentLifecycleDomainModule {}
