-- FOFF-05 postdeployment corrective: P1-10 immutable technical review receipts.
-- Migration 0034 is already applied in production and must not be edited.
-- A technical review is never an operational capture.
ALTER TABLE vinto_txn.offline_rebobinado_review
  DROP CONSTRAINT offline_rebobinado_review_form_code_check;
ALTER TABLE vinto_txn.offline_rebobinado_review
  ADD CONSTRAINT offline_rebobinado_review_form_code_check
  CHECK (form_code IN ('VINTO-P1-07', 'VINTO-P1-10', 'VINTO-P1-30'));
