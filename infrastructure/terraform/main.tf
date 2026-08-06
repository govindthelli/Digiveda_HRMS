terraform {
  required_version = ">= 1.6.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }

  # Remote state with locking. State contains secrets/ARNs and MUST NOT live on a
  # developer workstation (CWE-312) and MUST be locked to prevent concurrent-apply
  # corruption. Bucket/table/region are supplied at `terraform init` via -backend-config
  # (see infrastructure/terraform/README.md) so this module stays environment-agnostic.
  backend "s3" {
    key          = "hrms/terraform.tfstate"
    encrypt      = true
    use_lockfile = true
  }
}

provider "aws" {
  region = var.aws_region
}

locals {
  common_tags = {
    Project     = "HRMS"
    Environment = var.environment
    ManagedBy   = "terraform"
  }

  db_identifier          = "hrms-${var.environment}-postgres"
  redis_replication_name = "hrms-${var.environment}-redis"
}

resource "aws_kms_key" "artifacts" {
  description             = "KMS key for HRMS artifact bucket encryption (${var.environment})"
  enable_key_rotation     = true
  deletion_window_in_days = 30
  tags                    = local.common_tags
}

resource "aws_kms_alias" "artifacts" {
  name          = "alias/hrms-${var.environment}-artifacts"
  target_key_id = aws_kms_key.artifacts.key_id
}

resource "aws_kms_key" "application" {
  description             = "KMS key for HRMS application secret envelope encryption (${var.environment})"
  enable_key_rotation     = true
  deletion_window_in_days = 30
  tags                    = local.common_tags
}

resource "aws_kms_alias" "application" {
  name          = "alias/hrms-${var.environment}-application"
  target_key_id = aws_kms_key.application.key_id
}

resource "aws_s3_bucket" "artifacts" {
  bucket = var.artifact_bucket_name
  tags   = local.common_tags
}

resource "aws_s3_bucket_versioning" "artifacts" {
  bucket = aws_s3_bucket.artifacts.id

  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "artifacts" {
  bucket = aws_s3_bucket.artifacts.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm     = "aws:kms"
      kms_master_key_id = aws_kms_key.artifacts.arn
    }
  }
}

resource "aws_db_subnet_group" "hrms" {
  name       = "hrms-${var.environment}-db-subnets"
  subnet_ids = var.private_subnet_ids
  tags       = local.common_tags
}

resource "aws_elasticache_subnet_group" "hrms" {
  name       = "hrms-${var.environment}-cache-subnets"
  subnet_ids = var.private_subnet_ids
}

resource "aws_security_group" "postgres" {
  name        = "hrms-${var.environment}-postgres"
  description = "HRMS PostgreSQL access"
  vpc_id      = var.vpc_id

  ingress {
    from_port   = 5432
    to_port     = 5432
    protocol    = "tcp"
    cidr_blocks = var.allowed_cidr_blocks
  }

  # Managed RDS needs no arbitrary outbound internet access; scope egress to the
  # VPC CIDR so a compromised/misconfigured engine cannot exfiltrate to the
  # internet (CWE-200). (F318)
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = [var.vpc_cidr_block]
  }

  tags = local.common_tags
}

resource "aws_security_group" "redis" {
  name        = "hrms-${var.environment}-redis"
  description = "HRMS Redis access"
  vpc_id      = var.vpc_id

  ingress {
    from_port   = 6379
    to_port     = 6379
    protocol    = "tcp"
    cidr_blocks = var.allowed_cidr_blocks
  }

  # Managed ElastiCache needs no arbitrary outbound internet access; scope egress
  # to the VPC CIDR. (F318)
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = [var.vpc_cidr_block]
  }

  tags = local.common_tags
}

# Security group for the OpenSearch domain (VPC-placed). Allows HTTPS from the
# application/private subnets and scopes egress to the VPC. (F319)
resource "aws_security_group" "opensearch" {
  name        = "hrms-${var.environment}-opensearch"
  description = "HRMS OpenSearch access"
  vpc_id      = var.vpc_id

  ingress {
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = var.allowed_cidr_blocks
  }

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = [var.vpc_cidr_block]
  }

  tags = local.common_tags
}

