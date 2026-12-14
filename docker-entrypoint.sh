#!/bin/sh
 
set -eu
 
get_clamav_signature_max_age_hours() {
  max_age_hours="${FILE_UPLOAD_CLAMAV_SIGNATURE_MAX_AGE_HOURS:-}"
  if [ -z "$max_age_hours" ]; then
    echo "ERROR: FILE_UPLOAD_CLAMAV_SIGNATURE_MAX_AGE_HOURS must be set when FILE_UPLOAD_ENABLE_VIRUS_SCAN=true." >&2
    return 1
  fi
 
  if ! printf '%s' "$max_age_hours" | grep -Eq '^[0-9]+([.][0-9]+)?$'; then
    echo "ERROR: FILE_UPLOAD_CLAMAV_SIGNATURE_MAX_AGE_HOURS must be a positive number." >&2
    return 1
  fi
 
  if ! awk "BEGIN { exit !($max_age_hours > 0) }"; then
    echo "ERROR: FILE_UPLOAD_CLAMAV_SIGNATURE_MAX_AGE_HOURS must be greater than 0." >&2
    return 1
  fi
 
  printf '%s' "$max_age_hours"
}
 
validate_clamav_signature_freshness() {
  max_age_hours="$(get_clamav_signature_max_age_hours)" || return 1
 
  if ! command -v clamscan >/dev/null 2>&1; then
    echo "ERROR: FILE_UPLOAD_ENABLE_VIRUS_SCAN=true but clamscan is unavailable in the runtime image." >&2
    return 1
  fi
 
  version_line="$(clamscan --version 2>&1 | sed -n '1p')"
  if [ -z "$version_line" ]; then
    echo "ERROR: clamscan returned an empty version response." >&2
    return 1
  fi
 
  signature_date="$(printf '%s\n' "$version_line" | awk -F/ 'NF >= 3 {print $3}')"
  if [ -z "$signature_date" ]; then
    echo "ERROR: Unable to determine ClamAV signature freshness from version output: $version_line" >&2
    return 1
  fi
 
  parsed_dt="$(printf '%s\n' "$signature_date" | awk 'BEGIN { m["Jan"]="01"; m["Feb"]="02"; m["Mar"]="03"; m["Apr"]="04"; m["May"]="05"; m["Jun"]="06"; m["Jul"]="07"; m["Aug"]="08"; m["Sep"]="09"; m["Oct"]="10"; m["Nov"]="11"; m["Dec"]="12"; } { mon = m[$2]; day = ($3 + 0 < 10 ? "0" ($3 + 0) : $3); printf "%s-%s-%s %s\n", $5, mon, day, $4; }')"; signature_epoch="$(date -u -d "$parsed_dt" +%s 2>/dev/null || true)"
  if [ -z "$signature_epoch" ]; then
    echo "ERROR: Unable to parse ClamAV signature publish date from version output: $version_line" >&2
    return 1
  fi
 
  current_epoch="$(date -u +%s)"
  age_seconds=$((current_epoch - signature_epoch))
  if [ "$age_seconds" -lt 0 ]; then
    age_seconds=0
  fi
 
  max_age_seconds="$(awk "BEGIN { printf \"%.0f\", $max_age_hours * 3600 }")"
  age_hours="$(awk "BEGIN { printf \"%.2f\", $age_seconds / 3600 }")"
 
  if [ "$age_seconds" -gt "$max_age_seconds" ]; then
    echo "ERROR: ClamAV signatures are stale: ${age_hours}h old (max ${max_age_hours}h; version output: $version_line)" >&2
    return 1
  fi
 
  echo "ClamAV signature freshness verified: ${age_hours}h old (max ${max_age_hours}h)." >&2
}
 
refresh_clamav_signatures() {
  if [ "${FILE_UPLOAD_ENABLE_VIRUS_SCAN:-false}" != "true" ]; then
    return 0
  fi
 
  if ! command -v freshclam >/dev/null 2>&1; then
    echo "ERROR: FILE_UPLOAD_ENABLE_VIRUS_SCAN=true but freshclam is unavailable in the runtime image." >&2
    return 1
  fi
 
  echo "Refreshing ClamAV signatures before startup..."
  freshclam_config="$(mktemp)"
  trap 'rm -f "$freshclam_config"' EXIT INT TERM
  sed '/^UpdateLogFile[[:space:]]/d; /^NotifyClamd[[:space:]]/d' /etc/clamav/freshclam.conf > "$freshclam_config"
 
  if ! freshclam --stdout --config-file="$freshclam_config"; then
    echo "WARN: ClamAV signature refresh failed during container startup; validating the currently installed database before continuing." >&2
  fi
 
  rm -f "$freshclam_config"
  trap - EXIT INT TERM
 
  validate_clamav_signature_freshness
}
 
refresh_clamav_signatures
 
exec "$@"
