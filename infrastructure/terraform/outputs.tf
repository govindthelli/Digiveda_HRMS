output "artifact_bucket_id" {
  description = "ID of the artifact bucket"
  value       = aws_s3_bucket.artifacts.id
}

output "artifact_bucket_arn" {
  description = "ARN of the artifact bucket"
  value       = aws_s3_bucket.artifacts.arn
}

output "artifact_kms_key_arn" {
  description = "ARN of the KMS key used for artifact bucket encryption"
  value       = aws_kms_key.artifacts.arn
}

output "application_kms_key_arn" {
  description = "ARN of the KMS key used for application envelope encryption"
  value       = aws_kms_key.application.arn
}

output "application_kms_key_alias" {
  description = "Alias of the KMS key used for application envelope encryption"
  value       = aws_kms_alias.application.name
}

output "postgres_endpoint" {
  description = "Managed PostgreSQL endpoint"
  value       = aws_db_instance.postgres.address
}

output "postgres_port" {
  description = "Managed PostgreSQL port"
  value       = aws_db_instance.postgres.port
}

output "postgres_master_user_secret_arn" {
  description = "Secrets Manager ARN for the AWS-managed PostgreSQL master credential"
  value       = aws_db_instance.postgres.master_user_secret[0].secret_arn
}

output "redis_primary_endpoint" {
  description = "Managed Redis primary endpoint"
  value       = aws_elasticache_replication_group.redis.primary_endpoint_address
}

output "redis_reader_endpoint" {
  description = "Managed Redis reader endpoint"
  value       = aws_elasticache_replication_group.redis.reader_endpoint_address
}
