ALTER TABLE purchase_requests
  DROP CONSTRAINT purchase_requests_status_check,
  ALTER COLUMN status TYPE varchar(12),
  ADD COLUMN counteroffer_fingerprint char(64),
  ADD COLUMN counteroffer_snapshot jsonb,
  ADD CONSTRAINT purchase_requests_status_check CHECK (
    status IN ('PENDIENTE','CONTRAOFERTA','APROBADA','RECHAZADA','CANCELADA')
  ),
  ADD CONSTRAINT purchase_requests_counteroffer_check CHECK (
    (counteroffer_fingerprint IS NULL) = (counteroffer_snapshot IS NULL)
    AND (status <> 'CONTRAOFERTA' OR counteroffer_snapshot IS NOT NULL)
  );

INSERT INTO schema_migrations(version) VALUES(11);
