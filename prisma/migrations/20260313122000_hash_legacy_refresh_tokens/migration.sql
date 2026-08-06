CREATE EXTENSION IF NOT EXISTS pgcrypto;

UPDATE public.refresh_tokens
SET token = encode(digest(token, 'sha256'), 'hex')
WHERE token IS NOT NULL
  AND token !~ '^[0-9a-f]{64}$';
