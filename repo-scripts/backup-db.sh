#!/bin/bash

################################################################################
# PostgreSQL Database Backup Script
#
# Purpose: Create automated backups of PostgreSQL database with compression,
#          encryption, and cloud storage upload
# Usage: ./backup-db.sh [backup-type] [compression-level]
# Example: ./backup-db.sh full 9
#
# Features:
#   - Timestamp-based backup files
#   - Compression (gzip, bzip2)
#   - Optional encryption (GPG)
#   - S3/GCS upload support
#   - Retention policy enforcement
#   - Email notifications
#   - Database consistency checks
################################################################################

set -euo pipefail

# Color codes
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

# Configuration
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"

# Database Configuration
DB_HOST="${DB_HOST:-localhost}"
DB_PORT="${DB_PORT:-5432}"
DB_NAME="${DB_NAME:-hrms}"
DB_USER="${DB_USER:-hrms_user}"
DB_PASSWORD="${DB_PASSWORD:-}"
BACKUP_NAMESPACE="${BACKUP_NAMESPACE:-hrms-production}"

# Backup Configuration
BACKUP_DIR="${BACKUP_DIR:-/backups/database}"
BACKUP_TYPE="${1:-full}"  # full, incremental, schema
COMPRESSION_TYPE="${COMPRESSION_TYPE:-gzip}"  # gzip, bzip2, xz
COMPRESSION_LEVEL="${2:-6}"  # 1-9
ENABLE_ENCRYPTION="${ENABLE_ENCRYPTION:-true}"
GPG_KEY_ID="${GPG_KEY_ID:-}"

# Cloud Storage Configuration
ENABLE_S3_UPLOAD="${ENABLE_S3_UPLOAD:-true}"
S3_BUCKET="${S3_BUCKET:-hrms-backups}"
S3_REGION="${S3_REGION:-us-east-1}"
S3_STORAGE_CLASS="${S3_STORAGE_CLASS:-STANDARD_IA}"

ENABLE_GCS_UPLOAD="${ENABLE_GCS_UPLOAD:-false}"
GCS_BUCKET="${GCS_BUCKET:-hrms-backups}"
GCS_PROJECT_ID="${GCS_PROJECT_ID:-}"

# Retention Configuration
BACKUP_RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-30}"
MONTHLY_RETENTION_DAYS="${MONTHLY_RETENTION_DAYS:-365}"
ENABLE_ARCHIVE="${ENABLE_ARCHIVE:-true}"

# Notification Configuration
ENABLE_EMAIL="${ENABLE_EMAIL:-false}"
EMAIL_TO="${EMAIL_TO:-}"
EMAIL_FROM="${EMAIL_FROM:-}"
SMTP_HOST="${SMTP_HOST:-smtp.gmail.com}"
SMTP_PORT="${SMTP_PORT:-587}"
SMTP_USERNAME="${SMTP_USERNAME:-}"
SMTP_PASSWORD="${SMTP_PASSWORD:-}"

# Logging
LOG_DIR="${LOG_DIR:-/var/log/hrms/backups}"
LOG_FILE="${LOG_DIR}/backup-$(date +%Y%m%d).log"

# Temporary files
TEMP_DIR="/tmp/hrms-backup-$$"

# Helper functions
log() {
    echo -e "${BLUE}[$(date +'%Y-%m-%d %H:%M:%S')]${NC} $1" | tee -a "$LOG_FILE"
}

success() {
    echo -e "${GREEN}[SUCCESS]${NC} $1" | tee -a "$LOG_FILE"
}

error() {
    echo -e "${RED}[ERROR]${NC} $1" | tee -a "$LOG_FILE"
    send_notification "FAILED" "$1"
    exit 1
}

warning() {
    echo -e "${YELLOW}[WARNING]${NC} $1" | tee -a "$LOG_FILE"
}

# Cleanup on exit
cleanup() {
    if [ -d "$TEMP_DIR" ]; then
        rm -rf "$TEMP_DIR"
    fi
}

trap cleanup EXIT

# Setup
mkdir -p "$BACKUP_DIR" "$LOG_DIR" "$TEMP_DIR"

################################################################################
# 1. PRE-BACKUP VALIDATION
################################################################################

