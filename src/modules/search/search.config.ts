import { registerAs } from '@nestjs/config';
import { DEFAULT_INDEX_PREFIX } from './search.constants';

export interface ElasticsearchConfig {
  /** Whether Elasticsearch integration is active. When false the module is a no-op. */
  enabled: boolean;
  /** Elasticsearch node URL (e.g. http://localhost:9200). */
  node: string;
  /** Basic-auth username (optional). */
  username?: string;
  /** Basic-auth password (optional). */
  password?: string;
  /** API key authentication (optional, alternative to username/password). */
  apiKey?: string;
  /** Prefix prepended to every index name (e.g. "hrms" -> "hrms_employees"). */
  indexPrefix: string;
}

export default registerAs('elasticsearch', (): ElasticsearchConfig => {
  const enabled = String(process.env.ELASTICSEARCH_ENABLED || 'false').toLowerCase() === 'true';

  return {
    enabled,
    node: process.env.ELASTICSEARCH_NODE || 'http://localhost:9200',
    username: process.env.ELASTICSEARCH_USERNAME || undefined,
    password: process.env.ELASTICSEARCH_PASSWORD || undefined,
    apiKey: process.env.ELASTICSEARCH_API_KEY || undefined,
    indexPrefix: process.env.ELASTICSEARCH_INDEX_PREFIX || DEFAULT_INDEX_PREFIX,
  };
});
