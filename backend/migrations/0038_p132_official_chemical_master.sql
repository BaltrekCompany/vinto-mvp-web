-- P132_FIX_01: persistent official chemical master, 51 entries from Data VINTO.
-- Source: lib/vinto/catalogs.ts / MATERIALS, class QUIMICOS.
-- 50 KG and 1 LT (GASOLINA); preserve units, no fabricated conversions.
-- Additive; any code/class/description/unit collision aborts the transaction.
DO $p132_master$
DECLARE
  entry record;
  article_id uuid;
  existing_name text;
  existing_class text;
  existing_unit text;
  existing_material boolean;
  existing_active boolean;
  chem_class_id uuid;
  entry_unit_id uuid;
  inserted integer := 0;
BEGIN
  -- A clean installation starts with schema-only migrations and imports its
  -- reference bundle later. Never materialize a partial master before that
  -- import, because it changes import counts and historical audit baselines.
  -- In VINTO production the reference master is present before 0038.
  IF NOT EXISTS (SELECT 1 FROM vinto_master.article) THEN
    RAISE NOTICE 'P132: reference master absent; skipping initial materialization';
    RETURN;
  END IF;
  INSERT INTO vinto_master.material_class(code,name)
  VALUES ('QUIMICOS','QUIMICOS')
  ON CONFLICT (code) DO NOTHING;
  SELECT id INTO STRICT chem_class_id
    FROM vinto_master.material_class
    WHERE code='QUIMICOS' AND name='QUIMICOS';

  -- Empty PG17 templates have no reference units yet; production has KG. VINTO's official
  -- chemicals master has one LT item (GASOLINA), preserve its real unit.
  INSERT INTO vinto_master.unit(code,label) VALUES ('KG','KG'),('LT','LT')
  ON CONFLICT (code) DO NOTHING;

  FOR entry IN
    SELECT code,name,unit FROM (VALUES
      ('9442', 'ALCALINO P/FIELTRO - PRESSTIGE FB7382', 'KG'),
      ('9356', 'ALCOHOL', 'KG'),
      ('9355', 'ALCOHOL BUEN GUSTO NORMAL', 'KG'),
      ('9358', 'ALMIDON P/PAPEL', 'KG'),
      ('9386', 'CREPETROL - 3910 BB (COATING)', 'KG'),
      ('9304', 'CREPETROL - 3930 (COATING)', 'KG'),
      ('9423', 'CREPETROL M 278 - MONOFOSFATO', 'KG'),
      ('9302', 'DILUYENTE  PARA TINTA FLEXOGRAFICA', 'KG'),
      ('93100', 'FRAGANCIA  FLOWER OF CHAMOMILE', 'KG'),
      ('9444', 'FRAGANCIA ALOE VERA ALERGFREE', 'KG'),
      ('9397', 'FRAGANCIA ENSUEÑO DE BEBE', 'KG'),
      ('9398', 'FRAGANCIA ENSUEÑO DE BEBE ODORBLOCK', 'KG'),
      ('9333', 'GASOLINA', 'LT'),
      ('94502', 'HERCOBOND 6950 (RESISTENCIA EN SECO)', 'KG'),
      ('9400', 'ISOPROPANOL', 'KG'),
      ('9301', 'K-SOFT 3050 RELEASE', 'KG'),
      ('9426', 'KYMENE 777 LXA- RESISTENCIA HUMEDA', 'KG'),
      ('9420', 'KYMENE 920- RESISTENCIA HUMEDA', 'KG'),
      ('9306', 'LIQUIDO DE LIMPIEZA CL (CLORO)', 'KG'),
      ('9439', 'MALTODEXTRINA', 'KG'),
      ('9421', 'PRESTIGE FP 6012 - PASIVADOR FIELTRO', 'KG'),
      ('9378', 'QUIMEX 7807', 'KG'),
      ('9376', 'QUIMIBASE 211', 'KG'),
      ('9364', 'QUIMICLEAN - 1030', 'KG'),
      ('9365', 'QUIMICLEAN - 1035', 'KG'),
      ('9366', 'QUIMICLEAN - 1061', 'KG'),
      ('9362', 'QUIMICLEAN - 1070', 'KG'),
      ('9360', 'QUIMIFIX - 16', 'KG'),
      ('9377', 'QUIMILEASE 8080', 'KG'),
      ('9361', 'QUIMIPEL - 4000', 'KG'),
      ('9327', 'QUIMIZIME B', 'KG'),
      ('9319', 'QUINSOFT TP 7764 (MONOFOSFATO)', 'KG'),
      ('9308', 'R-CHEM 25 RESINA RESISTENCIA HUMEDA', 'KG'),
      ('94492', 'RESISTENCIA EN SECO PCS 120', 'KG'),
      ('9387', 'REZOSOL - 1311 (RELEASE)', 'KG'),
      ('9357', 'REZOSOL - 1318 (RELEASE)', 'KG'),
      ('9314', 'SAL', 'KG'),
      ('9320', 'SODA CAUSTICA', 'KG'),
      ('9313', 'SULFATO DE ALUMINIO', 'KG'),
      ('9312', 'TENSOACTIVO (TERGITOL TM-NP-10)', 'KG'),
      ('9384', 'WET CLEAR 933 (FLOCULANTE)', 'KG'),
      ('94494', 'WET CLEAR 953 (COAGULANTE)', 'KG'),
      ('9385', 'WET CLEAR 958 (COAGULANTE)', 'KG'),
      ('9315', 'WETBOIL 101', 'KG'),
      ('9316', 'WETBOIL 201', 'KG'),
      ('9434', 'WETBOIL 206', 'KG'),
      ('9317', 'WETBOIL 402', 'KG'),
      ('9324', 'WETPAPER BC 701', 'KG'),
      ('9448', 'WETPAPER BC 707', 'KG'),
      ('94495', 'XELOREX B2000', 'KG'),
      ('9422', 'ZENIX FP 6301 - PASIVADOR TELA', 'KG')
    ) AS official(code,name,unit)
  LOOP
    SELECT id INTO entry_unit_id FROM vinto_master.unit
    WHERE code=entry.unit AND active=true;
    IF entry_unit_id IS NULL THEN
      RAISE EXCEPTION 'P132: required material unit % missing', entry.unit;
    END IF;
    article_id := NULL;
    SELECT a.id,a.is_material,a.active,v.description,cls.code,u.code
      INTO article_id,existing_material,existing_active,existing_name,existing_class,existing_unit
    FROM vinto_master.article a
    LEFT JOIN LATERAL (
      SELECT av.description,av.material_class_id,av.unit_id
      FROM vinto_master.article_version av
      WHERE av.article_id=a.id ORDER BY av.version_number DESC LIMIT 1
    ) v ON true
    LEFT JOIN vinto_master.material_class cls ON cls.id=v.material_class_id
    LEFT JOIN vinto_master.unit u ON u.id=v.unit_id
    WHERE a.code=entry.code;

    IF article_id IS NOT NULL THEN
      IF NOT existing_material OR NOT existing_active OR existing_class IS DISTINCT FROM 'QUIMICOS'
        OR existing_name IS DISTINCT FROM entry.name OR existing_unit IS DISTINCT FROM entry.unit THEN
        RAISE EXCEPTION 'P132: chemical % conflicts with current article master; do not overwrite',entry.code;
      END IF;
    ELSE
      article_id := gen_random_uuid();
      INSERT INTO vinto_master.article(id,code,is_product,is_material,active)
      VALUES (article_id,entry.code,false,true,true);
      INSERT INTO vinto_master.article_version(id,article_id,version_number,description,unit_id,material_class_id)
      VALUES (gen_random_uuid(),article_id,1,entry.name,entry_unit_id,chem_class_id);
      inserted := inserted+1;
    END IF;
  END LOOP;
  IF (SELECT count(*) FROM vinto_master.article a
      JOIN LATERAL (
        SELECT av.material_class_id FROM vinto_master.article_version av
        WHERE av.article_id=a.id ORDER BY av.version_number DESC LIMIT 1
      ) v ON true
      WHERE a.active AND a.is_material AND v.material_class_id=chem_class_id) < 51 THEN
    RAISE EXCEPTION 'P132: official chemical master incomplete';
  END IF;
  RAISE NOTICE 'P132 chemical master: % inserted; 51 source entries verified',inserted;
END;
$p132_master$;