validate_environment() {
    log "=== Validating Environment ==="

    # Check required tools
    local required_tools=("psql" "pg_dump")
    for tool in "${required_tools[@]}"; do
        if ! command -v "$tool" &> /dev/null; then
            error "Required tool '$tool' not found"
        fi
    done

    # Check optional tools
    if [ "$COMPRESSION_TYPE" = "gzip" ] && ! command -v gzip &> /dev/null; then
        error "gzip not found"
    fi
    if [ "$COMPRESSION_TYPE" = "bzip2" ] && ! command -v bzip2 &> /dev/null; then
        error "bzip2 not found"
    fi
    if [ "$COMPRESSION_TYPE" = "xz" ] && ! command -v xz &> /dev/null; then
        error "xz not found"
    fi

    if [ "$ENABLE_ENCRYPTION" = "true" ]; then
        if ! command -v gpg &> /dev/null; then
            error "GPG not found but encryption is enabled"
        fi
        if [ -z "$GPG_KEY_ID" ]; then
            warning "GPG_KEY_ID not set, encryption will be skipped"
            ENABLE_ENCRYPTION="false"
        fi
    fi

    if [ "$ENABLE_S3_UPLOAD" = "true" ]; then
        if ! command -v aws &> /dev/null; then
            error "AWS CLI not found but S3 upload is enabled"
        fi
    fi

    if [ "$ENABLE_GCS_UPLOAD" = "true" ]; then
        if ! command -v gsutil &> /dev/null; then
            error "gsutil not found but GCS upload is enabled"
        fi
    fi

    if [ "$ENABLE_EMAIL" = "true" ]; then
        if ! command -v mail &> /dev/null; then
            error "mail command not found but email notifications are enabled"
        fi
        if [ -z "$EMAIL_TO" ] || [ -z "$EMAIL_FROM" ]; then
            error "EMAIL_TO and EMAIL_FROM must be set when email notifications are enabled"
        fi
    fi

    # Test database connection
    log "Testing database connection..."
    if PGPASSWORD="$DB_PASSWORD" psql -h "$DB_HOST" -p "$DB_PORT" \
        -U "$DB_USER" -d "$DB_NAME" -c "SELECT 1" &>/dev/null; then
        success "Database connection successful"
    else
        error "Failed to connect to database"
    fi
}

################################################################################
# 2. CONSISTENCY CHECK
################################################################################

check_database_consistency() {
    log "=== Checking Database Consistency ==="

    # Run ANALYZE to update statistics
    log "Running ANALYZE..."
    PGPASSWORD="$DB_PASSWORD" psql -h "$DB_HOST" -p "$DB_PORT" \
        -U "$DB_USER" -d "$DB_NAME" -c "ANALYZE;" || \
        warning "ANALYZE failed but continuing with backup"

    # Check for invalid indexes
    log "Checking for invalid indexes..."
    local invalid_indexes=$(PGPASSWORD="$DB_PASSWORD" psql -h "$DB_HOST" -p "$DB_PORT" \
        -U "$DB_USER" -d "$DB_NAME" -t -c \
        "SELECT schemaname, indexname FROM pg_indexes
         WHERE indexdef LIKE '%INVALID%';")

    if [ -n "$invalid_indexes" ]; then
        warning "Found invalid indexes: $invalid_indexes"
    fi

    success "Database consistency check completed"
}

################################################################################
# 3. BACKUP CREATION
################################################################################

create_backup() {
    log "=== Creating $BACKUP_TYPE Backup ==="

    local timestamp=$(date +%Y%m%d_%H%M%S)
    local backup_file="${BACKUP_DIR}/hrms_${BACKUP_TYPE}_${timestamp}"
    local backup_size=0

    case "$BACKUP_TYPE" in
        full)
            log "Creating full database backup..."
            if PGPASSWORD="$DB_PASSWORD" pg_dump \
                -h "$DB_HOST" -p "$DB_PORT" \
                -U "$DB_USER" \
                -d "$DB_NAME" \
                --format=custom \
                --compress=9 \
                --verbose \
                --progress \
                -f "${backup_file}.dump" 2>&1 | tee -a "$LOG_FILE"; then
                success "Full backup created: ${backup_file}.dump"
            else
                error "Failed to create full backup"
            fi
            ;;

        schema)
            log "Creating schema-only backup..."
            if PGPASSWORD="$DB_PASSWORD" pg_dump \
                -h "$DB_HOST" -p "$DB_PORT" \
                -U "$DB_USER" \
                -d "$DB_NAME" \
                --schema-only \
                --verbose \
                -f "${backup_file}.sql" 2>&1 | tee -a "$LOG_FILE"; then
                success "Schema backup created: ${backup_file}.sql"
            else
                error "Failed to create schema backup"
            fi
            ;;

        incremental)
            log "Creating incremental backup (WAL archive)..."
            # This would typically use pg_basebackup or WAL archiving
            warning "Incremental backup not yet implemented, creating full backup instead"
            create_backup_full
            ;;

        *)
            error "Unknown backup type: $BACKUP_TYPE"
            ;;
    esac

    # Get backup file size
    if [ -f "${backup_file}.dump" ]; then
        backup_size=$(du -h "${backup_file}.dump" | cut -f1)
        echo "${backup_file}.dump" > "${TEMP_DIR}/backup_file"
    elif [ -f "${backup_file}.sql" ]; then
        backup_size=$(du -h "${backup_file}.sql" | cut -f1)
        echo "${backup_file}.sql" > "${TEMP_DIR}/backup_file"
    fi

    log "Backup file size: $backup_size"
}

