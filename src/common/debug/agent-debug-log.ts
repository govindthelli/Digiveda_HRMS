import * as fs from 'fs';
import * as path from 'path';

const DEBUG_INGEST =
  'http://127.0.0.1:7380/ingest/a66c705f-799b-4d76-ba3a-855a905f247c';
const DEBUG_SESSION = '216772';
const DEBUG_LOG_FILE = path.join(process.cwd(), '.cursor', 'debug-216772.log');

/** Best-effort debug telemetry for agent sessions (no secrets / PII). */
export function agentDebugLog(payload: {
  location: string;
  message: string;
  hypothesisId: string;
  data?: Record<string, unknown>;
  runId?: string;
}) {
  const entry = {
    sessionId: DEBUG_SESSION,
    timestamp: Date.now(),
    ...payload,
  };
  // #region agent log
  try {
    fs.mkdirSync(path.dirname(DEBUG_LOG_FILE), { recursive: true });
    fs.appendFileSync(DEBUG_LOG_FILE, `${JSON.stringify(entry)}\n`, 'utf8');
  } catch {
    // ignore file append errors
  }
  void fetch(DEBUG_INGEST, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Debug-Session-Id': DEBUG_SESSION,
    },
    body: JSON.stringify(entry),
  }).catch(() => undefined);
  // #endregion
}