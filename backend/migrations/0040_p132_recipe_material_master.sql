-- P132-PREFLIGHT-02: restore the 125 missing recipe materials from official
-- lib/vinto/catalogs.ts snapshot. Never overwrite existing master definitions.
-- Additive, transactional, fail-closed on codes/class/unit/description divergence.
-- Prerequisites: reference master and migration 0038 already installed.
DO $p132_recipe_master$
DECLARE
  entry record;
  article_id uuid;
  cls_id uuid;
  unit_id uuid;
  prior record;
  inserted integer := 0;
  matched integer := 0;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM vinto_master.article) THEN
    RAISE NOTICE 'P132: reference master absent; skip materialization until installed; release preflight must check coverage';
    RETURN;
  END IF;
  FOR entry IN SELECT code, description, material_class, unit FROM (VALUES
    ('309100', 'FIELTRO ESTILO DYANVENT II LONGITUD 26.000 x 2.650 M (PM1)', 'CORREAS', 'UN'),
    ('309101', 'FIELTRO PICK-UP PERIMETRO NOMINAL 36.000 MM x 3.100 MM (PM3)', 'CORREAS', 'UN'),
    ('309102', 'FIELTRO ESTILO DYANVENT II LONGITUD 22.060 x 2.650 M (PM1)', 'CORREAS', 'UN'),
    ('309103', 'FIELTRO PICK-UP 35.890 x 3.100 MT (PM3)', 'CORREAS', 'UN'),
    ('309104', 'FIELTRO PICK-UP 22.060 x 2.65 M (PM1)', 'CORREAS', 'UN'),
    ('309105', 'FIELTRO ESTILO DYANVENT II 36.00 x 3.1 M (PM3)', 'CORREAS', 'UN'),
    ('309106', 'FIELTRO ESTILO DYANVENT II LONGITUD 22.45 x 2.65 M (PM1)', 'CORREAS', 'UN'),
    ('309107', 'FIELTRO ESTILO DYANVENT II LONGITUD 22.38 x 2.65 M (PM1)', 'CORREAS', 'UN'),
    ('309109', 'FIELTRO ESTILO DYANVENT ll 35.88 x 3.10 MT (PM3)', 'CORREAS', 'UN'),
    ('309110', 'FIELTRO ESTILO DYANVENT II 22.37 x 2.65 MT (PM1)', 'CORREAS', 'UN'),
    ('309302', 'TELA ESTILO MICROTEX R500 21.70 x 2.60 MT', 'CORREAS', 'UN'),
    ('309303', 'TELA ESTILO MICROTEX XP 21.70 x 2.60 MT (PM1)', 'CORREAS', 'UN'),
    ('309304', 'TELA DE FORMACION PERIMETRO NOMINAL 16.590 MM x 3.000 MM (PM3)', 'CORREAS', 'UN'),
    ('309305', 'TELA FOURDRINIER T-STAR 21.50 x 2.60 MT (PM1)', 'CORREAS', 'UN'),
    ('309306', 'TELA CRESCENT FORMER T-STAR SOFT SP 16.50 x 3.00 MT (PM3)', 'CORREAS', 'UN'),
    ('309307', 'TELA ESTILO MICROTEX XP 16.590 x 3 MT (PM3)', 'CORREAS', 'UN'),
    ('9116', 'BOBINA PAPEL KRAFT DE 145 GRAMOS', 'BOBINA KRAFT', 'KG'),
    ('9120', 'BOBINA SERVILLETA REFILADA', 'BOBINA SERVILLETA', 'KG'),
    ('9123', 'BOBINA SERVILLETA REFILADA DECO', 'BOBINA SERVILLETA', 'KG'),
    ('9126', 'BOBINA SERVILLETA REFILADA FORMATO 42', 'BOBINA SERVILLETA', 'KG'),
    ('9169', 'BOBINAS DE TEST LINER DE GRAMAJE 120 ( G/M2 ) / FORMATO 1070 ( MM )', 'BOBINA KRAFT', 'KG'),
    ('9183', 'M3-BOBINA PH G-14 CR-17%', 'BOBINA BLANCO', 'KG'),
    ('9188', 'BC-BOBINA PAPEL TOALLA G-14 CR-16%', 'BOBINA BLANCO', 'KG'),
    ('9208', 'CELULOSA (Fibra Larga)', 'FIBRA', 'KG'),
    ('9209', 'CELULOSA (Fibra Corta)', 'FIBRA', 'KG'),
    ('9213', 'RECORTE BLANCO PRIMERA', 'FIBRA RECORTE', 'KG'),
    ('9214', 'RECORTE PAPEL TOALLA', 'FIBRA RECORTE', 'KG'),
    ('9215', 'RECORTE HD CELULOSA', 'FIBRA RECORTE', 'KG'),
    ('9216', 'RECORTE TUBETE', 'FIBRA RECORTE', 'KG'),
    ('9218', 'RECORTE REFILADO KRAFT', 'FIBRA RECORTE', 'KG'),
    ('9219', 'RECORTE MARRON DKL', 'FIBRA RECORTE', 'KG'),
    ('9220', 'RECORTE TOALLA MARRON', 'FIBRA RECORTE', 'KG'),
    ('9221', 'RECORTE BLANCO', 'FIBRA RECORTE', 'KG'),
    ('9222', 'CELULOSA RECORTE (Fibra Larga)', 'FIBRA', 'KG'),
    ('94006', 'PEGAMENTO KAPPASIL 255-4906 (LAMINACION LA-1500)', 'PEGAMENTOS', 'KG'),
    ('9401', 'COLETO', 'PEGAMENTOS', 'KG'),
    ('9404', 'RODELAS', 'RODELAS', 'KG'),
    ('9411', 'PEGAMENTO FULLER WB-5966', 'PEGAMENTOS', 'KG'),
    ('9450', 'RODELAS 150 GRAMOS', 'RODELAS', 'KG'),
    ('9453', 'RODELAS KRAFT', 'RODELAS', 'KG'),
    ('9454', 'RODELAS 250 GRAMOS', 'RODELAS', 'KG'),
    ('9455', 'RODELAS 135 GRAMOS', 'RODELAS', 'KG'),
    ('9458', 'RODELAS 150 GR. x 85 MM BLACK', 'RODELAS', 'KG'),
    ('9459', 'RODELAS 135 GR. x 85 MM', 'RODELAS', 'KG'),
    ('9463', 'RODELAS KRAFT 350 GRAMOS x 110 MM', 'RODELAS', 'KG'),
    ('9464', 'RODELAS 135 GR. x 85 MM C/ROSADO', 'RODELAS', 'KG'),
    ('9467', 'RODELAS 135 GR. x 85 MM PERLITA', 'RODELAS', 'KG'),
    ('9468', 'RODELAS 135 GR. x 85 MM CARMIN', 'RODELAS', 'KG'),
    ('9481', 'PEGAMENTO SERSIZE LAM 950 (LA-1500)', 'PEGAMENTOS', 'KG'),
    ('9482', 'PEGAMENTO SERSIZE TR4000 (TRANSFERENCIA)', 'PEGAMENTOS', 'KG'),
    ('9483', 'PEGAMENTO SERSIZE R200 (COLETO)', 'PEGAMENTOS', 'KG'),
    ('9484', 'PEGAMENTO SERSIZE TB200 (TUBETE)', 'PEGAMENTOS', 'KG'),
    ('9485', 'PEGAMENTO PEGAPAPEL P/TUBETE', 'PEGAMENTOS', 'KG'),
    ('9487', 'PEGAMENTO SERSIZE BT 500 (TUBETE)', 'PEGAMENTOS', 'KG'),
    ('9488', 'PEGAMENTO AQUENCE TAK 392A (TRANSFERENCIA)', 'PEGAMENTOS', 'KG'),
    ('9511', 'STRECHT FILM', 'SOBRE EMPAQUES', 'KG'),
    ('9525', 'SERVILLETA PERLA 1*50 (BOBINA)', 'EMPAQUES', 'KG'),
    ('9534', 'PERLITA EXTRA HOJA DOBLE 6 ROLLOS', 'EMPAQUES', 'KG'),
    ('9537', 'PERLITA MEGA HOJA DOBLE 12 ROLLOS', 'EMPAQUES', 'KG'),
    ('9547', 'SERVILLETA PERLITA INSTITUCIONAL 500', 'EMPAQUES', 'KG'),
    ('9549', 'PERLITA ECO HOJA DOBLE 2 ROLLOS', 'EMPAQUES', 'KG'),
    ('9552', 'PERLA ULTA ABSOR MORADO', 'EMPAQUES', 'KG'),
    ('9554', 'SERVILLETA PERLA INSTITUCIONAL 500 (BOBINA)', 'EMPAQUES', 'KG'),
    ('9555', 'PERLITA ECO HOJA DOBLE 4 ROLLOS', 'EMPAQUES', 'KG'),
    ('9556', 'PERLA MULTIUSO TOALLA', 'EMPAQUES', 'KG'),
    ('9560', 'PERLITA SUPER MEGA HOJA DOBLE 6 ROLLOS', 'EMPAQUES', 'KG'),
    ('9561', 'PERLITA SUPER MEGA HOJA DOBLE 12 ROLLOS', 'EMPAQUES', 'KG'),
    ('9563', 'CARMIN HOJA DOBLE 6 ROLLOS', 'EMPAQUES', 'KG'),
    ('9565', 'SERVILLETA PERLITA INSTITUCIONAL 300 (BOLSAS)', 'EMPAQUES', 'KG'),
    ('9566', 'PERLITA MEGA SOFT 12 ROLLOS', 'EMPAQUES', 'KG'),
    ('9567', 'PERLITA MEGA SOFT 6 ROLLOS', 'EMPAQUES', 'KG'),
    ('9568', 'PERLITA PINK EDITION 12 ROLLOS', 'EMPAQUES', 'KG'),
    ('9569', 'PERLITA SUPER MEGA HOJA DOBLE 24 ROLLOS (30 MT)', 'EMPAQUES', 'KG'),
    ('9570', 'SERVILLETA PERLITA INSTITUCIONAL 200 (BOLSAS)', 'EMPAQUES', 'KG'),
    ('9574', 'PERLITA PLUS 12 ROLLOS', 'EMPAQUES', 'KG'),
    ('9575', 'PERLITA PERSONAL CARE', 'EMPAQUES', 'KG'),
    ('9576', 'PERLITA PLUS 6 ROLLOS', 'EMPAQUES', 'KG'),
    ('9577', 'PERLA TOALLA MEGA ABSORB', 'EMPAQUES', 'KG'),
    ('9580', 'SERVILLETA CARMIN 500 (BOLSAS)', 'EMPAQUES', 'KG'),
    ('9581', 'CARMIN HOJA DOBLE 12 ROLLOS', 'EMPAQUES', 'KG'),
    ('9582', 'PERLITA PERSONAL CARE BOPP', 'EMPAQUES', 'KG'),
    ('9585', 'PERLITA ECO PLUS HOJA DOBLE 6 ROLLOS', 'EMPAQUES', 'KG'),
    ('9586', 'PERLITA ECO PLUS HOJA DOBLE 12 ROLLOS', 'EMPAQUES', 'KG'),
    ('9587', 'PERLITA ECO PLUS 9 ROLLOS 860X35MICRAS', 'EMPAQUES', 'KG'),
    ('9588', 'PERLITA ULTRA 12 ROLLOS', 'EMPAQUES', 'KG'),
    ('9589', 'PERLITA PREMIUM 30 MT 12 ROLLOS', 'EMPAQUES', 'KG'),
    ('9590', 'PERLITA PREMIUM 50 MT 12 ROLLOS', 'EMPAQUES', 'KG'),
    ('9591', 'PERLITA ULTRA 6 ROLLOS', 'EMPAQUES', 'KG'),
    ('9594', 'CARMIN HOJA DOBLE CELESTE 6 ROLLOS', 'EMPAQUES', 'KG'),
    ('9595', 'CARMIN HOJA DOBLE CELESTE 12 ROLLOS', 'EMPAQUES', 'KG'),
    ('9596', 'BOBINA PELUSITA 4 ROLLOS', 'EMPAQUES', 'KG'),
    ('9597', 'BOBINA PELUSITA 12 ROLLOS', 'EMPAQUES', 'KG'),
    ('9598', 'CARMIN HOJA DOBLE VERDE 6*8', 'EMPAQUES', 'KG'),
    ('9602', 'AD *20 SS', 'SOBRE EMPAQUES', 'KG'),
    ('9604', 'AD *40 SS', 'SOBRE EMPAQUES', 'KG'),
    ('9623', 'AD SERVILLETA 50', 'SOBRE EMPAQUES', 'KG'),
    ('9624', 'AD SERVILLETA DECO', 'SOBRE EMPAQUES', 'KG'),
    ('9626', 'LAMINA AD *20 SS (ancho) 1300 MM', 'SOBRE EMPAQUES', 'KG'),
    ('9632', 'AD SERVILLETA PERLA 200', 'SOBRE EMPAQUES', 'KG'),
    ('9636', 'LAMINA MEGA  AD *48 SS (ancho) 1640 MM', 'SOBRE EMPAQUES', 'KG'),
    ('9637', 'AD SERVILLETA TECNA', 'SOBRE EMPAQUES', 'KG'),
    ('9643', 'AD* CARMIN', 'SOBRE EMPAQUES', 'KG'),
    ('9645', 'LAMINA AD * 48 (ancho) 1450 MM', 'SOBRE EMPAQUES', 'KG'),
    ('9649', 'AD SERVILLETA 300 CLASIC', 'SOBRE EMPAQUES', 'KG'),
    ('9651', 'BOBINAS IMPRESAS PELUSITA PARA MANIJAS', 'SOBRE EMPAQUES', 'KG'),
    ('9670', 'LAMINA AD * 48 (ancho) 1570 MM', 'SOBRE EMPAQUES', 'KG'),
    ('9672', 'AD*SERVILLETA CARMIN 500', 'SOBRE EMPAQUES', 'KG'),
    ('9673', 'LAMINA AD * 48 (ancho) 1730 MM', 'SOBRE EMPAQUES', 'KG'),
    ('9699', 'BOBINAS IMPRESAS PERLITA PARA MANIJAS', 'SOBRE EMPAQUES', 'KG'),
    ('9733', 'ACEITE (GRADO A) HIDRAHULICO ISO 46', 'ACEITES', 'KG'),
    ('9912', 'TINTA FLEXOGRAFICA VERDE 402', 'COLORANTES', 'KG'),
    ('9915', 'BARNIZ FLEXOGRAFICO', 'COLORANTES', 'KG'),
    ('9918', 'TINTA LACTOPLAST VERDE 3402', 'COLORANTES', 'KG'),
    ('9919', 'TINTA FLEXOGRAFICA NEGRO 801', 'COLORANTES', 'KG'),
    ('9927', 'TINTA FLEXOGRAFICA VIOLETA 603', 'COLORANTES', 'KG'),
    ('9928', 'TINTA FLEXOGRAFICA MAGENTA 315', 'COLORANTES', 'KG'),
    ('9929', 'TINTA LACTOPLAST AZUL 519', 'COLORANTES', 'KG'),
    ('9952', 'ETIQUETAS ADHESIVAS PARA CLINEX HR19562', 'OTROS INSUMOS', 'KG'),
    ('9991', 'CAJA CARTON 519 x 344 x 190 PERLITA', 'OTROS INSUMOS', 'UN'),
    ('BC-1229-210', 'BC-REFILADO SERVILLETA G-19 CR-14% F-210 MM', 'BOBINA SERVILLETA', 'KG'),
    ('BC-1232-230', 'BC-REFILADO SERVILLETA G-21 CR-8% F-230 MM', 'BOBINA SERVILLETA', 'KG'),
    ('BC-1607', 'BC-BOBINA TOALLA ECOLOGICO G-34 CR-25% R-540640', 'BOBINA TOALLA', 'KG'),
    ('BC-1611', 'BC-BOBINA TOALLA ECOLOGICO G-21 CR-25% R-540640', 'BOBINA TOALLA', 'KG'),
    ('M1-1468', 'M1-BOBINA TOALLA G-30 CR-15% R-540640', 'BOBINA TOALLA', 'KG'),
    ('M3-3003', 'M3-BOBINA PH G-15 CR-15% R-9010', 'BOBINA BLANCO', 'KG')
  ) AS official(code, description, material_class, unit)
  LOOP
    INSERT INTO vinto_master.material_class (code, name)
    VALUES (replace(entry.material_class, ' ', '_'), entry.material_class)
    ON CONFLICT (code) DO NOTHING;
    SELECT id INTO cls_id FROM vinto_master.material_class
    WHERE code=replace(entry.material_class, ' ', '_') AND name=entry.material_class;
    IF cls_id IS NULL THEN
      RAISE EXCEPTION 'P132: material class mismatch for %', entry.material_class;
    END IF;
    INSERT INTO vinto_master.unit(code,label)
    VALUES (entry.unit,entry.unit) ON CONFLICT (code) DO NOTHING;
    SELECT id INTO unit_id FROM vinto_master.unit WHERE code=entry.unit AND active;
    IF unit_id IS NULL THEN
      RAISE EXCEPTION 'P132: material unit % unavailable',entry.unit;
    END IF;
    SELECT a.id,a.is_material,a.is_product,a.active,v.description,
           v.material_class_id,v.unit_id
      INTO prior
    FROM vinto_master.article a
    LEFT JOIN LATERAL (
      SELECT av.description,av.material_class_id,av.unit_id
      FROM vinto_master.article_version av
      WHERE av.article_id=a.id ORDER BY av.version_number DESC LIMIT 1
    ) v ON true WHERE a.code=entry.code;
    IF FOUND THEN
      IF prior.is_material IS DISTINCT FROM true OR
         prior.is_product IS DISTINCT FROM false OR
         prior.active IS DISTINCT FROM true OR
         prior.description IS DISTINCT FROM entry.description OR
         prior.material_class_id IS DISTINCT FROM cls_id OR
         prior.unit_id IS DISTINCT FROM unit_id THEN
        RAISE EXCEPTION 'P132: existing material % conflicts with official recipe master',entry.code;
      END IF;
      matched:=matched+1;
    ELSE
      article_id:=gen_random_uuid();
      INSERT INTO vinto_master.article(id,code,is_product,is_material,active)
      VALUES (article_id,entry.code,false,true,true);
      INSERT INTO vinto_master.article_version
        (id,article_id,version_number,description,unit_id,material_class_id)
      VALUES (gen_random_uuid(),article_id,1,entry.description,unit_id,cls_id);
      inserted:=inserted+1;
    END IF;
  END LOOP;
  IF inserted + matched <> 125 THEN
    RAISE EXCEPTION 'P132: expected 125 official recipe materials; processed %',inserted+matched;
  END IF;
  RAISE NOTICE 'P132 recipe materials: % inserted, % previously matched',inserted,matched;
END
$p132_recipe_master$;
