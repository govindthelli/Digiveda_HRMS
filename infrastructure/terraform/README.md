# Terraform baseline

This Terraform stack now provisions the minimum production data-plane needed to avoid single-node database and cache deployments:

- S3 artifact bucket with versioning and encryption
- Multi-AZ Amazon RDS PostgreSQL
- Multi-AZ Amazon ElastiCache Redis replication group
- VPC-placed Amazon OpenSearch domain (private endpoint, fine-grained access control, restrictive resource policy)
- Subnet groups and security groups for the managed services (egress scoped to the VPC CIDR)

## Required variables

Create `terraform.tfvars` with values appropriate for your VPC:

```hcl
artifact_bucket_name  = "hrms-artifacts-your-org-prod"
aws_region            = "ap-south-1"
environment           = "production"
vpc_id                = "vpc-1234567890abcdef0"
vpc_cidr_block        = "10.20.0.0/16"
private_subnet_ids    = ["subnet-aaa", "subnet-bbb", "subnet-ccc"]
# Scope to the specific application/private-subnet CIDRs (e.g. the EKS node
# subnets) — NOT a broad 10.0.0.0/8, which exposes the data stores to the entire
# private range.
allowed_cidr_blocks   = ["10.20.10.0/24", "10.20.11.0/24"]
db_username           = "hrms_app"
redis_auth_token      = "replace-me-with-32-plus-chars"
```

`vpc_cidr_block` scopes managed data-service egress to the VPC instead of
`0.0.0.0/0` (RDS, ElastiCache, and OpenSearch require no outbound internet
access).

## Usage

```bash
terraform init
terraform plan
terraform apply
```

## Production notes

- RDS now uses `manage_master_user_password = true`, so Terraform never stores the master password in plain input variables. Read the generated secret from the `postgres_master_user_secret_arn` output and grant the runtime permission to retrieve it from AWS Secrets Manager.
- Use the Terraform outputs to populate `DATABASE_URL`, `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD`, `ENCRYPTION_KMS_KEY_ID`, and `AWS_REGION` in the deployment secrets.
- Set `ENCRYPTION_PROVIDER=aws-kms` in production so new integration secrets use KMS-backed envelope encryption instead of local symmetric keys.
- Keep `use_self_hosted_data_services=false` in the production GitHub Actions workflow so Kubernetes does not create the single-node fallback Postgres/Redis manifests under `infrastructure/kubernetes/non-production/`.
- RDS automated backups and Redis snapshots are enabled by default. Configure your retention windows in `terraform.tfvars` as needed.
