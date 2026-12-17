-- P1-32: catalogo reutilizable de insumos quimicos. Solo aditivo.
-- NO crea registros, NO publica formularios, NO modifica P1-31.
CREATE TABLE vinto_master.quality_chemical (
  id uuid PRIMARY KEY,
  code text NOT NULL,
  name text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_by uuid NOT NULL REFERENCES vinto_master."user"(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT quality_chemical_code_clean CHECK
    (code = btrim(code) AND code ~ '^[A-Z0-9][A-Z0-9._-]{0,47}$'),
  CONSTRAINT quality_chemical_name_clean CHECK
    (name = btrim(name) AND char_length(name) BETWEEN 2 AND 180)
);
CREATE UNIQUE INDEX quality_chemical_code_unique
  ON vinto_master.quality_chemical (code);
CREATE INDEX quality_chemical_active_lookup
  ON vinto_master.quality_chemical (active, code);
-- La API solo puede agregar y consultar. No hay DELETE ni UPDATE operativo.
-- Solo se concede si el rol fue provisto externamente, como en 0036.
DO $grant$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='vinto_app') THEN
    GRANT SELECT, INSERT ON vinto_master.quality_chemical TO vinto_app;
  END IF;
END
$grant$;
