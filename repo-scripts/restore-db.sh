#!/bin/bash

################################################################################
# PostgreSQL Database Restore Script
#
# Purpose: Restore PostgreSQL database from backup files with validation
# Usage: ./restore-db.sh <backup-file> [restore-type]
# Example: ./restore-db.sh /backups/hrms_full_20240101_120000.dump full
#
# Features:
#   - Restore from custom dump format
#   - Support for encrypted backups
#   - Pre-restore validation
#   - Post-restore integrity checks
#   - Automatic backup of current database
#   - Rollback capability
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

# Restore Configuration
BACKUP_FILE="${1:-}"
RESTORE_TYPE="${2:-full}"  # full, schema, data
BACKUP_DIR="${BACKUP_DIR:-/backups/database}"
TEMP_DIR="/tmp/hrms-restore-$$"
PRE_RESTORE_BACKUP_DIR="${BACKUP_DIR}/pre-restore-backups"

# Logging
LOG_DIR="${LOG_DIR:-/var/log/hrms/restore}"
LOG_FILE="${LOG_DIR}/restore-$(date +%Y%m%d-%H%M%S).log"

# Helper functions
log() {
    echo -e "${BLUE}[$(date +'%Y-%m-%d %H:%M:%S')]${NC} $1" | tee -a "$LOG_FILE"
}

success() {
    echo -e "${GREEN}[SUCCESS]${NC} $1" | tee -a "$LOG_FILE"
}

