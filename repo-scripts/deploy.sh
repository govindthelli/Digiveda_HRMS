#!/bin/bash

################################################################################
# HRMS Kubernetes Deployment Script
#
# Usage:
#   ./deploy.sh [staging|production] [immutable-image-tag]
#
# Required environment variables:
#   DATABASE_URL, HRMS_APP_HOST, HRMS_API_HOST,
#   HRMS_APP_BASE_URL, HRMS_WEB_URL, HRMS_API_URL,
#   HRMS_OTEL_EXPORTER_OTLP_ENDPOINT,
#   HRMS_CORS_ORIGINS, HRMS_EMAIL_FROM_ADDRESS
#
#   When USE_EXTERNAL_SECRETS=true:
#     HRMS_EXTERNAL_SECRET_STORE_NAME,
#     HRMS_API_SECRET_REF,
#     HRMS_POSTGRES_SECRET_REF,
#     HRMS_REDIS_SECRET_REF,
#     HRMS_POSTGRES_BACKUP_SECRET_REF
#
#   When USE_EXTERNAL_SECRETS=false:
#     JWT_SECRET, JWT_REFRESH_SECRET, JWT_RESET_SECRET,
#     COOKIE_SECRET, REDIS_PASSWORD, FILE_UPLOAD_LOCAL_SIGNING_SECRET,
#     MONITORING_ENDPOINT_TOKEN,
#     FILE_UPLOAD_S3_ACCESS_KEY_ID, FILE_UPLOAD_S3_SECRET_ACCESS_KEY,
#     FILE_UPLOAD_S3_BUCKET, AWS_REGION, AWS_ACCESS_KEY_ID,
#     AWS_SECRET_ACCESS_KEY, SMTP_USER, SMTP_PASS
#
# Optional environment variables:
#   REGISTRY, IMAGE_NAME, SKIP_BUILD, USE_SELF_HOSTED_DATA_SERVICES,
#   USE_EXTERNAL_SECRETS, HRMS_EXTERNAL_SECRET_STORE_KIND,
#   POSTGRES_USERNAME, POSTGRES_PASSWORD, POSTGRES_EXPORTER_DSN,
#   REDIS_HOST, REDIS_PORT, OTEL_EXPORTER_OTLP_HEADERS,
#   HEALTH_RETRIES, HEALTH_INTERVAL, DEPLOY_TIMEOUT
################################################################################

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
BACKEND_ROOT="${REPO_ROOT}/backend"
WEB_ROOT="${REPO_ROOT}/frontend/web"
FRONTEND_ROOT="${REPO_ROOT}/frontend"

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

ENVIRONMENT="${1:-staging}"
VERSION="${2:-$(date +%Y%m%d%H%M%S)}"
NAMESPACE="hrms-${ENVIRONMENT}"
REGISTRY="${REGISTRY:-ghcr.io}"
IMAGE_NAME="${IMAGE_NAME:-hrms}"
SKIP_BUILD="${SKIP_BUILD:-false}"
USE_SELF_HOSTED_DATA_SERVICES="${USE_SELF_HOSTED_DATA_SERVICES:-false}"
USE_EXTERNAL_SECRETS="${USE_EXTERNAL_SECRETS:-true}"
HRMS_EXTERNAL_SECRET_STORE_KIND="${HRMS_EXTERNAL_SECRET_STORE_KIND:-ClusterSecretStore}"
ROLLBACK_ON_FAILURE="${ROLLBACK_ON_FAILURE:-true}"
DEPLOY_TIMEOUT="${DEPLOY_TIMEOUT:-900}"
HEALTH_RETRIES="${HEALTH_RETRIES:-30}"
HEALTH_INTERVAL="${HEALTH_INTERVAL:-5}"
LOG_DIR="${LOG_DIR:-./logs}"
RENDER_DIR=""
PRE_MIGRATION_BACKUP_FILE=""
MIGRATIONS_STARTED="false"
MONITORING_CRDS_AVAILABLE="false"

mkdir -p "$LOG_DIR"
LOG_FILE="${LOG_DIR}/deploy-${ENVIRONMENT}-$(date +%Y%m%d-%H%M%S).log"

