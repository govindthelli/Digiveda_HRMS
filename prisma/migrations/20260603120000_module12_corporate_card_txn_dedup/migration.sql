-- Module 12 corporate card gap closure:
-- Dedup corporate card transactions by (cardId, externalReference) so re-imports are idempotent.
-- Postgres treats NULL externalReference values as distinct, so transactions without an external
-- reference are never blocked. Idempotent.

CREATE UNIQUE INDEX IF NOT EXISTS "corporate_card_transactions_cardId_externalReference_key"
  ON "corporate_card_transactions"("cardId", "externalReference");
