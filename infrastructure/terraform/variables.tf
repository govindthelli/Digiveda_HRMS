variable "aws_region" {
  description = "AWS region for HRMS infrastructure"
  type        = string
  default     = "ap-south-1"
}

variable "environment" {
  description = "Deployment environment"
  type        = string
  default     = "dev"
}

variable "artifact_bucket_name" {
  description = "S3 bucket for build artifacts and exports"
  type        = string
}

variable "vpc_id" {
  description = "VPC that hosts HRMS workloads"
  type        = string
}

variable "private_subnet_ids" {
  description = "Private subnet IDs used by managed data services"
  type        = list(string)
}

variable "allowed_cidr_blocks" {
  description = "CIDR blocks allowed to connect to managed PostgreSQL and Redis. Scope this to the specific application/private-subnet CIDRs (e.g. the EKS node subnets), NOT a broad 10.0.0.0/8."
  type        = list(string)
}

variable "vpc_cidr_block" {
  description = "CIDR block of the VPC hosting HRMS workloads. Used to scope managed data-service egress to the VPC instead of 0.0.0.0/0 (RDS/ElastiCache/OpenSearch need no internet egress)."
  type        = string
}

variable "db_name" {
  description = "Primary HRMS database name"
  type        = string
  default     = "hrms"
}

variable "db_username" {
  description = "Master PostgreSQL username"
  type        = string
  sensitive   = true
}

variable "db_instance_class" {
  description = "RDS instance class"
  type        = string
  default     = "db.t4g.medium"
}

variable "db_engine_version" {
  description = "RDS PostgreSQL engine version"
  type        = string
  default     = "16.3"
}

variable "db_allocated_storage_gb" {
  description = "Initial RDS storage allocation in GiB"
  type        = number
  default     = 100
}

variable "db_max_allocated_storage_gb" {
  description = "Maximum autoscaled RDS storage in GiB"
  type        = number
  default     = 500
}

variable "db_backup_retention_days" {
  description = "Number of automated RDS backup days"
  type        = number
  default     = 14
}

variable "db_backup_window" {
  description = "Preferred RDS backup window in UTC"
  type        = string
  default     = "02:00-03:00"
}

variable "db_maintenance_window" {
  description = "Preferred RDS maintenance window in UTC"
  type        = string
  default     = "sun:03:00-sun:04:00"
}

variable "redis_node_type" {
  description = "ElastiCache node type"
  type        = string
  default     = "cache.t4g.small"
}

variable "redis_engine_version" {
  description = "Redis engine version"
  type        = string
  default     = "7.1"
}

variable "redis_auth_token" {
  description = "Redis AUTH token"
  type        = string
  sensitive   = true
}

variable "redis_snapshot_retention_limit" {
  description = "Number of daily Redis snapshots to retain"
  type        = number
  default     = 7
}

# ─── OpenSearch (Elasticsearch-compatible) ──────────────────────────────────

variable "opensearch_instance_type" {
  description = "OpenSearch instance type"
  type        = string
  default     = "t3.small.search"
}

variable "opensearch_instance_count" {
  description = "Number of OpenSearch data nodes"
  type        = number
  default     = 2
}

variable "opensearch_volume_size" {
  description = "EBS volume size in GiB per OpenSearch node"
  type        = number
  default     = 50
}

variable "opensearch_master_user" {
  description = "OpenSearch master username"
  type        = string
  default     = "hrms_search_admin"
}

variable "opensearch_master_password" {
  description = "OpenSearch master password"
  type        = string
  sensitive   = true
}