log() {
  echo -e "${BLUE}[$(date +'%Y-%m-%d %H:%M:%S')]${NC} $1" | tee -a "$LOG_FILE"
}

success() {
  echo -e "${GREEN}[SUCCESS]${NC} $1" | tee -a "$LOG_FILE"
}

warn() {
  echo -e "${YELLOW}[WARN]${NC} $1" | tee -a "$LOG_FILE"
}

fail() {
  echo -e "${RED}[ERROR]${NC} $1" | tee -a "$LOG_FILE"
  exit 1
}

cleanup() {
  if [ -n "$RENDER_DIR" ] && [ -d "$RENDER_DIR" ]; then
    rm -rf "$RENDER_DIR"
  fi
}

rollback_deployment() {
  set +e
  warn "Attempting rollback for deployments in ${NAMESPACE}"
  kubectl rollout undo deployment/hrms-api -n "$NAMESPACE" >/dev/null 2>&1
  kubectl rollout undo deployment/hrms-webhook-worker -n "$NAMESPACE" >/dev/null 2>&1
  kubectl rollout undo deployment/hrms-web -n "$NAMESPACE" >/dev/null 2>&1
  kubectl rollout status deployment/hrms-api -n "$NAMESPACE" --timeout=180s >/dev/null 2>&1
  kubectl rollout status deployment/hrms-webhook-worker -n "$NAMESPACE" --timeout=180s >/dev/null 2>&1
  kubectl rollout status deployment/hrms-web -n "$NAMESPACE" --timeout=180s >/dev/null 2>&1
  set -e
}

parse_database_url() {
  eval "$(python3 - <<'PY'
from urllib.parse import urlparse, unquote
import os
import shlex
url = os.environ.get('DATABASE_URL', '')
parsed = urlparse(url)
if not parsed.scheme or not parsed.hostname or not parsed.path:
    raise SystemExit('Invalid DATABASE_URL for automated backup/restore')
print(f"DB_HOST={shlex.quote(parsed.hostname)}")
print(f"DB_PORT={shlex.quote(str(parsed.port or 5432))}")
print(f"DB_NAME={shlex.quote(parsed.path.lstrip('/'))}")
print(f"DB_USER={shlex.quote(unquote(parsed.username or ''))}")
print(f"DB_PASSWORD={shlex.quote(unquote(parsed.password or ''))}")
PY
)"
}

create_pre_migration_backup() {
  parse_database_url
  log 'Creating pre-migration database backup'
  command -v python3 >/dev/null 2>&1 || fail 'python3 is required for automated backup handling'
  command -v psql >/dev/null 2>&1 || fail 'psql is required for automated backup handling'
  command -v pg_dump >/dev/null 2>&1 || fail 'pg_dump is required for automated backup handling'

  export DB_HOST DB_PORT DB_NAME DB_USER DB_PASSWORD
  export ENABLE_ENCRYPTION=false
  export ENABLE_S3_UPLOAD=false
  export ENABLE_GCS_UPLOAD=false
  export ENABLE_EMAIL=false
  export BACKUP_DIR="${BACKUP_DIR:-${PWD}/backups/database}"
  export LOG_DIR="${LOG_DIR}"

  mkdir -p "$BACKUP_DIR"
  "${SCRIPT_DIR}/backup-db.sh" full 6

  PRE_MIGRATION_BACKUP_FILE="$(ls -1t "$BACKUP_DIR"/hrms_full_*.dump 2>/dev/null | head -n 1)"
  [ -n "$PRE_MIGRATION_BACKUP_FILE" ] || fail 'Unable to determine pre-migration backup artifact'
  success "Pre-migration backup created: ${PRE_MIGRATION_BACKUP_FILE}"
}