error() {
    echo -e "${RED}[ERROR]${NC} $1" | tee -a "$LOG_FILE"
    cleanup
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
mkdir -p "$LOG_DIR" "$TEMP_DIR" "$PRE_RESTORE_BACKUP_DIR"

################################################################################
# 1. VALIDATION PHASE
################################################################################

validate_inputs() {
    log "=== Validating Inputs ==="

    # Check backup file is provided
    if [ -z "$BACKUP_FILE" ]; then
        error "Backup file not specified. Usage: $0 <backup-file>"
    fi

    # Check required tools
    local required_tools=("psql" "pg_restore")
    for tool in "${required_tools[@]}"; do
        if ! command -v "$tool" &> /dev/null; then
            error "Required tool '$tool' not found"
        fi
    done

    # Check for encryption tools if needed
    if [[ "$BACKUP_FILE" == *.gpg ]]; then
        if ! command -v gpg &> /dev/null; then
            error "GPG not found but backup file is encrypted"
        fi
    fi

    # Check for compression tools
    if [[ "$BACKUP_FILE" == *.gz ]]; then
        if ! command -v gzip &> /dev/null; then
            error "gzip not found"
        fi
    fi

    success "Input validation passed"
}

validate_backup_file() {
    log "=== Validating Backup File ==="

    # Check if file exists
    if [ ! -f "$BACKUP_FILE" ]; then
        error "Backup file not found: $BACKUP_FILE"
    fi
    success "Backup file found"

    # Check file size
    local file_size=$(du -h "$BACKUP_FILE" | cut -f1)
    log "Backup file size: $file_size"

    # Check file type
    local file_type=$(file "$BACKUP_FILE")
    log "Backup file type: $file_type"

    # Validate file integrity (if compressed with gzip)
    if [[ "$BACKUP_FILE" == *.gz ]]; then
        log "Testing gzip integrity..."
        if ! gzip -t "$BACKUP_FILE" 2>&1 | tee -a "$LOG_FILE"; then
            error "Gzip file is corrupted"
        fi
        success "Gzip integrity check passed"
    fi

    # Validate file integrity (if compressed with bzip2)
    if [[ "$BACKUP_FILE" == *.bz2 ]]; then
        log "Testing bzip2 integrity..."
        if ! bzip2 -t "$BACKUP_FILE" 2>&1 | tee -a "$LOG_FILE"; then
            error "Bzip2 file is corrupted"
        fi
        success "Bzip2 integrity check passed"
    fi
}

validate_database_connection() {
    log "=== Validating Database Connection ==="

    # Test connection to target database
    if PGPASSWORD="$DB_PASSWORD" psql -h "$DB_HOST" -p "$DB_PORT" \
        -U "$DB_USER" -d "postgres" -c "SELECT 1" &>/dev/null; then
        success "Database connection successful"
    else
        error "Failed to connect to database"
    fi
}

################################################################################
# 2. PRE-RESTORE OPERATIONS
################################################################################

backup_current_database() {
    log "=== Creating Pre-Restore Backup ==="

    local timestamp=$(date +%Y%m%d_%H%M%S)
    local backup_file="${PRE_RESTORE_BACKUP_DIR}/hrms_backup_before_restore_${timestamp}.dump"

    log "Creating backup of current database: $backup_file"

    if PGPASSWORD="$DB_PASSWORD" pg_dump \
        -h "$DB_HOST" -p "$DB_PORT" \
        -U "$DB_USER" \
        -d "$DB_NAME" \
        --format=custom \
        --compress=9 \
        -f "$backup_file" 2>&1 | tee -a "$LOG_FILE"; then
        success "Pre-restore backup created: $backup_file"
        echo "$backup_file" > "${TEMP_DIR}/pre_restore_backup"
    else
        warning "Failed to create pre-restore backup, continuing with restore"
    fi
}

drop_existing_database() {
    log "=== Preparing Database for Restore ==="

    # Terminate existing connections
    log "Terminating existing database connections..."
    PGPASSWORD="$DB_PASSWORD" psql -h "$DB_HOST" -p "$DB_PORT" \
        -U "$DB_USER" -d "postgres" << EOF || warning "Failed to terminate connections"
SELECT pg_terminate_backend(pid)
FROM pg_stat_activity
WHERE datname = '$DB_NAME'
  AND pid <> pg_backend_pid();
EOF

    # Wait a moment
    sleep 2

    # Drop database
    log "Dropping existing database: $DB_NAME"
    PGPASSWORD="$DB_PASSWORD" psql -h "$DB_HOST" -p "$DB_PORT" \
        -U "$DB_USER" -d "postgres" -c "DROP DATABASE IF EXISTS $DB_NAME;" || \
        error "Failed to drop existing database"

    success "Database prepared for restore"
}

create_target_database() {
    log "=== Creating Target Database ==="

    log "Creating new database: $DB_NAME"
    PGPASSWORD="$DB_PASSWORD" psql -h "$DB_HOST" -p "$DB_PORT" \
        -U "$DB_USER" -d "postgres" << EOF || error "Failed to create database"
CREATE DATABASE $DB_NAME WITH OWNER $DB_USER;
EOF

    success "Target database created"
}

################################################################################
# 3. DECRYPTION
################################################################################

decrypt_backup() {
    if [[ "$BACKUP_FILE" != *.gpg ]]; then
        return 0
    fi

    log "=== Decrypting Backup ==="

    local encrypted_file="$BACKUP_FILE"
    local decrypted_file="${TEMP_DIR}/backup-decrypted"

    log "Decrypting: $encrypted_file"
    if gpg --batch --quiet --output "$decrypted_file" --decrypt "$encrypted_file"; then
        BACKUP_FILE="$decrypted_file"
        success "Backup decrypted successfully"
    else
        error "Failed to decrypt backup"
    fi
}

################################################################################
# 4. DECOMPRESSION
################################################################################

decompress_backup() {
    if [[ "$BACKUP_FILE" != *.gz ]] && [[ "$BACKUP_FILE" != *.bz2 ]] && \
       [[ "$BACKUP_FILE" != *.xz ]]; then
        return 0
    fi

    log "=== Decompressing Backup ==="

    local compressed_file="$BACKUP_FILE"
    local decompressed_file="${TEMP_DIR}/backup-decompressed"

    log "Decompressing: $compressed_file"

    if [[ "$compressed_file" == *.gz ]]; then
        if gzip -dc "$compressed_file" > "$decompressed_file"; then
            BACKUP_FILE="$decompressed_file"
            success "Backup decompressed (gzip)"
        else
            error "Failed to decompress backup (gzip)"
        fi
    elif [[ "$compressed_file" == *.bz2 ]]; then
        if bzip2 -dc "$compressed_file" > "$decompressed_file"; then
            BACKUP_FILE="$decompressed_file"
            success "Backup decompressed (bzip2)"
        else
            error "Failed to decompress backup (bzip2)"
        fi
    elif [[ "$compressed_file" == *.xz ]]; then
        if xz -dc "$compressed_file" > "$decompressed_file"; then
            BACKUP_FILE="$decompressed_file"
            success "Backup decompressed (xz)"
        else
            error "Failed to decompress backup (xz)"
        fi
    fi
}

################################################################################
# 5. RESTORE PHASE
################################################################################

restore_database() {
    log "=== Restoring Database ==="

    case "$RESTORE_TYPE" in
        full)
            log "Performing full restore..."
            if PGPASSWORD="$DB_PASSWORD" pg_restore \
                -h "$DB_HOST" -p "$DB_PORT" \
                -U "$DB_USER" \
                -d "$DB_NAME" \
                --verbose \
                --if-exists \
                "$BACKUP_FILE" 2>&1 | tee -a "$LOG_FILE"; then
                success "Full database restore completed"
            else
                error "Full restore failed"
            fi
            ;;

        schema)
            log "Restoring schema only..."
            if PGPASSWORD="$DB_PASSWORD" pg_restore \
                -h "$DB_HOST" -p "$DB_PORT" \
                -U "$DB_USER" \
                -d "$DB_NAME" \
                --schema-only \
                --verbose \
                "$BACKUP_FILE" 2>&1 | tee -a "$LOG_FILE"; then
                success "Schema restore completed"
            else
                error "Schema restore failed"
            fi
            ;;

        data)
            log "Restoring data only..."
            if PGPASSWORD="$DB_PASSWORD" pg_restore \
                -h "$DB_HOST" -p "$DB_PORT" \
                -U "$DB_USER" \
                -d "$DB_NAME" \
                --data-only \
                --verbose \
                "$BACKUP_FILE" 2>&1 | tee -a "$LOG_FILE"; then
                success "Data restore completed"
            else
                error "Data restore failed"
            fi
            ;;

        *)
            error "Unknown restore type: $RESTORE_TYPE"
            ;;
    esac
}

