-- 010: el cronograma empieza con el monto financiado (sin interés antes del primer periodo),
-- todas las ventas son en cuotas y la TEA es única durante todo el crédito.
-- Los créditos calculados con la regla anterior no se convierten aquí: se respaldan y se vuelven a cargar.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM credits WHERE mode <> 'CUOTAS' OR initial_interest <> 0 OR rate_steps <> '[]'::jsonb)
     OR EXISTS (SELECT 1 FROM purchase_requests WHERE mode <> 'CUOTAS') THEN
    RAISE EXCEPTION 'Hay créditos con interés inicial, pago único o tramos de tasa. Respalde la base y vuelva a cargar los datos antes de aplicar 010.';
  END IF;
END $$;

ALTER TABLE credits DROP CONSTRAINT credits_months_check;
ALTER TABLE credits
  DROP COLUMN mode,
  DROP COLUMN rate_steps,
  DROP COLUMN initial_balance,
  DROP COLUMN initial_interest;
ALTER TABLE credits ADD CONSTRAINT credits_months_check CHECK (months BETWEEN 1 AND 5);

ALTER TABLE purchase_requests DROP CONSTRAINT purchase_requests_months_check;
ALTER TABLE purchase_requests DROP COLUMN mode;
ALTER TABLE purchase_requests ADD CONSTRAINT purchase_requests_months_check CHECK (months BETWEEN 1 AND 5);

ALTER TABLE packages DROP COLUMN sale_mode;

INSERT INTO schema_migrations(version) VALUES(10);
