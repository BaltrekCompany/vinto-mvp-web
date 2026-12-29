-- Publish P1-13 v6 without mutating the published historical definitions.
DO $p113v6$
DECLARE
  original record;
  new_id uuid;
  checksum text;
  existing text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM vinto_config.form WHERE code='VINTO-P1-13') THEN
    RAISE NOTICE 'P1-13 v6 requires reference v5; skipping schema-only installation';
    RETURN;
  END IF;
  SELECT fv.* INTO STRICT original
  FROM vinto_config.form_version fv JOIN vinto_config.form f ON f.id=fv.form_id
  WHERE f.code='VINTO-P1-13' AND fv.version_number=5 AND fv.status='published';
  IF original.definition_checksum <> encode(sha256(convert_to(
    'RPROD-03A-V5:VINTO-P1-13:2f44a43b83ed0f0f64ccf0db5cd2bce9d2feb17fce45596c55aebf564c3412b7:BALANCES-UM:20261221','UTF8')),'hex')
    OR EXISTS(SELECT 1 FROM vinto_config.field_group WHERE form_version_id=original.id)
  THEN RAISE EXCEPTION 'P1-13 unexpected v5 definition'; END IF;
  checksum := encode(sha256(convert_to('OFFOP-P113-V6:' || original.definition_checksum || ':OPTIONAL-COIL:20261223','UTF8')),'hex');
  SELECT definition_checksum INTO existing FROM vinto_config.form_version
    WHERE form_id=original.form_id AND version_number=6;
  IF FOUND THEN
     IF existing<>checksum THEN RAISE EXCEPTION 'P1-13 v6 collision'; END IF;
     RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM vinto_config.form_version WHERE form_id=original.form_id AND version_number>5)
  THEN RAISE EXCEPTION 'P1-13 unexpected newer version'; END IF;
  INSERT INTO vinto_config.form_version
    (form_id,version_number,name,area,workflow_id,status,definition_checksum,published_at)
  VALUES(original.form_id,6,original.name,original.area,original.workflow_id,'draft',checksum,NULL)
  RETURNING id INTO new_id;
  INSERT INTO vinto_config.form_version_machine(form_version_id,machine_id)
    SELECT new_id,machine_id FROM vinto_config.form_version_machine WHERE form_version_id=original.id;
  INSERT INTO vinto_config.field_definition
    (form_version_id,field_group_id,legacy_id,key,label,description,value_type,source,required,
     unit_id,classification,proposal,needs_validation,display_order,calculation_rule)
  SELECT new_id,NULL,legacy_id,key,label,description,value_type,source,
    CASE WHEN key IN ('tipo_bobina','numero_bobina','unidad_medida') THEN false ELSE required END,
    unit_id,classification,proposal,needs_validation,display_order,calculation_rule
  FROM vinto_config.field_definition WHERE form_version_id=original.id;
  INSERT INTO vinto_config.field_option(form_version_id,field_definition_id,option_key,label,display_order)
    SELECT new_id,n.id,o.option_key,o.label,o.display_order
    FROM vinto_config.field_option o
    JOIN vinto_config.field_definition old ON old.id=o.field_definition_id
    JOIN vinto_config.field_definition n ON n.form_version_id=new_id AND n.key=old.key
    WHERE o.form_version_id=original.id;
  UPDATE vinto_config.form_version SET status='published',published_at=clock_timestamp() WHERE id=new_id;
END
$p113v6$;
