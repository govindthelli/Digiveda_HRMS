import { Module, Global } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { SearchService } from './search.service';
import { SearchController } from './search.controller';
import elasticsearchConfig from './search.config';

/**
 * Global search module wrapping Elasticsearch 8.x.
 *
 * When `ELASTICSEARCH_ENABLED=false` (the default) the module still loads but
 * every operation is a no-op, so the rest of the application is unaffected.
 *
 * Other modules can inject `SearchService` to index documents or run searches.
 */
@Global()
@Module({
  imports: [ConfigModule.forFeature(elasticsearchConfig)],
  controllers: [SearchController],
  providers: [SearchService],
  exports: [SearchService],
})
export class SearchModule {}
