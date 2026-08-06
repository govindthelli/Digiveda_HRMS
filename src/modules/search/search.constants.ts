import type { estypes } from '@elastic/elasticsearch';

/**
 * Elasticsearch index names and mapping definitions for HRMS searchable entities.
 */

/** Default prefix for all HRMS Elasticsearch indices. */
export const DEFAULT_INDEX_PREFIX = 'hrms';

/** Index name suffixes (combined with prefix at runtime). */
export const INDEX_NAMES = {
  EMPLOYEES: 'employees',
  CANDIDATES: 'candidates',
  DOCUMENTS: 'documents',
  KNOWLEDGE_BASE: 'knowledge-base',
  JOB_POSTINGS: 'job-postings',
} as const;

export type IndexName = (typeof INDEX_NAMES)[keyof typeof INDEX_NAMES];

/**
 * Elasticsearch index mappings keyed by index suffix.
 * Each mapping uses explicit field types suitable for full-text and keyword search.
 */
export const INDEX_MAPPINGS: Record<IndexName, estypes.MappingTypeMapping> = {
  [INDEX_NAMES.EMPLOYEES]: {
    properties: {
      id: { type: 'keyword' },
      employeeCode: { type: 'keyword' },
      firstName: { type: 'text', fields: { keyword: { type: 'keyword', ignore_above: 256 } } },
      lastName: { type: 'text', fields: { keyword: { type: 'keyword', ignore_above: 256 } } },
      fullName: { type: 'text', fields: { keyword: { type: 'keyword', ignore_above: 512 } } },
      email: { type: 'keyword' },
      department: { type: 'text', fields: { keyword: { type: 'keyword', ignore_above: 256 } } },
      designation: { type: 'text', fields: { keyword: { type: 'keyword', ignore_above: 256 } } },
      skills: { type: 'text', fields: { keyword: { type: 'keyword', ignore_above: 256 } } },
      location: { type: 'text', fields: { keyword: { type: 'keyword', ignore_above: 256 } } },
      status: { type: 'keyword' },
      companyId: { type: 'keyword' },
      updatedAt: { type: 'date' },
    },
  },
  [INDEX_NAMES.CANDIDATES]: {
    properties: {
      id: { type: 'keyword' },
      firstName: { type: 'text', fields: { keyword: { type: 'keyword', ignore_above: 256 } } },
      lastName: { type: 'text', fields: { keyword: { type: 'keyword', ignore_above: 256 } } },
      fullName: { type: 'text', fields: { keyword: { type: 'keyword', ignore_above: 512 } } },
      email: { type: 'keyword' },
      skills: { type: 'text', fields: { keyword: { type: 'keyword', ignore_above: 256 } } },
      experience: { type: 'float' },
      currentCompany: {
        type: 'text',
        fields: { keyword: { type: 'keyword', ignore_above: 256 } },
      },
      currentTitle: { type: 'text', fields: { keyword: { type: 'keyword', ignore_above: 256 } } },
      status: { type: 'keyword' },
      companyId: { type: 'keyword' },
      updatedAt: { type: 'date' },
    },
  },
  [INDEX_NAMES.DOCUMENTS]: {
    properties: {
      id: { type: 'keyword' },
      title: { type: 'text', fields: { keyword: { type: 'keyword', ignore_above: 512 } } },
      description: { type: 'text' },
      content: { type: 'text' },
      tags: { type: 'keyword' },
      category: { type: 'keyword' },
      companyId: { type: 'keyword' },
      updatedAt: { type: 'date' },
    },
  },
  [INDEX_NAMES.KNOWLEDGE_BASE]: {
    properties: {
      id: { type: 'keyword' },
      title: { type: 'text', fields: { keyword: { type: 'keyword', ignore_above: 512 } } },
      content: { type: 'text' },
      excerpt: { type: 'text' },
      category: { type: 'text', fields: { keyword: { type: 'keyword', ignore_above: 256 } } },
      tags: { type: 'keyword' },
      companyId: { type: 'keyword' },
      updatedAt: { type: 'date' },
    },
  },
  [INDEX_NAMES.JOB_POSTINGS]: {
    properties: {
      id: { type: 'keyword' },
      title: { type: 'text', fields: { keyword: { type: 'keyword', ignore_above: 512 } } },
      description: { type: 'text' },
      skills: { type: 'text', fields: { keyword: { type: 'keyword', ignore_above: 256 } } },
      location: { type: 'text', fields: { keyword: { type: 'keyword', ignore_above: 256 } } },
      department: { type: 'text', fields: { keyword: { type: 'keyword', ignore_above: 256 } } },
      employmentType: { type: 'keyword' },
      status: { type: 'keyword' },
      companyId: { type: 'keyword' },
      updatedAt: { type: 'date' },
    },
  },
};

/** Settings applied to every HRMS index at creation time. */
export const DEFAULT_INDEX_SETTINGS: estypes.IndicesIndexSettings = {
  number_of_shards: 1,
  number_of_replicas: 0,
  analysis: {
    analyzer: {
      hrms_text: {
        type: 'custom',
        tokenizer: 'standard',
        filter: ['lowercase', 'asciifolding', 'hrms_edge_ngram'],
      },
    },
    filter: {
      hrms_edge_ngram: {
        type: 'edge_ngram',
        min_gram: 2,
        max_gram: 20,
      },
    },
  },
};