resource "aws_db_instance" "postgres" {
  identifier                   = local.db_identifier
  engine                       = "postgres"
  engine_version               = var.db_engine_version
  instance_class               = var.db_instance_class
  allocated_storage            = var.db_allocated_storage_gb
  max_allocated_storage        = var.db_max_allocated_storage_gb
  db_name                      = var.db_name
  username                     = var.db_username
  manage_master_user_password  = true
  # Encrypt the managed master-user secret and the storage volume with the
  # dedicated customer-managed KMS key instead of the default AWS-managed keys. (F320)
  master_user_secret_kms_key_id = aws_kms_key.application.arn
  kms_key_id                    = aws_kms_key.application.arn
  db_subnet_group_name         = aws_db_subnet_group.hrms.name
  vpc_security_group_ids       = [aws_security_group.postgres.id]
  backup_retention_period      = var.db_backup_retention_days
  backup_window                = var.db_backup_window
  maintenance_window           = var.db_maintenance_window
  deletion_protection          = true
  multi_az                     = true
  storage_encrypted            = true
  publicly_accessible          = false
  auto_minor_version_upgrade   = true
  apply_immediately            = false
  performance_insights_enabled = true
  skip_final_snapshot          = false
  final_snapshot_identifier    = "${local.db_identifier}-final"

  tags = local.common_tags
}

# ─── OpenSearch (Elasticsearch-compatible) ─────────────────────────────────

data "aws_caller_identity" "current" {}

data "aws_region" "current" {}

locals {
  opensearch_domain_name = "hrms-${var.environment}-search"
  # Construct the domain ARN from identity/region rather than referencing
  # aws_opensearch_domain.search.arn to avoid a self-referential cycle in the
  # access policy.
  opensearch_domain_arn = "arn:aws:es:${data.aws_region.current.name}:${data.aws_caller_identity.current.account_id}:domain/${local.opensearch_domain_name}"
}

# Resource-based access policy. The domain is network-isolated in the private VPC
# (vpc_options below) and authenticated via fine-grained access control, so this
# policy scopes any access to this domain ARN only — closing the "no access_policies"
# gap that left a public-style endpoint reachable. (F319)
data "aws_iam_policy_document" "opensearch" {
  statement {
    sid    = "AllowVpcFgacAccess"
    effect = "Allow"

    principals {
      type        = "AWS"
      identifiers = ["*"]
    }

    actions   = ["es:ESHttp*"]
    resources = ["${local.opensearch_domain_arn}/*"]
  }
}

resource "aws_opensearch_domain" "search" {
  domain_name    = local.opensearch_domain_name
  engine_version = "OpenSearch_2.17"

  cluster_config {
    instance_type          = var.opensearch_instance_type
    instance_count         = var.opensearch_instance_count
    zone_awareness_enabled = var.opensearch_instance_count > 1

    dynamic "zone_awareness_config" {
      for_each = var.opensearch_instance_count > 1 ? [1] : []
      content {
        availability_zone_count = 2
      }
    }
  }

  # Place the domain inside the private VPC so it has no public endpoint. The
  # number of subnets must match the zone-awareness configuration. (F319)
  vpc_options {
    subnet_ids         = var.opensearch_instance_count > 1 ? slice(var.private_subnet_ids, 0, 2) : slice(var.private_subnet_ids, 0, 1)
    security_group_ids = [aws_security_group.opensearch.id]
  }

  access_policies = data.aws_iam_policy_document.opensearch.json

  ebs_options {
    ebs_enabled = true
    volume_type = "gp3"
    volume_size = var.opensearch_volume_size
  }

  encrypt_at_rest {
    enabled    = true
    kms_key_id = aws_kms_key.application.arn
  }

  node_to_node_encryption {
    enabled = true
  }

  domain_endpoint_options {
    enforce_https       = true
    tls_security_policy = "Policy-Min-TLS-1-2-PFS-2023-10"
  }

  advanced_security_options {
    enabled                        = true
    internal_user_database_enabled = true

    master_user_options {
      master_user_name     = var.opensearch_master_user
      master_user_password = var.opensearch_master_password
    }
  }

  tags = local.common_tags
}

# ─── Redis ─────────────────────────────────────────────────────────────────

resource "aws_elasticache_replication_group" "redis" {
  replication_group_id       = local.redis_replication_name
  description                = "HRMS Redis replication group (${var.environment})"
  engine                     = "redis"
  engine_version             = var.redis_engine_version
  node_type                  = var.redis_node_type
  port                       = 6379
  parameter_group_name       = "default.redis7"
  subnet_group_name          = aws_elasticache_subnet_group.hrms.name
  security_group_ids         = [aws_security_group.redis.id]
  automatic_failover_enabled = true
  multi_az_enabled           = true
  num_cache_clusters         = 2
  at_rest_encryption_enabled = true
  transit_encryption_enabled = true
  auth_token                 = var.redis_auth_token
  snapshot_retention_limit   = var.redis_snapshot_retention_limit
  apply_immediately          = false

  tags = local.common_tags
}