restore_database_backup() {
  if [ -z "$PRE_MIGRATION_BACKUP_FILE" ] || [ ! -f "$PRE_MIGRATION_BACKUP_FILE" ]; then
    warn 'Skipping database restore because no pre-migration backup artifact is available'
    return 0
  fi

  parse_database_url
  export DB_HOST DB_PORT DB_NAME DB_USER DB_PASSWORD
  export BACKUP_DIR="${BACKUP_DIR:-${PWD}/backups/database}"
  export LOG_DIR="${LOG_DIR}"

  warn "Restoring database from pre-migration backup: ${PRE_MIGRATION_BACKUP_FILE}"
  "${SCRIPT_DIR}/restore-db.sh" "$PRE_MIGRATION_BACKUP_FILE" full
}

on_error() {
  cleanup
  if [ "$ROLLBACK_ON_FAILURE" = "true" ]; then
    rollback_deployment
    if [ "$MIGRATIONS_STARTED" = "true" ]; then
      restore_database_backup || warn 'Automated database restore failed; manual intervention is required'
    fi
  fi
}

trap cleanup EXIT
trap on_error ERR

escape_sed_replacement() {
  printf '%s' "$1" | sed -e 's/[|&\\]/\\&/g'
}

require_min_secret_length() {
  local name="$1"
  local min_length="$2"
  local value="${!name:-}"
  if [ "${#value}" -lt "$min_length" ]; then
    fail "${name} must be at least ${min_length} characters long"
  fi
}

compute_configmap_checksum() {
  local manifest_path="$1"
  python3 - "$manifest_path" <<'PY'
from pathlib import Path
import hashlib
import re
import sys

contents = Path(sys.argv[1]).read_text(encoding='utf-8')
match = re.search(r'(?ms)^apiVersion:\s*v1\s*\nkind:\s*ConfigMap\b.*?(?=^---\s*$)', contents)
if match is None:
    raise SystemExit('Could not extract ConfigMap document for checksum calculation')
print(hashlib.sha256(match.group(0).encode('utf-8')).hexdigest())
PY
}

monitoring_crds_available() {
  local resources
  resources="$(kubectl api-resources --api-group=monitoring.coreos.com -o name 2>/dev/null || true)"
  printf '%s\n' "$resources" | grep -qx 'servicemonitors' && \
    printf '%s\n' "$resources" | grep -qx 'prometheusrules'
}

external_secrets_crds_available() {
  local resources
  resources="$(kubectl api-resources --api-group=external-secrets.io -o name 2>/dev/null || true)"
  printf '%s\n' "$resources" | grep -qx 'externalsecrets' && {
    printf '%s\n' "$resources" | grep -qx 'clustersecretstores' || \
      printf '%s\n' "$resources" | grep -qx 'secretstores'
  }
}

