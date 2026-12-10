#!/bin/sh
set -eu

postgres_pid=""
sync_log="/tmp/postgres-password-sync.log"
max_attempts="${POSTGRES_PASSWORD_SYNC_MAX_ATTEMPTS:-90}"
# Role that actually exists in the data directory (hrms_user). POSTGRES_USER may be wrong if
# compose was started with backend/.env exporting POSTGRES_USER=HRMS.
password_sync_role="${POSTGRES_PASSWORD_SYNC_ROLE:-${POSTGRES_USER:-hrms_user}}"
password_sync_db="${POSTGRES_DB:-hrms_db}"
postgres_listen_addresses="${POSTGRES_LISTEN_ADDRESSES:-localhost,postgres}"
postgres_ssl_mode="${POSTGRES_SSL_MODE:-self-signed}"
postgres_ssl_common_name="${POSTGRES_SSL_COMMON_NAME:-postgres}"
postgres_ssl_dir="${POSTGRES_SSL_DIR:-/var/lib/postgresql/tls}"
postgres_ssl_cert_path="${POSTGRES_SSL_CERT_PATH:-$postgres_ssl_dir/server.crt}"
postgres_ssl_key_path="${POSTGRES_SSL_KEY_PATH:-$postgres_ssl_dir/server.key}"
postgres_config_path="/tmp/postgresql.conf"

render_postgres_config() {
  if [ "$postgres_ssl_mode" = "off" ]; then
    cat >"$postgres_config_path" <<EOF
listen_addresses = '$postgres_listen_addresses'
ssl = off
max_connections = 200
shared_buffers = 256MB
effective_cache_size = 512MB
maintenance_work_mem = 128MB
work_mem = 16MB
wal_level = replica
max_wal_senders = 5
EOF
    return
  fi

  mkdir -p "$postgres_ssl_dir"
  if [ ! -f "$postgres_ssl_cert_path" ] || [ ! -f "$postgres_ssl_key_path" ]; then
    openssl req \
      -x509 \
      -nodes \
      -newkey rsa:2048 \
      -keyout "$postgres_ssl_key_path" \
      -out "$postgres_ssl_cert_path" \
      -subj "/CN=$postgres_ssl_common_name" \
      -days 3650 >/dev/null 2>&1
  fi

  chown postgres:postgres "$postgres_ssl_cert_path" "$postgres_ssl_key_path"
  chmod 600 "$postgres_ssl_key_path"

  cat >"$postgres_config_path" <<EOF
listen_addresses = '$postgres_listen_addresses'
ssl = on
ssl_cert_file = '$postgres_ssl_cert_path'
ssl_key_file = '$postgres_ssl_key_path'
max_connections = 200
shared_buffers = 256MB
effective_cache_size = 512MB
maintenance_work_mem = 128MB
work_mem = 16MB
wal_level = replica
max_wal_senders = 5
EOF
}

cleanup() {
  if [ -n "$postgres_pid" ] && kill -0 "$postgres_pid" 2>/dev/null; then
    kill -TERM "$postgres_pid" 2>/dev/null || true
    wait "$postgres_pid" || true
  fi
}

trap cleanup INT TERM

render_postgres_config
docker-entrypoint.sh postgres -c "config_file=$postgres_config_path" &
postgres_pid=$!

attempt=0
while [ "$attempt" -lt "$max_attempts" ]; do
  if psql \
    --username="$password_sync_role" \
    --dbname="$password_sync_db" \
    --set=ON_ERROR_STOP=1 \
    --set=role_name="$password_sync_role" \
    --set=role_password="$POSTGRES_PASSWORD" \
    >"$sync_log" 2>&1 <<'SQL'
SELECT format('ALTER ROLE %I WITH PASSWORD %L', :'role_name', :'role_password') \gexec
SQL
  then
    cat "$sync_log"
    echo "Synchronized password for role '$password_sync_role'."
    wait "$postgres_pid"
    exit 0
  fi

  attempt=$((attempt + 1))
  sleep 1
done

cat "$sync_log" >&2 || true
echo "Failed to synchronize password for role '$password_sync_role' after $max_attempts attempts." >&2
exit 1
