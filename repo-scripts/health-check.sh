#!/bin/bash

################################################################################
# HRMS Health Check Script
#
# Usage:
#   ./health-check.sh [staging|production]
################################################################################

set -euo pipefail

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

ENVIRONMENT="${1:-production}"
NAMESPACE="hrms-${ENVIRONMENT}"

API_ENDPOINT="${API_ENDPOINT:-http://localhost:3000}"
API_READY_PATH="${API_READY_PATH:-/api/v1/health/ready}"
API_LIVE_PATH="${API_LIVE_PATH:-/api/v1/health/live}"
API_TIMEOUT="${API_TIMEOUT:-10}"

DB_HOST="${DB_HOST:-postgres}"
DB_PORT="${DB_PORT:-5432}"
DB_NAME="${DB_NAME:-hrms}"
DB_USER="${DB_USER:-hrms_user}"
DB_PASSWORD="${DB_PASSWORD:-}"

REDIS_HOST="${REDIS_HOST:-redis}"
REDIS_PORT="${REDIS_PORT:-6379}"
REDIS_PASSWORD="${REDIS_PASSWORD:-}"

DISK_USAGE_THRESHOLD="${DISK_USAGE_THRESHOLD:-85}"
MEMORY_USAGE_THRESHOLD="${MEMORY_USAGE_THRESHOLD:-85}"
CPU_USAGE_THRESHOLD="${CPU_USAGE_THRESHOLD:-80}"

LOG_DIR="${LOG_DIR:-./logs/health-checks}"
mkdir -p "$LOG_DIR"
LOG_FILE="${LOG_DIR}/health-check-$(date +%Y%m%d-%H%M%S).log"
REPORT_FILE="${LOG_DIR}/health-report-$(date +%Y%m%d-%H%M%S).json"

CHECKS_TOTAL=0
CHECKS_PASSED=0
CHECKS_FAILED=0
CHECKS_WARNING=0

log() {
  echo -e "${BLUE}[$(date +'%Y-%m-%d %H:%M:%S')]${NC} $1" | tee -a "$LOG_FILE"
}

pass() {
  echo -e "${GREEN}[PASS]${NC} $1" | tee -a "$LOG_FILE"
  CHECKS_PASSED=$((CHECKS_PASSED + 1))
  CHECKS_TOTAL=$((CHECKS_TOTAL + 1))
}

fail() {
  echo -e "${RED}[FAIL]${NC} $1" | tee -a "$LOG_FILE"
  CHECKS_FAILED=$((CHECKS_FAILED + 1))
  CHECKS_TOTAL=$((CHECKS_TOTAL + 1))
}

warn() {
  echo -e "${YELLOW}[WARN]${NC} $1" | tee -a "$LOG_FILE"
  CHECKS_WARNING=$((CHECKS_WARNING + 1))
  CHECKS_TOTAL=$((CHECKS_TOTAL + 1))
}

check_api_liveness() {
  local url="${API_ENDPOINT}${API_LIVE_PATH}"
  local code

  code=$(curl -s -o /tmp/hrms-api-live.json -w '%{http_code}' --max-time "$API_TIMEOUT" "$url" || true)
  [ -n "$code" ] || code="000"
  if [ "$code" = "200" ]; then
    pass "API liveness endpoint reachable (${url})"
  else
    fail "API liveness endpoint failed (${url}, HTTP ${code})"
  fi

  rm -f /tmp/hrms-api-live.json
}

check_api_readiness() {
  local url="${API_ENDPOINT}${API_READY_PATH}"
  local code

  code=$(curl -s -o /tmp/hrms-api-ready.json -w '%{http_code}' --max-time "$API_TIMEOUT" "$url" || true)
  [ -n "$code" ] || code="000"
  if [ "$code" = "200" ]; then
    pass "API readiness endpoint healthy (${url})"
  elif [ "$code" = "503" ]; then
    fail "API readiness reported degraded (${url}, HTTP 503)"
  else
    fail "API readiness endpoint failed (${url}, HTTP ${code})"
  fi

  rm -f /tmp/hrms-api-ready.json
}

check_database() {
  if ! command -v psql >/dev/null 2>&1; then
    warn "psql not available, skipping database connectivity check"
    return
  fi

  if [ -z "$DB_PASSWORD" ]; then
    warn "DB_PASSWORD is not set, skipping database connectivity check"
    return
  fi

  if PGPASSWORD="$DB_PASSWORD" psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d "$DB_NAME" -tAc "SELECT 1" >/dev/null 2>&1; then
    pass "Database connectivity check passed"
  else
    fail "Database connectivity check failed"
  fi
}

check_redis() {
  if ! command -v redis-cli >/dev/null 2>&1; then
    warn "redis-cli not available, skipping Redis check"
    return
  fi

  local auth_args=()
  if [ -n "$REDIS_PASSWORD" ]; then
    auth_args=("-a" "$REDIS_PASSWORD")
  fi

  if redis-cli -h "$REDIS_HOST" -p "$REDIS_PORT" "${auth_args[@]}" ping >/dev/null 2>&1; then
    pass "Redis connectivity check passed"
  else
    fail "Redis connectivity check failed"
  fi
}