validate_environment() {
  log 'Validating deployment inputs'

  if [[ ! "$ENVIRONMENT" =~ ^(staging|production)$ ]]; then
    fail "Invalid environment: ${ENVIRONMENT}. Use staging or production."
  fi

  if [ "$ENVIRONMENT" = 'production' ] && [ "$USE_SELF_HOSTED_DATA_SERVICES" = 'true' ]; then
    fail 'Self-hosted Postgres/Redis is not supported for production deployments'
  fi

  if [ "$ENVIRONMENT" = 'production' ] && [ "$USE_EXTERNAL_SECRETS" != 'true' ]; then
    fail 'Production deployments must use External Secrets Operator-managed runtime secrets'
  fi

  command -v kubectl >/dev/null 2>&1 || fail 'kubectl is required'
  command -v curl >/dev/null 2>&1 || fail 'curl is required'
  command -v python3 >/dev/null 2>&1 || fail 'python3 is required'
  if [ "$SKIP_BUILD" != 'true' ]; then
    command -v docker >/dev/null 2>&1 || fail 'docker is required when SKIP_BUILD=false'
  fi

  files=(
    "${BACKEND_ROOT}/infrastructure/kubernetes/README.md"
    "${BACKEND_ROOT}/infrastructure/kubernetes/api-deployment.yaml"
    "${BACKEND_ROOT}/infrastructure/kubernetes/external-secrets.yaml"
    "${BACKEND_ROOT}/infrastructure/kubernetes/secret-rotation-controller.yaml"
    "${BACKEND_ROOT}/infrastructure/kubernetes/api-observability.yaml"
    "${BACKEND_ROOT}/infrastructure/kubernetes/webhook-worker-deployment.yaml"
    "${BACKEND_ROOT}/infrastructure/kubernetes/web-deployment.yaml"
    "${BACKEND_ROOT}/infrastructure/kubernetes/ingress.yaml"
    "${SCRIPT_DIR}/validate-backward-compatible-migrations.sh"
  )

  for file in "${files[@]}"; do
    [ -f "$file" ] || fail "Missing required file: $file"
  done

  if [ -f "${BACKEND_ROOT}/infrastructure/kubernetes/postgres-statefulset.yaml" ] || [ -f "${BACKEND_ROOT}/infrastructure/kubernetes/redis-deployment.yaml" ]; then
    fail 'Self-hosted Postgres/Redis fallback manifests must live under infrastructure/kubernetes/non-production/'
  fi

  if [ "$USE_SELF_HOSTED_DATA_SERVICES" = 'true' ]; then
    [ -f "${BACKEND_ROOT}/infrastructure/kubernetes/non-production/postgres-statefulset.yaml" ] || fail 'Missing non-production PostgreSQL fallback manifest'
    [ -f "${BACKEND_ROOT}/infrastructure/kubernetes/non-production/redis-deployment.yaml" ] || fail 'Missing non-production Redis fallback manifest'
  fi

  kubectl cluster-info >/dev/null 2>&1 || fail 'Cannot connect to Kubernetes cluster'

  if monitoring_crds_available; then
    MONITORING_CRDS_AVAILABLE="true"
  elif [ "$ENVIRONMENT" = 'production' ]; then
    fail 'Prometheus Operator CRDs (ServiceMonitor and PrometheusRule) are required for production deployments'
  else
    warn 'Prometheus Operator CRDs are not available; skipping ServiceMonitor and PrometheusRule application'
  fi

  if [ "$USE_EXTERNAL_SECRETS" = 'true' ] && ! external_secrets_crds_available; then
    fail 'External Secrets Operator CRDs are required when USE_EXTERNAL_SECRETS=true'
  fi

  required_envs=(
    'DATABASE_URL'
    'HRMS_APP_HOST'
    'HRMS_API_HOST'
    'HRMS_APP_BASE_URL'
    'HRMS_WEB_URL'
    'HRMS_API_URL'
    'HRMS_OTEL_EXPORTER_OTLP_ENDPOINT'
    'HRMS_CORS_ORIGINS'
    'HRMS_EMAIL_FROM_ADDRESS'
  )

  for name in "${required_envs[@]}"; do
    [ -n "${!name:-}" ] || fail "Missing required deployment variable: ${name}"
  done

  if [ "$USE_EXTERNAL_SECRETS" = 'true' ]; then
    external_secret_envs=(
      'HRMS_EXTERNAL_SECRET_STORE_NAME'
      'HRMS_API_SECRET_REF'
      'HRMS_POSTGRES_SECRET_REF'
      'HRMS_REDIS_SECRET_REF'
      'HRMS_POSTGRES_BACKUP_SECRET_REF'
    )

    for name in "${external_secret_envs[@]}"; do
      [ -n "${!name:-}" ] || fail "Missing External Secrets deployment variable: ${name}"
    done
  else
    secret_envs=(
      'JWT_SECRET'
      'JWT_REFRESH_SECRET'
      'JWT_RESET_SECRET'
      'COOKIE_SECRET'
      'MONITORING_ENDPOINT_TOKEN'
      'REDIS_PASSWORD'
      'FILE_UPLOAD_LOCAL_SIGNING_SECRET'
      'FILE_UPLOAD_S3_ACCESS_KEY_ID'
      'FILE_UPLOAD_S3_SECRET_ACCESS_KEY'
      'FILE_UPLOAD_S3_BUCKET'
      'AWS_REGION'
      'AWS_ACCESS_KEY_ID'
      'AWS_SECRET_ACCESS_KEY'
      'SMTP_USER'
      'SMTP_PASS'
    )

    for name in "${secret_envs[@]}"; do
      [ -n "${!name:-}" ] || fail "Missing required deployment variable: ${name}"
    done

    require_min_secret_length 'JWT_SECRET' 32
    require_min_secret_length 'JWT_REFRESH_SECRET' 32
    require_min_secret_length 'JWT_RESET_SECRET' 32
    require_min_secret_length 'COOKIE_SECRET' 32
    require_min_secret_length 'FILE_UPLOAD_LOCAL_SIGNING_SECRET' 32
  fi

  if [ "$USE_SELF_HOSTED_DATA_SERVICES" = 'true' ]; then
    [ -n "${POSTGRES_USERNAME:-}" ] || fail 'Missing POSTGRES_USERNAME when USE_SELF_HOSTED_DATA_SERVICES=true'
    [ -n "${POSTGRES_PASSWORD:-}" ] || fail 'Missing POSTGRES_PASSWORD when USE_SELF_HOSTED_DATA_SERVICES=true'
  fi

  "${SCRIPT_DIR}/validate-backward-compatible-migrations.sh"
  success 'Validation completed'
}