################################################################################
# 4. COMPRESSION
################################################################################

compress_backup() {
    log "=== Compressing Backup ==="

    local backup_file=$(cat "${TEMP_DIR}/backup_file")

    if [ ! -f "$backup_file" ]; then
        warning "Backup file not found, skipping compression"
        return 0
    fi

    case "$COMPRESSION_TYPE" in
        gzip)
            log "Compressing with gzip (level: $COMPRESSION_LEVEL)..."
            if gzip -"$COMPRESSION_LEVEL" -v "$backup_file" 2>&1 | tee -a "$LOG_FILE"; then
                echo "${backup_file}.gz" > "${TEMP_DIR}/backup_file"
                success "Backup compressed with gzip"
            else
                error "Failed to compress backup with gzip"
            fi
            ;;

        bzip2)
            log "Compressing with bzip2 (level: $COMPRESSION_LEVEL)..."
            if bzip2 -"$COMPRESSION_LEVEL" -v "$backup_file" 2>&1 | tee -a "$LOG_FILE"; then
                echo "${backup_file}.bz2" > "${TEMP_DIR}/backup_file"
                success "Backup compressed with bzip2"
            else
                error "Failed to compress backup with bzip2"
            fi
            ;;

        xz)
            log "Compressing with xz (level: $COMPRESSION_LEVEL)..."
            if xz -"$COMPRESSION_LEVEL" -v "$backup_file" 2>&1 | tee -a "$LOG_FILE"; then
                echo "${backup_file}.xz" > "${TEMP_DIR}/backup_file"
                success "Backup compressed with xz"
            else
                error "Failed to compress backup with xz"
            fi
            ;;

        none)
            log "Compression disabled"
            ;;

        *)
            error "Unknown compression type: $COMPRESSION_TYPE"
            ;;
    esac
}

################################################################################
# 5. ENCRYPTION
################################################################################

encrypt_backup() {
    if [ "$ENABLE_ENCRYPTION" != "true" ]; then
        return 0
    fi

    log "=== Encrypting Backup ==="

    local backup_file=$(cat "${TEMP_DIR}/backup_file")

    if [ ! -f "$backup_file" ]; then
        warning "Backup file not found, skipping encryption"
        return 0
    fi

    log "Encrypting with GPG key: $GPG_KEY_ID..."
    if gpg --encrypt --recipient "$GPG_KEY_ID" --trust-model always \
        -v "$backup_file" 2>&1 | tee -a "$LOG_FILE"; then
        echo "${backup_file}.gpg" > "${TEMP_DIR}/backup_file"
        rm -f "$backup_file"
        success "Backup encrypted with GPG"
    else
        warning "Failed to encrypt backup, continuing without encryption"
    fi
}

################################################################################
# 6. CLOUD UPLOAD
################################################################################

upload_to_s3() {
    if [ "$ENABLE_S3_UPLOAD" != "true" ]; then
        return 0
    fi

    log "=== Uploading Backup to S3 ==="

    local backup_file=$(cat "${TEMP_DIR}/backup_file")

    if [ ! -f "$backup_file" ]; then
        warning "Backup file not found, skipping S3 upload"
        return 0
    fi

    local s3_key="database-backups/$(basename "$backup_file")"

    log "Uploading to S3: s3://${S3_BUCKET}/${s3_key}"
    if aws s3 cp "$backup_file" "s3://${S3_BUCKET}/${s3_key}" \
        --region "$S3_REGION" \
        --storage-class "$S3_STORAGE_CLASS" \
        --sse AES256 \
        --metadata "backup-date=$(date -u +'%Y-%m-%dT%H:%M:%SZ'),backup-type=$BACKUP_TYPE"; then
        success "Backup uploaded to S3"

        # Enable S3 versioning and lifecycle
        log "Configuring S3 lifecycle policy..."
        aws s3api put-bucket-versioning \
            --bucket "$S3_BUCKET" \
            --versioning-configuration Status=Enabled \
            --region "$S3_REGION" || warning "Failed to enable versioning"

    else
        error "Failed to upload backup to S3"
    fi
}

