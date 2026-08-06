import { Module } from '@nestjs/common';
import { AnalyticsModule } from '../analytics/analytics.module';
import { ReportsModule } from '../reports/reports.module';
import { DashboardsModule } from '../dashboards/dashboards.module';
import { PredictiveAnalyticsModule } from '../predictive-analytics/predictive-analytics.module';
import { ChatbotModule } from '../chatbot/chatbot.module';
import { LiveChatModule } from '../live-chat/live-chat.module';
import { AiRecommendationsModule } from '../ai-recommendations/ai-recommendations.module';
import { AiAssistantsModule } from '../ai-assistants/ai-assistants.module';
import { MultiEntityModule } from '../multi-entity/multi-entity.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { WebhooksModule } from '../webhooks/webhooks.module';
import { ApiPlatformModule } from '../api-platform/api-platform.module';
import { SsoModule } from '../sso/sso.module';
import { ScimModule } from '../scim/scim.module';
import { HealthModule } from '../health/health.module';
import { CompensationPlanningModule } from '../compensation-planning/compensation-planning.module';
import { ProjectsModule } from '../projects/projects.module';
import { CommunicationHubModule } from '../communication-hub/communication-hub.module';
import { ComplianceModule } from '../compliance/compliance.module';
import { AdminConfigModule } from '../admin-config/admin-config.module';

@Module({
  imports: [
    AnalyticsModule,
    ReportsModule,
    DashboardsModule,
    PredictiveAnalyticsModule,
    ChatbotModule,
    LiveChatModule,
    AiRecommendationsModule,
    AiAssistantsModule,
    MultiEntityModule,
    IntegrationsModule,
    WebhooksModule,
    ApiPlatformModule,
    SsoModule,
    ScimModule,
    HealthModule,
    CompensationPlanningModule,
    ProjectsModule,
    CommunicationHubModule,
    ComplianceModule,
    AdminConfigModule,
  ],
})
export class IntelligenceEnterpriseDomainModule {}