ensure_namespace() {
  log "Ensuring namespace exists: ${NAMESPACE}"
  kubectl create namespace "$NAMESPACE" --dry-run=client -o yaml | kubectl apply -f - >/dev/null
  success 'Namespace is ready'
}

apply_secret() {
  local name="$1"
  shift
  local secret_dir
  secret_dir="$(mktemp -d)"
  local args=()

  for entry in "$@"; do
    local key="${entry%%=*}"
    local value="${entry#*=}"
    printf '%s' "$value" > "${secret_dir}/${key}"
    args+=("--from-file=${key}=${secret_dir}/${key}")
  done

  kubectl create secret generic "$name" "${args[@]}" -n "$NAMESPACE" --dry-run=client -o yaml | kubectl apply -f - >/dev/null
  rm -rf "$secret_dir"
}

ensure_secrets() {
  if [ "$USE_EXTERNAL_SECRETS" = 'true' ]; then
    log 'Skipping direct Kubernetes Secret creation because USE_EXTERNAL_SECRETS=true'
    return 0
  fi

  log 'Ensuring required secrets exist'

  local redis_host="${REDIS_HOST:-}"
  local redis_port="${REDIS_PORT:-}"
  local postgres_exporter_dsn="${POSTGRES_EXPORTER_DSN:-${DATABASE_URL}}"

  if [ "$USE_SELF_HOSTED_DATA_SERVICES" = 'true' ]; then
    [ -n "$redis_host" ] || redis_host='redis'
    [ -n "$redis_port" ] || redis_port='6379'
  fi

  apply_secret hrms-api-secrets \
    "DATABASE_URL=$DATABASE_URL" \
    "JWT_SECRET=$JWT_SECRET" \
    "JWT_REFRESH_SECRET=$JWT_REFRESH_SECRET" \
    "JWT_RESET_SECRET=$JWT_RESET_SECRET" \
    "COOKIE_SECRET=$COOKIE_SECRET" \
    "MONITORING_ENDPOINT_TOKEN=$MONITORING_ENDPOINT_TOKEN" \
    "REDIS_HOST=$redis_host" \
    "REDIS_PORT=$redis_port" \
    "REDIS_PASSWORD=$REDIS_PASSWORD" \
    "SMTP_USER=$SMTP_USER" \
    "SMTP_PASS=$SMTP_PASS" \
    "AWS_REGION=$AWS_REGION" \
    "AWS_ACCESS_KEY_ID=$AWS_ACCESS_KEY_ID" \
    "AWS_SECRET_ACCESS_KEY=$AWS_SECRET_ACCESS_KEY" \
    "FILE_UPLOAD_LOCAL_SIGNING_SECRET=$FILE_UPLOAD_LOCAL_SIGNING_SECRET" \
    "FILE_UPLOAD_S3_ACCESS_KEY_ID=$FILE_UPLOAD_S3_ACCESS_KEY_ID" \
    "FILE_UPLOAD_S3_SECRET_ACCESS_KEY=$FILE_UPLOAD_S3_SECRET_ACCESS_KEY" \
    "FILE_UPLOAD_S3_BUCKET=$FILE_UPLOAD_S3_BUCKET" \
    "OTEL_EXPORTER_OTLP_HEADERS=${OTEL_EXPORTER_OTLP_HEADERS:-}"

  if [ "$USE_SELF_HOSTED_DATA_SERVICES" = 'true' ]; then
    apply_secret postgres-credentials \
      "username=$POSTGRES_USERNAME" \
      "password=$POSTGRES_PASSWORD" \
      "connection-string=$DATABASE_URL"

    apply_secret postgres-exporter-dsn \
      "dsn=$postgres_exporter_dsn"

    apply_secret redis-credentials \
      "password=$REDIS_PASSWORD"
  fi

  success 'Secrets are ready'
}

