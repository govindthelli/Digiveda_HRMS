import { Module } from '@nestjs/common';
import { IntegrationsModule } from '../integrations/integrations.module';
import { LinkedInFeedAdapter } from './adapters/linkedin-feed.adapter';
import { PortalAdapterRegistry } from './adapters/portal-adapter-registry';
import { SandboxPortalAdapter } from './adapters/sandbox-portal.adapter';
import { ZwayamAmplifyAdapter } from './adapters/zwayam-amplify.adapter';
import { JobPortalPostingsService } from './job-portal-postings.service';
import { JobPortalWorkerService } from './job-portal-worker.service';
import { JobPostingPortalsController } from './job-posting-portals.controller';
import { JobPortalsController } from './job-portals.controller';
import { JobPortalsService } from './job-portals.service';
import { LinkedInFeedService } from './linkedin-feed.service';

@Module({
  imports: [IntegrationsModule],
  controllers: [JobPortalsController, JobPostingPortalsController],
  providers: [
    JobPortalsService,
    JobPortalPostingsService,
    LinkedInFeedService,
    JobPortalWorkerService,
    SandboxPortalAdapter,
    LinkedInFeedAdapter,
    ZwayamAmplifyAdapter,
    PortalAdapterRegistry,
  ],
  exports: [JobPortalsService, JobPortalPostingsService, PortalAdapterRegistry],
})
export class JobPortalsModule {}