check_disk_space() {
  local usage
  usage=$(df / | awk 'NR==2 {gsub("%", "", $5); print $5}')

  if ! [[ "$usage" =~ ^[0-9]+$ ]]; then
    warn "Unable to parse disk usage value (${usage})"
    return
  fi

  if [ "$usage" -gt 100 ]; then
    warn "Disk usage value is outside expected range (${usage}%), skipping threshold check"
    return
  fi

  if [ "$usage" -ge "$DISK_USAGE_THRESHOLD" ]; then
    fail "Disk usage is critical (${usage}%)"
  elif [ "$usage" -ge 70 ]; then
    warn "Disk usage is high (${usage}%)"
  else
    pass "Disk usage is healthy (${usage}%)"
  fi
}

check_memory() {
  if ! command -v free >/dev/null 2>&1; then
    warn "free command not available, skipping memory check"
    return
  fi

  local usage
  usage=$(free | awk '/Mem:/ {printf("%d", ($3/$2)*100)}')

  if [ "$usage" -ge "$MEMORY_USAGE_THRESHOLD" ]; then
    warn "Memory usage is high (${usage}%)"
  else
    pass "Memory usage is healthy (${usage}%)"
  fi
}

check_cpu() {
  if ! command -v top >/dev/null 2>&1; then
    warn "top command not available, skipping CPU check"
    return
  fi

  local usage
  usage=$(top -bn1 | awk '/Cpu\(s\)/ {gsub(",", "", $8); printf("%d", 100 - $8)}')

  if [ -z "$usage" ]; then
    warn "Unable to parse CPU usage"
    return
  fi

  if [ "$usage" -ge "$CPU_USAGE_THRESHOLD" ]; then
    warn "CPU usage is high (${usage}%)"
  else
    pass "CPU usage is healthy (${usage}%)"
  fi
}

check_kubernetes_rollout() {
  if ! command -v kubectl >/dev/null 2>&1; then
    warn "kubectl not available, skipping Kubernetes deployment checks"
    return
  fi

  if ! kubectl get namespace "$NAMESPACE" >/dev/null 2>&1; then
    warn "Namespace ${NAMESPACE} not found, skipping Kubernetes deployment checks"
    return
  fi

  for deploy in hrms-api hrms-web; do
    if kubectl get deployment "$deploy" -n "$NAMESPACE" >/dev/null 2>&1; then
      ready=$(kubectl get deployment "$deploy" -n "$NAMESPACE" -o jsonpath='{.status.readyReplicas}' 2>/dev/null || echo "0")
      desired=$(kubectl get deployment "$deploy" -n "$NAMESPACE" -o jsonpath='{.spec.replicas}' 2>/dev/null || echo "0")
      ready="${ready:-0}"
      desired="${desired:-0}"

      if [ "$ready" = "$desired" ]; then
        pass "Deployment ${deploy} is ready (${ready}/${desired})"
      else
        warn "Deployment ${deploy} is not fully ready (${ready}/${desired})"
      fi
    else
      warn "Deployment ${deploy} not found in namespace ${NAMESPACE}"
    fi
  done
}

generate_report() {
  local status="HEALTHY"
  if [ "$CHECKS_FAILED" -gt 0 ]; then
    status="UNHEALTHY"
  elif [ "$CHECKS_WARNING" -gt 0 ]; then
    status="DEGRADED"
  fi

  local success_rate=0
  if [ "$CHECKS_TOTAL" -gt 0 ]; then
    success_rate=$(( (CHECKS_PASSED * 100) / CHECKS_TOTAL ))
  fi

  cat > "$REPORT_FILE" <<EOF
{
  "timestamp": "$(date -u +'%Y-%m-%dT%H:%M:%SZ')",
  "environment": "${ENVIRONMENT}",
  "status": "${status}",
  "checks": {
    "total": ${CHECKS_TOTAL},
    "passed": ${CHECKS_PASSED},
    "failed": ${CHECKS_FAILED},
    "warning": ${CHECKS_WARNING}
  },
  "successRatePercent": ${success_rate}
}
EOF

  log "Health report saved to ${REPORT_FILE}"
}

main() {
  log "Starting health checks for ${ENVIRONMENT}"

  check_api_liveness
  check_api_readiness
  check_database
  check_redis
  check_disk_space
  check_memory
  check_cpu
  check_kubernetes_rollout
  generate_report

  log "Health check summary: total=${CHECKS_TOTAL}, passed=${CHECKS_PASSED}, failed=${CHECKS_FAILED}, warning=${CHECKS_WARNING}"

  if [ "$CHECKS_FAILED" -gt 0 ]; then
    exit 2
  fi

  if [ "$CHECKS_WARNING" -gt 0 ]; then
    exit 1
  fi

  exit 0
}

main "$@"