build_and_push_images() {
  if [ "$SKIP_BUILD" = 'true' ]; then
    warn 'SKIP_BUILD=true, skipping image build and push'
    return 0
  fi

  log 'Building and pushing immutable images'
  for app in api web; do
    local image_tag="${REGISTRY}/${IMAGE_NAME}/hrms-${app}:${VERSION}"
    local dockerfile
    local context
    if [ "$app" = 'api' ]; then
      dockerfile="${BACKEND_ROOT}/Dockerfile"
      context="${BACKEND_ROOT}"
    else
      dockerfile="${WEB_ROOT}/Dockerfile"
      context="${FRONTEND_ROOT}"
    fi
    log "Building image: ${image_tag}"
    docker build -f "$dockerfile" -t "$image_tag" "$context"
    log "Pushing image: ${image_tag}"
    docker push "$image_tag"
  done
  success 'Images built and pushed'
}

render_manifests() {
  log 'Rendering manifests with immutable image tags'
  RENDER_DIR="$(mktemp -d)"
  local api_image="${REGISTRY}/${IMAGE_NAME}/hrms-api:${VERSION}"
  local web_image="${REGISTRY}/${IMAGE_NAME}/hrms-web:${VERSION}"

  render_manifest() {
    local source_file="$1"
    local destination_file="$2"
    sed \
      -e "s|__HRMS_APP_HOST__|$(escape_sed_replacement "$HRMS_APP_HOST")|g" \
      -e "s|__HRMS_API_HOST__|$(escape_sed_replacement "$HRMS_API_HOST")|g" \
      -e "s|__HRMS_APP_BASE_URL__|$(escape_sed_replacement "$HRMS_APP_BASE_URL")|g" \
      -e "s|__HRMS_WEB_URL__|$(escape_sed_replacement "$HRMS_WEB_URL")|g" \
      -e "s|__HRMS_API_URL__|$(escape_sed_replacement "$HRMS_API_URL")|g" \
      -e "s|__HRMS_OTEL_EXPORTER_OTLP_ENDPOINT__|$(escape_sed_replacement "$HRMS_OTEL_EXPORTER_OTLP_ENDPOINT")|g" \
      -e "s|__HRMS_CORS_ORIGINS__|$(escape_sed_replacement "$HRMS_CORS_ORIGINS")|g" \
      -e "s|__HRMS_EMAIL_FROM_ADDRESS__|$(escape_sed_replacement "$HRMS_EMAIL_FROM_ADDRESS")|g" \
      -e "s|__HRMS_API_IMAGE__|$(escape_sed_replacement "$api_image")|g" \
      -e "s|__HRMS_WEB_IMAGE__|$(escape_sed_replacement "$web_image")|g" \
      -e "s|__HRMS_EXTERNAL_SECRET_STORE_KIND__|$(escape_sed_replacement "$HRMS_EXTERNAL_SECRET_STORE_KIND")|g" \
      -e "s|__HRMS_EXTERNAL_SECRET_STORE_NAME__|$(escape_sed_replacement "${HRMS_EXTERNAL_SECRET_STORE_NAME:-}")|g" \
      -e "s|__HRMS_API_SECRET_REF__|$(escape_sed_replacement "${HRMS_API_SECRET_REF:-}")|g" \
      -e "s|__HRMS_POSTGRES_SECRET_REF__|$(escape_sed_replacement "${HRMS_POSTGRES_SECRET_REF:-}")|g" \
      -e "s|__HRMS_REDIS_SECRET_REF__|$(escape_sed_replacement "${HRMS_REDIS_SECRET_REF:-}")|g" \
      -e "s|__HRMS_POSTGRES_BACKUP_SECRET_REF__|$(escape_sed_replacement "${HRMS_POSTGRES_BACKUP_SECRET_REF:-}")|g" \
      "$source_file" > "$destination_file"
  }

  render_manifest "${BACKEND_ROOT}/infrastructure/kubernetes/api-deployment.yaml" "${RENDER_DIR}/api-deployment.yaml"
  render_manifest "${BACKEND_ROOT}/infrastructure/kubernetes/external-secrets.yaml" "${RENDER_DIR}/external-secrets.yaml"
  cp "${BACKEND_ROOT}/infrastructure/kubernetes/api-observability.yaml" "${RENDER_DIR}/api-observability.yaml"
  local api_config_checksum
  api_config_checksum="$(compute_configmap_checksum "${RENDER_DIR}/api-deployment.yaml")"
  sed -i "s|__HRMS_API_CONFIG_CHECKSUM__|$(escape_sed_replacement "$api_config_checksum")|g" "${RENDER_DIR}/api-deployment.yaml"
  render_manifest "${BACKEND_ROOT}/infrastructure/kubernetes/webhook-worker-deployment.yaml" "${RENDER_DIR}/webhook-worker-deployment.yaml"
  render_manifest "${BACKEND_ROOT}/infrastructure/kubernetes/web-deployment.yaml" "${RENDER_DIR}/web-deployment.yaml"
  render_manifest "${BACKEND_ROOT}/infrastructure/kubernetes/ingress.yaml" "${RENDER_DIR}/ingress.yaml"
  success 'Rendered manifests'
}

