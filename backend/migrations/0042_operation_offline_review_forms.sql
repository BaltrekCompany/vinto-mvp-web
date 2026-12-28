-- Extend only the review form-code allowlists; preserve all prior reviews.
ALTER TABLE vinto_txn.offline_rebobinado_review
  DROP CONSTRAINT offline_rebobinado_review_form_code_check,
  ADD CONSTRAINT offline_rebobinado_review_form_code_check
  CHECK (form_code IN ('VINTO-P1-07','VINTO-P1-10','VINTO-P1-29','VINTO-P1-30'));

ALTER TABLE vinto_txn.offline_bobinas_review
  DROP CONSTRAINT offline_bobinas_review_form_code_check,
  ADD CONSTRAINT offline_bobinas_review_form_code_check
  CHECK (form_code IN ('VINTO-P1-01','VINTO-P1-02','VINTO-P1-03','VINTO-P1-04','VINTO-P1-05','VINTO-P1-06','VINTO-P1-31','VINTO-MP3-01'));