upload_to_gcs() {
    if [ "$ENABLE_GCS_UPLOAD" != "true" ]; then
        return 0
    fi

    log "=== Uploading Backup to GCS ==="

    local backup_file=$(cat "${TEMP_DIR}/backup_file")

    if [ ! -f "$backup_file" ]; then
        warning "Backup file not found, skipping GCS upload"
        return 0
    fi

    local gcs_path="gs://${GCS_BUCKET}/database-backups/$(basename "$backup_file")"

    log "Uploading to GCS: $gcs_path"
    if gsutil -m cp "$backup_file" "$gcs_path"; then
        success "Backup uploaded to GCS"
    else
        error "Failed to upload backup to GCS"
    fi
}

################################################################################
# 7. RETENTION POLICY
################################################################################

enforce_retention_policy() {
    log "=== Enforcing Retention Policy ==="

    # Remove old local backups
    log "Removing backups older than $BACKUP_RETENTION_DAYS days..."
    find "$BACKUP_DIR" -type f -name "hrms_*.sql*" -o -name "hrms_*.dump*" | \
        while read backup_file; do
            if [ -n "$(find "$backup_file" -mtime +"$BACKUP_RETENTION_DAYS")" ]; then
                log "Removing old backup: $backup_file"
                rm -f "$backup_file"
            fi
        done

    # Archive old backups to S3 Glacier
    if [ "$ENABLE_ARCHIVE" = "true" ] && [ "$ENABLE_S3_UPLOAD" = "true" ]; then
        log "Archiving backups older than 90 days to Glacier..."
        aws s3api put-bucket-lifecycle-configuration \
            --bucket "$S3_BUCKET" \
            --lifecycle-configuration '{
              "Rules": [
                {
                  "Id": "ArchiveOldBackups",
                  "Status": "Enabled",
                  "Prefix": "database-backups/",
                  "Transitions": [
                    {
                      "Days": 90,
                      "StorageClass": "GLACIER"
                    },
                    {
                      "Days": 180,
                      "StorageClass": "DEEP_ARCHIVE"
                    }
                  ],
                  "Expiration": {
                    "Days": 365
                  }
                }
              ]
            }' || warning "Failed to set lifecycle policy"
    fi

    success "Retention policy enforced"
}

################################################################################
# 8. NOTIFICATIONS
################################################################################

send_notification() {
    if [ "$ENABLE_EMAIL" != "true" ]; then
        return 0
    fi

    local status="$1"
    local message="${2:-Backup completed}"
    local backup_file=$(cat "${TEMP_DIR}/backup_file" 2>/dev/null || echo "unknown")
    local backup_size=$(du -h "$backup_file" 2>/dev/null | cut -f1 || echo "unknown")

    local subject="HRMS Database Backup $status - $(date +'%Y-%m-%d %H:%M:%S')"
    local body="Database Backup Report

Status: $status
Time: $(date +'%Y-%m-%d %H:%M:%S')
Database: $DB_NAME
Backup Type: $BACKUP_TYPE
Backup File: $(basename "$backup_file")
Backup Size: $backup_size
Message: $message

--- END ---"

    # Send via mail or curl to mail service
    echo "$body" | mail -r "$EMAIL_FROM" -s "$subject" "$EMAIL_TO"
    success "Email notification sent"
}

################################################################################
# MAIN EXECUTION
################################################################################

main() {
    log "=========================================="
    log "PostgreSQL Database Backup Script"
    log "=========================================="
    log "Database: $DB_NAME"
    log "Backup Type: $BACKUP_TYPE"
    log "Compression: $COMPRESSION_TYPE (Level: $COMPRESSION_LEVEL)"
    log "Encryption: $ENABLE_ENCRYPTION"
    log "S3 Upload: $ENABLE_S3_UPLOAD"
    log "GCS Upload: $ENABLE_GCS_UPLOAD"
    log "Retention: $BACKUP_RETENTION_DAYS days"
    log "=========================================="

    validate_environment
    check_database_consistency
    create_backup
    compress_backup
    encrypt_backup
    upload_to_s3
    upload_to_gcs
    enforce_retention_policy

    send_notification "SUCCESS" "Backup completed successfully"

    success "=========================================="
    success "Backup Process Completed"
    success "=========================================="
    success "Backup file: $(cat "${TEMP_DIR}/backup_file" 2>/dev/null || echo 'unknown')"
}

main "$@"