apply_data_service_manifests() {
  if [ "$USE_SELF_HOSTED_DATA_SERVICES" != 'true' ]; then
    log 'Skipping self-hosted Postgres/Redis manifests; managed services are expected'
    return 0
  fi

  log 'Applying self-hosted data service manifests'
  kubectl apply -n "$NAMESPACE" -f "${BACKEND_ROOT}/infrastructure/kubernetes/non-production/postgres-statefulset.yaml"
  kubectl apply -n "$NAMESPACE" -f "${BACKEND_ROOT}/infrastructure/kubernetes/non-production/redis-deployment.yaml"
  kubectl rollout status statefulset/postgres -n "$NAMESPACE" --timeout="${DEPLOY_TIMEOUT}s"
  kubectl rollout status deployment/redis -n "$NAMESPACE" --timeout="${DEPLOY_TIMEOUT}s"
  success 'Self-hosted data services are ready'
}

apply_external_secret_manifests() {
  if [ "$USE_EXTERNAL_SECRETS" != 'true' ]; then
    log 'Skipping ExternalSecret manifests because USE_EXTERNAL_SECRETS=false'
    return 0
  fi

  log 'Applying ExternalSecret manifests'
  kubectl apply -n "$NAMESPACE" -f "${RENDER_DIR}/external-secrets.yaml"
  kubectl wait --for=condition=Ready externalsecret/hrms-api-secrets-sync -n "$NAMESPACE" --timeout=180s
  kubectl wait --for=condition=Ready externalsecret/postgres-credentials-sync -n "$NAMESPACE" --timeout=180s
  kubectl wait --for=condition=Ready externalsecret/postgres-exporter-dsn-sync -n "$NAMESPACE" --timeout=180s
  kubectl wait --for=condition=Ready externalsecret/redis-credentials-sync -n "$NAMESPACE" --timeout=180s
  kubectl wait --for=condition=Ready externalsecret/postgres-backup-config-sync -n "$NAMESPACE" --timeout=180s
  success 'ExternalSecret resources are ready'
}

apply_secret_rotation_controller() {
  if [ "$USE_EXTERNAL_SECRETS" != 'true' ]; then
    log 'Skipping secret rotation controller because USE_EXTERNAL_SECRETS=false'
    return 0
  fi

  log 'Applying secret rotation controller'
  kubectl apply -n "$NAMESPACE" -f "${BACKEND_ROOT}/infrastructure/kubernetes/secret-rotation-controller.yaml"
  success 'Secret rotation controller is ready'
}

