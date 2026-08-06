import {
  BadRequestException,
  Injectable,
  Logger,
  OnModuleInit,
  OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Client, type ClientOptions, type estypes } from '@elastic/elasticsearch';
import {
  INDEX_NAMES,
  INDEX_MAPPINGS,
  DEFAULT_INDEX_SETTINGS,
  type IndexName,
} from './search.constants';
import type { ElasticsearchConfig } from './search.config';

/** Shape returned by the search method. */
export interface SearchResult<T = Record<string, unknown>> {
  total: number;
  hits: Array<{
    id: string;
    score: number;
    source: T;
    highlight?: Record<string, string[]>;
  }>;
  aggregations?: Record<string, unknown>;
  took: number;
}

/** Health snapshot exposed to the health service. */
export interface ElasticsearchHealthSnapshot {
  enabled: boolean;
  connected: boolean;
  clusterName?: string;
  clusterStatus?: string;
  latencyMs: number;
  details?: string;
}

@Injectable()
export class SearchService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SearchService.name);
  private client: Client | null = null;
  private readonly config: ElasticsearchConfig;

  constructor(private readonly configService: ConfigService) {
    this.config = this.configService.get<ElasticsearchConfig>('elasticsearch')!;
  }

  // ---------------------------------------------------------------------------
  // Lifecycle
  // ---------------------------------------------------------------------------

  async onModuleInit(): Promise<void> {
    if (!this.config.enabled) {
      this.logger.log(
        'Elasticsearch is disabled (ELASTICSEARCH_ENABLED=false). Search module will be a no-op.'
      );
      return;
    }

    try {
      this.client = this.createClient();
      const info = await this.client.info();
      this.logger.log(
        `Connected to Elasticsearch cluster "${info.cluster_name}" (version ${info.version.number})`
      );
      await this.ensureIndices();
    } catch (error) {
      this.logger.error(
        `Failed to connect to Elasticsearch at ${this.config.node}: ${error instanceof Error ? error.message : String(error)}`
      );
      // Graceful degradation: do not crash the application.
      this.client = null;
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.client) {
      await this.client.close();
      this.client = null;
    }
  }

  // ---------------------------------------------------------------------------
  // Public API — availability
  // ---------------------------------------------------------------------------

  /** Whether the Elasticsearch feature flag is on AND the client connected successfully. */
  isAvailable(): boolean {
    return this.config.enabled && this.client !== null;
  }

  // ---------------------------------------------------------------------------
  // Index management
  // ---------------------------------------------------------------------------

  /** Create an index with the HRMS mapping if it does not already exist. */
  async createIndex(indexSuffix: IndexName): Promise<boolean> {
    if (!this.guardClient()) return false;
    const fullName = this.prefixedName(indexSuffix);
    const exists = await this.client!.indices.exists({ index: fullName });
    if (exists) {
      this.logger.debug(`Index "${fullName}" already exists — skipping creation.`);
      return false;
    }
    await this.client!.indices.create({
      index: fullName,
      body: {
        settings: DEFAULT_INDEX_SETTINGS,
        mappings: INDEX_MAPPINGS[indexSuffix],
      },
    });
    this.logger.log(`Created index "${fullName}".`);
    return true;
  }

  /** Update the mapping of an existing index (additive only). */
  async updateIndexMapping(indexSuffix: IndexName): Promise<void> {
    if (!this.guardClient()) return;
    const fullName = this.prefixedName(indexSuffix);
    await this.client!.indices.putMapping({
      index: fullName,
      body: INDEX_MAPPINGS[indexSuffix],
    });
    this.logger.log(`Updated mapping for index "${fullName}".`);
  }

  /** Delete an index entirely. */
  async deleteIndex(indexSuffix: IndexName): Promise<void> {
    if (!this.guardClient()) return;
    const fullName = this.prefixedName(indexSuffix);
    const exists = await this.client!.indices.exists({ index: fullName });
    if (!exists) return;
    await this.client!.indices.delete({ index: fullName });
    this.logger.log(`Deleted index "${fullName}".`);
  }

  /** Ensure all HRMS indices exist. Called once during startup. */
  async ensureIndices(): Promise<void> {
    if (!this.guardClient()) return;
    const indexNames = Object.values(INDEX_NAMES);
    for (const indexSuffix of indexNames) {
      await this.createIndex(indexSuffix);
    }
  }

  // ---------------------------------------------------------------------------
  // Document operations
  // ---------------------------------------------------------------------------

  /** Index (create or update) a single document. */
  async indexDocument(
    indexSuffix: IndexName,
    id: string,
    document: Record<string, unknown>
  ): Promise<void> {
    if (!this.guardClient()) return;
    const fullName = this.prefixedName(indexSuffix);
    await this.client!.index({
      index: fullName,
      id,
      body: document,
      refresh: 'wait_for',
    });
  }

  /** Bulk-index an array of documents. Each item must have an `id` field. */
  async bulkIndex(
    indexSuffix: IndexName,
    documents: Array<{ id: string } & Record<string, unknown>>
  ): Promise<{ indexed: number; errors: number }> {
    if (!this.guardClient()) return { indexed: 0, errors: 0 };
    if (documents.length === 0) return { indexed: 0, errors: 0 };

    const fullName = this.prefixedName(indexSuffix);
    const operations = documents.flatMap(doc => {
      const { id, ...body } = doc;
      return [{ index: { _index: fullName, _id: id } }, body];
    });

    const bulkResponse = await this.client!.bulk({
      body: operations,
      refresh: 'wait_for',
    });

    let errorCount = 0;
    if (bulkResponse.errors) {
      for (const item of bulkResponse.items) {
        const op = item.index ?? item.create ?? item.update;
        if (op?.error) {
          errorCount++;
          this.logger.warn(
            `Bulk index error on "${fullName}" doc ${op._id}: ${JSON.stringify(op.error)}`
          );
        }
      }
    }

    const indexed = documents.length - errorCount;
    this.logger.log(
      `Bulk indexed ${indexed}/${documents.length} documents into "${fullName}" (${errorCount} errors).`
    );
    return { indexed, errors: errorCount };
  }

  /** Delete a single document by id. */
  async deleteDocument(indexSuffix: IndexName, id: string): Promise<void> {
    if (!this.guardClient()) return;
    const fullName = this.prefixedName(indexSuffix);
    try {
      await this.client!.delete({
        index: fullName,
        id,
        refresh: 'wait_for',
      });
    } catch (error: unknown) {
      // Ignore 404 (document already gone).
      if (this.isNotFoundError(error)) return;
      throw error;
    }
  }

  // ---------------------------------------------------------------------------
  // Search
  // ---------------------------------------------------------------------------

  /**
   * Execute a full-text search with optional fuzzy matching, filters, sorting,
   * highlighting and aggregations.
   */
  async search(options: {
    index: IndexName | IndexName[];
    query: string;
    fields?: string[];
    filters?: Record<string, string | string[]>;
    fuzzy?: boolean;
    highlight?: boolean;
    sort?: { field: string; order?: 'asc' | 'desc' };
    from?: number;
    size?: number;
    aggregations?: Record<string, unknown>;
    companyId?: string;
  }): Promise<SearchResult> {
    if (!this.guardClient()) {
      return { total: 0, hits: [], took: 0 };
    }

    const indexSuffixes = Array.isArray(options.index) ? options.index : [options.index];
    const indices = indexSuffixes.map(i => this.prefixedName(i));

    // Validate caller-supplied field keys (filters / sort / fields) against the
    // known mapping for the targeted index(es) so malformed queries fail fast
    // with a clear 400 instead of producing silently-empty ES results. This is
    // not a tenant-isolation control (companyId is enforced separately); it is
    // input hygiene only.
    const allowedFields = this.allowedFieldKeys(indexSuffixes);
    if (options.fields) {
      for (const field of options.fields) {
        this.assertKnownField(field, allowedFields, 'fields');
      }
    }
    if (options.filters) {
      for (const key of Object.keys(options.filters)) {
        this.assertKnownField(key, allowedFields, 'filters');
      }
    }
    if (options.sort) {
      this.assertKnownField(options.sort.field, allowedFields, 'sort.field');
    }

    // Build the bool query
    const must: unknown[] = [];
    const filter: unknown[] = [];

    // Full-text part
    if (options.query && options.query.trim().length > 0) {
      const multiMatchQuery: Record<string, unknown> = {
        query: options.query,
        type: 'best_fields',
        ...(options.fields && options.fields.length > 0 ? { fields: options.fields } : {}),
      };
      if (options.fuzzy) {
        multiMatchQuery.fuzziness = 'AUTO';
      }
      must.push({ multi_match: multiMatchQuery });
    }

    // Keyword filters
    if (options.filters) {
      for (const [key, value] of Object.entries(options.filters)) {
        if (Array.isArray(value)) {
          filter.push({ terms: { [key]: value } });
        } else {
          filter.push({ term: { [key]: value } });
        }
      }
    }

    // Multi-tenant isolation
    if (options.companyId) {
      filter.push({ term: { companyId: options.companyId } });
    }

    const body: Record<string, unknown> = {
      query: {
        bool: {
          ...(must.length > 0 ? { must } : { must: [{ match_all: {} }] }),
          ...(filter.length > 0 ? { filter } : {}),
        },
      },
      from: options.from ?? 0,
      size: options.size ?? 20,
    };

    // Sorting
    if (options.sort) {
      body.sort = [{ [options.sort.field]: { order: options.sort.order ?? 'desc' } }];
    }

    // Highlighting
    if (options.highlight) {
      body.highlight = {
        pre_tags: ['<mark>'],
        post_tags: ['</mark>'],
        fields: { '*': {} },
      };
    }

    // Aggregations
    if (options.aggregations) {
      body.aggs = options.aggregations;
    }

    const response = await this.client!.search({
      index: indices.join(','),
      body,
    });

    const totalValue =
      typeof response.hits.total === 'number'
        ? response.hits.total
        : (response.hits.total as { value: number }).value;

    const hits = response.hits.hits.map(hit => ({
      id: hit._id ?? '',
      score: hit._score ?? 0,
      source:
        hit._source && typeof hit._source === 'object'
          ? (hit._source as Record<string, unknown>)
          : {},
      highlight: hit.highlight as Record<string, string[]> | undefined,
    }));

    return {
      total: totalValue,
      hits,
      aggregations: response.aggregations as Record<string, unknown> | undefined,
      took: response.took,
    };
  }

  // ---------------------------------------------------------------------------
  // Sync helpers (callable by other modules to reindex from database)
  // ---------------------------------------------------------------------------

  /**
   * Reindex a specific HRMS index from scratch.
   * Pass `recreate: true` to drop and recreate the index first.
   * The caller supplies a `fetchDocuments` callback that returns all documents
   * for the given index.
   */
  async reindex(
    indexSuffix: IndexName,
    fetchDocuments: () => Promise<Array<{ id: string } & Record<string, unknown>>>,
    recreate = false
  ): Promise<{ indexed: number; errors: number }> {
    if (!this.guardClient()) {
      return { indexed: 0, errors: 0 };
    }

    if (recreate) {
      await this.deleteIndex(indexSuffix);
      await this.createIndex(indexSuffix);
    }

    const documents = await fetchDocuments();
    if (documents.length === 0) {
      this.logger.log(`Reindex "${indexSuffix}": no documents to index.`);
      return { indexed: 0, errors: 0 };
    }

    // Chunk into batches of 500 to avoid overly large bulk requests
    const batchSize = 500;
    let totalIndexed = 0;
    let totalErrors = 0;

    for (let i = 0; i < documents.length; i += batchSize) {
      const batch = documents.slice(i, i + batchSize);
      const result = await this.bulkIndex(indexSuffix, batch);
      totalIndexed += result.indexed;
      totalErrors += result.errors;
    }

    this.logger.log(
      `Reindex "${indexSuffix}" complete: ${totalIndexed} indexed, ${totalErrors} errors out of ${documents.length} documents.`
    );
    return { indexed: totalIndexed, errors: totalErrors };
  }

  // ---------------------------------------------------------------------------
  // Health
  // ---------------------------------------------------------------------------

  /** Return a health snapshot for the health service integration. */
  async getHealthSnapshot(): Promise<ElasticsearchHealthSnapshot> {
    const startedAt = Date.now();

    if (!this.config.enabled) {
      return {
        enabled: false,
        connected: false,
        latencyMs: 0,
        details: 'Elasticsearch is disabled',
      };
    }

    if (!this.client) {
      return {
        enabled: true,
        connected: false,
        latencyMs: Date.now() - startedAt,
        details: 'Elasticsearch client not initialised (connection failed at startup)',
      };
    }

    try {
      const health = await this.client.cluster.health({});
      return {
        enabled: true,
        connected: true,
        clusterName: health.cluster_name,
        clusterStatus: health.status,
        latencyMs: Date.now() - startedAt,
      };
    } catch (error) {
      return {
        enabled: true,
        connected: false,
        latencyMs: Date.now() - startedAt,
        details: error instanceof Error ? error.message : 'Elasticsearch health check failed',
      };
    }
  }

  // ---------------------------------------------------------------------------
  // Internals
  // ---------------------------------------------------------------------------

  private createClient(): Client {
    const opts: ClientOptions = {
      node: this.config.node,
      maxRetries: 3,
      requestTimeout: 30_000,
      sniffOnStart: false,
    };

    if (this.config.apiKey) {
      opts.auth = { apiKey: this.config.apiKey };
    } else if (this.config.username && this.config.password) {
      opts.auth = {
        username: this.config.username,
        password: this.config.password,
      };
    }

    return new Client(opts);
  }

  /** Returns the full index name with prefix. */
  private prefixedName(suffix: IndexName): string {
    return `${this.config.indexPrefix}_${suffix}`;
  }

  /**
   * Build the set of field keys that may appear in filters / sort / fields for
   * the targeted index(es). Includes each top-level mapping property plus any
   * declared sub-fields (e.g. `firstName` and `firstName.keyword`). When several
   * indices are targeted, the union of their fields is allowed.
   */
  private allowedFieldKeys(indexSuffixes: IndexName[]): Set<string> {
    const allowed = new Set<string>();
    for (const suffix of indexSuffixes) {
      const properties = INDEX_MAPPINGS[suffix]?.properties ?? {};
      for (const [fieldName, definition] of Object.entries(properties)) {
        allowed.add(fieldName);
        const subFields = (definition as { fields?: Record<string, unknown> }).fields;
        if (subFields) {
          for (const subField of Object.keys(subFields)) {
            allowed.add(`${fieldName}.${subField}`);
          }
        }
      }
    }
    return allowed;
  }

  /** Throw a 400 if a caller-supplied field key is not part of the index mapping. */
  private assertKnownField(field: string, allowed: Set<string>, source: string): void {
    if (!allowed.has(field)) {
      throw new BadRequestException(`Unknown ${source} field "${field}" for the requested index.`);
    }
  }

  /** Guard: returns false and logs a warning if the client is not available. */
  private guardClient(): boolean {
    if (!this.config.enabled) return false;
    if (!this.client) {
      this.logger.warn('Elasticsearch client is not available. Operation skipped.');
      return false;
    }
    return true;
  }

  /** Check if an error is a 404 / not-found from the ES client. */
  private isNotFoundError(error: unknown): boolean {
    if (error && typeof error === 'object' && 'statusCode' in error) {
      return (error as { statusCode: number }).statusCode === 404;
    }
    if (error && typeof error === 'object' && 'meta' in error) {
      const meta = (error as { meta: { statusCode?: number } }).meta;
      return meta?.statusCode === 404;
    }
    return false;
  }
}
