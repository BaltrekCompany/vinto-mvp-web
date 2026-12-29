-- P132-V2: keep immutable v1 intact; publish unit-aware capture semantics.
-- Requires reference form v1 to have been imported. Empty schema-only CI setups are no-op.
DO $p132v2$
DECLARE
 original record;
 new_id uuid;
 old_group uuid;
 new_group uuid;
 expected_checksum text := encode(sha256(convert_to('P132-V2:RECIPE-UM:CAUDAL-OPTIONAL:MAX40:20261215','UTF8')),'hex');
 existing text;
BEGIN
 SELECT fv.* INTO original FROM vinto_config.form_version fv
 JOIN vinto_config.form f ON f.id=fv.form_id
 WHERE f.code='VINTO-P1-32' AND fv.version_number=1;
 IF NOT FOUND THEN
    RAISE NOTICE 'P132 v2 requires imported v1; skipping schema-only installation';
    RETURN;
 END IF;
 SELECT definition_checksum INTO existing FROM vinto_config.form_version
 WHERE form_id=original.form_id AND version_number=2;
 IF existing IS NOT NULL THEN
    IF existing <> expected_checksum THEN
       RAISE EXCEPTION 'P132 v2 collision: published definition differs';
    END IF;
    RETURN;
 END IF;
 SELECT id INTO STRICT old_group FROM vinto_config.field_group
 WHERE form_version_id=original.id AND code='quimicos';
 INSERT INTO vinto_config.form_version
  (form_id,version_number,name,area,workflow_id,status,definition_checksum,published_at)
 VALUES (original.form_id,2,'Consumo de materiales e insumos por bobina (UM)','quality',
         original.workflow_id,'draft',expected_checksum,NULL)
 RETURNING id INTO new_id;
 INSERT INTO vinto_config.form_version_machine (form_version_id,machine_id)
 SELECT new_id,machine_id FROM vinto_config.form_version_machine WHERE form_version_id=original.id;
 INSERT INTO vinto_config.field_group
 (form_version_id,code,label,display_order,repeatable,min_rows,max_rows)
 SELECT new_id,code,'Materiales e insumos utilizados',display_order,repeatable,min_rows,40
 FROM vinto_config.field_group WHERE id=old_group RETURNING id INTO new_group;
 INSERT INTO vinto_config.field_definition
 (form_version_id,field_group_id,legacy_id,key,label,description,value_type,source,required,
  unit_id,classification,proposal,needs_validation,display_order,calculation_rule)
 SELECT new_id,
 CASE WHEN field_group_id=old_group THEN new_group ELSE NULL END,
 legacy_id,
 CASE WHEN key='consumo_turno_kg' THEN 'consumo_turno_um' ELSE key END,
 CASE WHEN key='consumo_turno_kg' THEN 'Consumo turno UM' ELSE label END,
 description,value_type,source,
 CASE WHEN key='caudal_ml_min' THEN false ELSE required END,
 unit_id,classification,proposal,needs_validation,display_order,calculation_rule
 FROM vinto_config.field_definition WHERE form_version_id=original.id;
 INSERT INTO vinto_config.field_definition
 (form_version_id,field_group_id,key,label,value_type,source,required,display_order)
 VALUES (new_id,new_group,'unidad_medida','UM','text','manual',true,6);
UPDATE vinto_config.form_version SET status='published', published_at=clock_timestamp() WHERE id=new_id;
END
$p132v2$;