run_migrations() {
  log 'Running database migrations before application rollout'
  create_pre_migration_backup
  MIGRATIONS_STARTED="true"
  local job_name="db-migration-${VERSION//[^a-zA-Z0-9-]/-}"
  local api_image="${REGISTRY}/${IMAGE_NAME}/hrms-api:${VERSION}"

  cat <<EOF | kubectl apply -f -
apiVersion: batch/v1
kind: Job
metadata:
  name: ${job_name}
  namespace: ${NAMESPACE}
spec:
  backoffLimit: 1
  template:
    spec:
      restartPolicy: Never
      containers:
        - name: migration
          image: ${api_image}
          command: ["npm", "run", "db:migrate:prod"]
          env:
            - name: DATABASE_URL
              valueFrom:
                secretKeyRef:
                  name: hrms-api-secrets
                  key: DATABASE_URL
EOF

  kubectl wait --for=condition=complete "job/${job_name}" -n "$NAMESPACE" --timeout="${DEPLOY_TIMEOUT}s"
  success 'Database migrations completed'
}

apply_application_manifests() {
  log 'Applying application manifests after migrations'
  kubectl apply -n "$NAMESPACE" -f "${RENDER_DIR}/api-deployment.yaml"
  kubectl apply -n "$NAMESPACE" -f "${RENDER_DIR}/webhook-worker-deployment.yaml"
  kubectl apply -n "$NAMESPACE" -f "${RENDER_DIR}/web-deployment.yaml"
  kubectl apply -n "$NAMESPACE" -f "${RENDER_DIR}/ingress.yaml"
  if [ "$MONITORING_CRDS_AVAILABLE" = 'true' ]; then
    kubectl apply -n "$NAMESPACE" -f "${RENDER_DIR}/api-observability.yaml"
  else
    warn 'Skipping API observability manifests because Prometheus Operator CRDs are unavailable'
  fi
  success 'Application manifests applied'
}

wait_for_rollout() {
  log 'Waiting for application rollout'
  kubectl rollout status deployment/hrms-api -n "$NAMESPACE" --timeout="${DEPLOY_TIMEOUT}s"
  kubectl rollout status deployment/hrms-webhook-worker -n "$NAMESPACE" --timeout="${DEPLOY_TIMEOUT}s"
  kubectl rollout status deployment/hrms-web -n "$NAMESPACE" --timeout="${DEPLOY_TIMEOUT}s"
  success 'Application rollout completed'
}

health_check() {
  log 'Running API readiness health check'
  kubectl -n "$NAMESPACE" port-forward service/hrms-api 3000:3000 >/tmp/hrms-port-forward.log 2>&1 &
  local pf_pid=$!
  trap 'kill "$pf_pid" >/dev/null 2>&1 || true' RETURN

  for _ in $(seq 1 "$HEALTH_RETRIES"); do
    if curl -sf 'http://127.0.0.1:3000/api/v1/health/ready' >/dev/null 2>&1; then
      success 'Health check passed'
      return 0
    fi
    sleep "$HEALTH_INTERVAL"
  done

  cat /tmp/hrms-port-forward.log || true
  fail "Health check failed after ${HEALTH_RETRIES} attempts"
}

main() {
  log 'Starting deployment'
  log "Environment: ${ENVIRONMENT}"
  log "Namespace: ${NAMESPACE}"
  log "Immutable image tag: ${VERSION}"
  log "Use self-hosted data services: ${USE_SELF_HOSTED_DATA_SERVICES}"
  log "Use External Secrets: ${USE_EXTERNAL_SECRETS}"

  validate_environment
  ensure_namespace
  ensure_secrets
  build_and_push_images
  render_manifests
  apply_external_secret_manifests
  apply_secret_rotation_controller
  apply_data_service_manifests
  run_migrations
  apply_application_manifests
  wait_for_rollout
  health_check

  success 'Deployment completed successfully'
}

main "$@"
