-- Las tasas efectivas del cliente ya están en tea y mora_tea.
ALTER TABLE clients
  DROP COLUMN rate_kind,
  DROP COLUMN rate_input,
  DROP COLUMN compounding,
  DROP COLUMN mora_kind,
  DROP COLUMN mora_input,
  DROP COLUMN mora_compounding;

-- Conservar el cronograma y la huella original de cada cotización.
UPDATE purchase_requests
SET quote_snapshot = jsonb_set(
      quote_snapshot, '{terms,rate}',
      (quote_snapshot #> '{terms,rate}') -
        ARRAY['kind','nominal','compounding','moraKind','moraNominal','moraCompounding']
    ),
    review_issue = CASE
      WHEN review_issue LIKE 'Cambió la tasa pactada o su capitalización.%' THEN NULL
      ELSE review_issue
    END
WHERE jsonb_typeof(quote_snapshot #> '{terms,rate}') = 'object';

INSERT INTO schema_migrations(version) VALUES(9);
