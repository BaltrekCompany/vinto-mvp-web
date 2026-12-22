-- RPROD-03A: publish immutable v5 definitions from the exact v4 contract.
-- Reference fixture v4 stays unchanged. Schema-only setup before importing
-- reference data is a no-op, as in 0039. Production preflight requires BOTH v4s.
DO $rprod03a$
DECLARE
  form_code_var text;
  original record;
  new_id uuid;
  checksum text;
  existing text;
  old_group uuid;
  new_group uuid;
  unit_order integer;
  present integer;
BEGIN
  SELECT count(*) INTO present FROM vinto_config.form f
  WHERE f.code IN ('VINTO-P1-11','VINTO-P1-13');
  IF present = 0 THEN
    RAISE NOTICE 'RPROD-03A v5 requires reference v4; skipping schema-only installation';
    RETURN;
  END IF;
  IF present <> 2 THEN RAISE EXCEPTION 'RPROD-03A requires both reference forms'; END IF;
  FOREACH form_code_var IN ARRAY ARRAY['VINTO-P1-11','VINTO-P1-13'] LOOP
    SELECT fv.* INTO STRICT original
    FROM vinto_config.form_version fv JOIN vinto_config.form f ON f.id=fv.form_id
    WHERE f.code=form_code_var AND fv.version_number=4 AND fv.status='published';
    IF original.definition_checksum <> (CASE WHEN form_code_var='VINTO-P1-11'
      THEN '918886b3336d09d5bbc43eb2507b7bc032d3035bc9c958005c55dbda0b42b4e6'
      ELSE '2f44a43b83ed0f0f64ccf0db5cd2bce9d2feb17fce45596c55aebf564c3412b7' END)
    THEN RAISE EXCEPTION 'RPROD-03A unexpected v4 definition for %',form_code_var; END IF;
    checksum := encode(sha256(convert_to('RPROD-03A-V5:' || form_code_var || ':' || original.definition_checksum || ':BALANCES-UM:20261221','UTF8')),'hex');
    SELECT definition_checksum INTO existing FROM vinto_config.form_version
      WHERE form_id=original.form_id AND version_number=5;
    IF FOUND THEN
      IF existing<>checksum THEN RAISE EXCEPTION 'RPROD-03A v5 collision for %',form_code_var; END IF;
      CONTINUE;
    END IF;
    IF EXISTS(SELECT 1 FROM vinto_config.form_version WHERE form_id=original.form_id AND version_number>4)
    THEN RAISE EXCEPTION 'RPROD-03A unexpected newer version for %',form_code_var; END IF;
    INSERT INTO vinto_config.form_version
      (form_id,version_number,name,area,workflow_id,status,definition_checksum,published_at)
    VALUES(original.form_id,5,original.name,original.area,original.workflow_id,'draft',checksum,NULL)
    RETURNING id INTO new_id;
    INSERT INTO vinto_config.form_version_machine(form_version_id,machine_id)
      SELECT new_id,machine_id FROM vinto_config.form_version_machine WHERE form_version_id=original.id;
    old_group := NULL; new_group := NULL;
    IF form_code_var='VINTO-P1-11' THEN
      SELECT id INTO STRICT old_group FROM vinto_config.field_group g WHERE form_version_id=original.id AND g.code='bobinas';
      INSERT INTO vinto_config.field_group(form_version_id,code,label,display_order,repeatable,min_rows,max_rows)
        SELECT new_id,g.code,label,display_order,repeatable,min_rows,max_rows
        FROM vinto_config.field_group g WHERE id=old_group RETURNING id INTO new_group;
      unit_order := 7;
    ELSE
      unit_order := 10;
    END IF;
    INSERT INTO vinto_config.field_definition
      (form_version_id,field_group_id,legacy_id,key,label,description,value_type,source,required,
       unit_id,classification,proposal,needs_validation,display_order,calculation_rule)
    SELECT new_id,CASE WHEN field_group_id=old_group THEN new_group ELSE NULL END,legacy_id,
      CASE WHEN key IN ('saldo_inicial_kg','ingreso_kg','saldo_final_kg') THEN replace(key,'_kg','_um') ELSE key END,
      label,description,value_type,source,required,
      CASE WHEN key IN ('saldo_inicial_kg','ingreso_kg','saldo_final_kg') THEN NULL ELSE unit_id END,
      classification,proposal,needs_validation,display_order,calculation_rule
    FROM vinto_config.field_definition WHERE form_version_id=original.id;
    INSERT INTO vinto_config.field_definition
      (form_version_id,field_group_id,key,label,value_type,source,required,display_order)
    VALUES(new_id,new_group,'unidad_medida','UM','text','manual',true,unit_order);
    INSERT INTO vinto_config.field_option(form_version_id,field_definition_id,option_key,label,display_order)
    SELECT new_id,n.id,o.option_key,o.label,o.display_order
    FROM vinto_config.field_option o
    JOIN vinto_config.field_definition old ON old.id=o.field_definition_id
    JOIN vinto_config.field_definition n ON n.form_version_id=new_id AND n.key=old.key
    WHERE o.form_version_id=original.id;
    UPDATE vinto_config.form_version SET status='published',published_at=clock_timestamp() WHERE id=new_id;
  END LOOP;
END
$rprod03a$;

-- A signed v4 offline request that crosses the v5 cut is retained for review,
-- never silently retyped into v5 and never treated as a confirmed capture.
ALTER TABLE vinto_txn.offline_conversion_review
  DROP CONSTRAINT IF EXISTS offline_conversion_review_reason_check;
ALTER TABLE vinto_txn.offline_conversion_review
  ADD CONSTRAINT offline_conversion_review_reason_check
  CHECK (reason IN ('assignment_stale','assignment_not_active','line_not_in_production',
                    'preparation_expired','capture_scope_expired','form_version_changed'));