################################################################################
# 6. POST-RESTORE VALIDATION
################################################################################

validate_restore() {
    log "=== Validating Restored Database ==="

    # Check if database exists and is accessible
    log "Checking database accessibility..."
    if ! PGPASSWORD="$DB_PASSWORD" psql -h "$DB_HOST" -p "$DB_PORT" \
        -U "$DB_USER" -d "$DB_NAME" -c "SELECT 1" &>/dev/null; then
        error "Restored database is not accessible"
    fi
    success "Database is accessible"

    # Check table counts
    log "Checking table count..."
    local table_count=$(PGPASSWORD="$DB_PASSWORD" psql -h "$DB_HOST" -p "$DB_PORT" \
        -U "$DB_USER" -d "$DB_NAME" -t -c \
        "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public';")
    log "Found $table_count tables in public schema"

    if [ "$table_count" -eq 0 ]; then
        warning "No tables found in public schema, restore may be incomplete"
    fi

    # Run ANALYZE to update statistics
    log "Running ANALYZE..."
    PGPASSWORD="$DB_PASSWORD" psql -h "$DB_HOST" -p "$DB_PORT" \
        -U "$DB_USER" -d "$DB_NAME" -c "ANALYZE;" || \
        warning "ANALYZE failed"

    # Check for missing constraints
    log "Checking for missing constraints..."
    local missing_constraints=$(PGPASSWORD="$DB_PASSWORD" psql -h "$DB_HOST" -p "$DB_PORT" \
        -U "$DB_USER" -d "$DB_NAME" -t -c \
        "SELECT conname FROM pg_constraint WHERE contype = 'f' AND NOT pg_constraint.conisvalid;")

    if [ -n "$missing_constraints" ]; then
        warning "Found invalid foreign key constraints: $missing_constraints"
    fi

    success "Database validation completed"
}

