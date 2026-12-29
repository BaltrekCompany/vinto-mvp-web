"""RPROD-03A: unit authority is exact, fail closed, and independent from historical KG."""
from unittest import TestCase
from unittest.mock import Mock, patch
from app.capture_errors import CaptureValidationError
from app.conversion_material_units import material_units, validate_consumption_units, validate_unit_rows, MATERIALS_SQL


class ConversionMaterialUnitsTests(TestCase):
    def setUp(self):
        self.db = Mock()
        self.db.execute.return_value.fetchall.return_value = [("M-1", "Bobina", "KG"), ("M-2", "Insumo", "UN"), ("M-3", "Líquido", "L")]
        mock = patch("app.conversion_material_units.recipe_codes", return_value={"PRODUCT": frozenset({"M-1", "M-2", "M-3", "M-MISSING"})})
        mock.start(); self.addCleanup(mock.stop)

    def test_only_recipe_and_master_resolve_units(self):
        result = material_units(self.db, "PRODUCT")
        self.assertEqual([x["unit"] for x in result["items"]], ["KG", "UN", "L"])
        self.assertEqual(result["missing_codes"], ["M-MISSING"])
        self.db.execute.assert_called_once_with(MATERIALS_SQL, (["M-1", "M-2", "M-3", "M-MISSING"],))
        self.assertIn("a.is_material", MATERIALS_SQL)
        self.assertIn("u.active", MATERIALS_SQL)
        self.assertIn("ORDER BY version_number DESC LIMIT 1", MATERIALS_SQL)

    def test_no_recipe_never_queries_master(self):
        with self.assertRaises(CaptureValidationError): material_units(self.db, "OTHER")
        self.db.execute.assert_not_called()

    def test_p111_multiple_units_and_no_default(self):
        good = {"_groups":{"bobinas":[{"tipo_material":"M-1","unidad_medida":"KG"},{"tipo_material":"M-2","unidad_medida":"UN"},{"tipo_material":"M-3","unidad_medida":"L"}]}}
        validate_consumption_units(self.db, article_code="PRODUCT", form_code="VINTO-P1-11", values=good)
        for material, unit in (("M-2", "KG"), ("M-2", None), ("M-MISSING", "KG"), ("OUTSIDE", "L")):
            with self.subTest(material=material, unit=unit), self.assertRaises(CaptureValidationError):
                validate_consumption_units(self.db, article_code="PRODUCT", form_code="VINTO-P1-11",
                    values={"_groups":{"bobinas":[{"tipo_material":material,"unidad_medida":unit}]}})

    def test_p113_exact_unit_requires_repreparation_when_changed(self):
        validate_consumption_units(self.db, article_code="PRODUCT", form_code="VINTO-P1-13", values={"tipo_bobina":"M-2","unidad_medida":"UN"})
        for value in ({"tipo_bobina":"M-2","unidad_medida":"KG"}, {"tipo_bobina":"M-2"}, {"tipo_bobina":"M-MISSING","unidad_medida":"KG"}):
            with self.assertRaises(CaptureValidationError):
                validate_consumption_units(self.db, article_code="PRODUCT", form_code="VINTO-P1-13", values=value)

    def test_signed_units_are_checked_independently_of_the_live_master(self):
        values={"tipo_bobina":"M-2","unidad_medida":"UN"}
        validate_unit_rows(form_code="VINTO-P1-13",values=values,units={"M-2":"UN"})
        for units in (None, {}, {"M-2":"KG"}):
            with self.assertRaises(CaptureValidationError):
                validate_unit_rows(form_code="VINTO-P1-13",values=values,units=units)
        with self.assertRaises(CaptureValidationError):
            validate_unit_rows(form_code="VINTO-P1-13",values={"tipo_bobina":{},"unidad_medida":"UN"},units={"M-2":"UN"})

    def test_historical_v4_keeps_kg_contract_without_master_lookup(self):
        from app.p111_recipe_policy import validate_p111_recipe
        from app.p113_recipe_policy import validate_p113_recipe
        for validator, vals in ((validate_p111_recipe,{"_groups":{"bobinas":[{"tipo_material":"M-2"}]}}), (validate_p113_recipe,{"tipo_bobina":"M-2"})):
            db=Mock()
            db.execute.return_value.fetchone.side_effect=[(4,), ("PRODUCT",)]
            with patch(validator.__module__+".recipe_codes",return_value={"PRODUCT":frozenset({"M-2"})}):
                validator(db,form_version_id="v4",article_version_id="article",values=vals)
            self.assertEqual(db.execute.call_count,2)


class OptionalP113V6Tests(TestCase):
    def test_production_only_and_optional_number(self):
        for values in ({"cantidad_jabas": 2}, {"numero_bobina": "B"}, {"observaciones": "note"}):
            validate_unit_rows(form_code="VINTO-P1-13",values=values,units={},form_version=6)
        for values in ({}, {"ingreso_um":"0"}, {"unidad_medida":"UN"}):
            with self.assertRaises(CaptureValidationError):
                validate_unit_rows(form_code="VINTO-P1-13",values=values,units={},form_version=6)
        validate_unit_rows(form_code="VINTO-P1-13",values={"tipo_bobina":"M-2","unidad_medida":"UN","ingreso_um":"2"},units={"M-2":"UN"},form_version=6)
        with self.assertRaises(CaptureValidationError):
            validate_unit_rows(form_code="VINTO-P1-13",values={"cantidad_jabas":2},units={},form_version=5)