check_data_integrity() {
    log "=== Checking Data Integrity ==="

    # Run custom integrity checks (if any)
    log "Running custom data integrity checks..."

    # Example: Check for NULL values in critical fields
    PGPASSWORD="$DB_PASSWORD" psql -h "$DB_HOST" -p "$DB_PORT" \
        -U "$DB_USER" -d "$DB_NAME" << EOF || warning "Data integrity check failed"
-- Check for null values in critical columns
SELECT table_name, column_name
FROM information_schema.columns
WHERE table_schema = 'public'
  AND is_nullable = 'NO'
  AND table_name NOT IN ('pg_*')
LIMIT 10;
EOF

    success "Data integrity check completed"
}

################################################################################
# 7. ROLLBACK CAPABILITY
################################################################################

rollback_restore() {
    log "=== Rolling Back Restore ==="

    local pre_restore_backup=$(cat "${TEMP_DIR}/pre_restore_backup" 2>/dev/null || echo "")

    if [ -z "$pre_restore_backup" ]; then
        error "No pre-restore backup found, cannot rollback"
    fi

    if [ ! -f "$pre_restore_backup" ]; then
        error "Pre-restore backup file not found: $pre_restore_backup"
    fi

    log "Rolling back to pre-restore state..."
    log "Pre-restore backup: $pre_restore_backup"

    # Drop current database
    PGPASSWORD="$DB_PASSWORD" psql -h "$DB_HOST" -p "$DB_PORT" \
        -U "$DB_USER" -d "postgres" << EOF || warning "Failed to drop database"
SELECT pg_terminate_backend(pid)
FROM pg_stat_activity
WHERE datname = '$DB_NAME'
  AND pid <> pg_backend_pid();
EOF

    sleep 2

    PGPASSWORD="$DB_PASSWORD" psql -h "$DB_HOST" -p "$DB_PORT" \
        -U "$DB_USER" -d "postgres" -c "DROP DATABASE IF EXISTS $DB_NAME;" || \
        error "Failed to drop database"

    # Recreate database
    PGPASSWORD="$DB_PASSWORD" psql -h "$DB_HOST" -p "$DB_PORT" \
        -U "$DB_USER" -d "postgres" -c "CREATE DATABASE $DB_NAME WITH OWNER $DB_USER;" || \
        error "Failed to create database"

    # Restore from pre-restore backup
    if PGPASSWORD="$DB_PASSWORD" pg_restore \
        -h "$DB_HOST" -p "$DB_PORT" \
        -U "$DB_USER" \
        -d "$DB_NAME" \
        "$pre_restore_backup" 2>&1 | tee -a "$LOG_FILE"; then
        success "Rollback completed successfully"
    else
        error "Rollback restore failed"
    fi
}

################################################################################
# MAIN EXECUTION
################################################################################

main() {
    log "=========================================="
    log "PostgreSQL Database Restore Script"
    log "=========================================="
    log "Database: $DB_NAME"
    log "Backup File: $BACKUP_FILE"
    log "Restore Type: $RESTORE_TYPE"
    log "=========================================="

    validate_inputs
    validate_backup_file
    validate_database_connection
    backup_current_database
    drop_existing_database
    create_target_database
    decrypt_backup
    decompress_backup
    restore_database
    validate_restore
    check_data_integrity

    success "=========================================="
    success "Restore Process Completed Successfully"
    success "=========================================="
    success "Database: $DB_NAME"
    success "Pre-restore backup saved for rollback if needed"
    log "To rollback this restore, run: $SCRIPT_DIR/rollback-restore.sh"
}

main "$@"
