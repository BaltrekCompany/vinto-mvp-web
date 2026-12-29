"""P1-32 read-only recipe materials and historical capture validation."""
import unittest
from decimal import Decimal
from uuid import uuid4
from unittest.mock import patch
from app.quality.chemical_catalog import FORM_CODE
from app.capture_errors import CaptureValidationError
from app.quality.capture_service import _validate_p132


class ChemicalCatalogueTests(unittest.TestCase):
    def test_recipe_contains_all_material_categories(self):
        from app.p111_recipe_policy import recipe_codes
        allowed = recipe_codes()["M3-3038"]
        for code in ("9442", "309105", "309307", "9511", "9209", "9208"):
            self.assertIn(code, allowed)

    def test_p132_recipe_membership_and_numbers(self):
        class Catalog:
            def __init__(self):
                self.lookup = {}
            def execute(self, query, params):
                self.last_query = query
                class Result:
                    def __init__(self, found):
                        self.found = found
                    def fetchone(self):
                        return self.found
                return Result(self.lookup.get(params[0]))
        catalog = Catalog()
        item = uuid4()
        catalog.lookup[item] = ("309105", "FIELTRO ESTILO DYANVENT II 36.00 x 3.1 M (PM3)", "UN")
        row = {"quimico_id": str(item), "codigo_de_insumo": "309105", "insumo_quimico": catalog.lookup[item][1],
               "caudal_ml_min": Decimal("1.250"), "consumo_turno_kg": Decimal("0.500")}
        _validate_p132(catalog, {"_groups": {"quimicos": [row]}}, "M3-3038")
        self.assertIn("vinto_master.article", catalog.last_query)
        for changed in ({"caudal_ml_min": Decimal("-0.1")}, {"consumo_turno_kg": Decimal("0.0001")},
                        {"codigo_de_insumo": "ALTERADO"}, {"insumo_quimico": "Falso"}):
            with self.subTest(changed=changed), self.assertRaises(CaptureValidationError):
                _validate_p132(catalog, {"_groups": {"quimicos": [{**row, **changed}]}}, "M3-3038")
        with self.assertRaises(CaptureValidationError):
            _validate_p132(catalog, {"_groups": {"quimicos": [row, row]}}, "M3-3038")
        with self.assertRaises(CaptureValidationError):
            _validate_p132(catalog, {"_groups": {"quimicos": []}}, "M3-3038")
        with self.assertRaises(CaptureValidationError):
            _validate_p132(catalog, {"_groups": {"quimicos": [row]}}, "NOT-IN-RECIPES")

    def test_v2_units_and_optional_flow(self):
        class Catalog:
            def execute(self, query, params):
                class Result:
                    def fetchone(self):
                        return ("309105", "FIELTRO ESTILO DYANVENT II 36.00 x 3.1 M (PM3)", "UN")
                return Result()
        row = {"quimico_id": str(uuid4()), "codigo_de_insumo": "309105",
               "insumo_quimico": "FIELTRO ESTILO DYANVENT II 36.00 x 3.1 M (PM3)",
               "unidad_medida": "UN", "consumo_turno_um": Decimal("2")}
        _validate_p132(Catalog(), {"_groups": {"quimicos": [row]}}, "M3-3038", unit_aware=True)
        for broken in ({"unidad_medida": "KG"}, {"consumo_turno_um": Decimal("-1")},
                       {"consumo_turno_um": Decimal("0.0001")}, {"caudal_ml_min": Decimal("-5")}):
            with self.subTest(broken=broken), self.assertRaises(CaptureValidationError):
                _validate_p132(Catalog(), {"_groups": {"quimicos": [{**row, **broken}]}}, "M3-3038", unit_aware=True)

    def test_v2_cannot_submit_material_outside_current_product_recipe(self):
        class Catalog:
            def execute(self, query, params):
                class Result:
                    def fetchone(self):
                        return ("NOT-IN-RECIPE", "MATERIAL AJENO", "KG")
                return Result()
        row = {"quimico_id": str(uuid4()), "codigo_de_insumo": "NOT-IN-RECIPE",
               "insumo_quimico": "MATERIAL AJENO", "unidad_medida": "KG",
               "consumo_turno_um": Decimal("1")}
        with self.assertRaisesRegex(CaptureValidationError, "Material no incluido en la receta"):
            _validate_p132(Catalog(), {"_groups": {"quimicos": [row]}}, "M3-3038", unit_aware=True)

    def test_v2_rejects_stale_material_unit_without_converting_values(self):
        class Catalog:
            def execute(self, query, params):
                class Result:
                    def fetchone(self):
                        return ("309105", "FIELTRO ESTILO DYANVENT II 36.00 x 3.1 M (PM3)", "UN")
                return Result()
        row = {"quimico_id": str(uuid4()), "codigo_de_insumo": "309105",
               "insumo_quimico": "FIELTRO ESTILO DYANVENT II 36.00 x 3.1 M (PM3)",
               "unidad_medida": "KG", "consumo_turno_um": Decimal("2")}
        with self.assertRaisesRegex(CaptureValidationError, "UM del insumo no coincide"):
            _validate_p132(Catalog(), {"_groups": {"quimicos": [row]}}, "M3-3038", unit_aware=True)

    def test_read_only_endpoint_has_no_creation_route(self):
        from app.quality.chemical_catalog import router
        # FIX03 adds a capture POST, not a material creation/mutation API.
        # Retain an exact allowlist: catalogue endpoints are strictly GET-only.
        writes = {(route.path, method) for route in router.routes
                  for method in route.methods if method not in {"GET", "HEAD", "OPTIONS"}}
        self.assertEqual(writes, {("/api/quality/chemicals/machines/{machine_code}/captures", "POST")})
        for path in ("/api/quality/chemicals", "/api/quality/chemicals/machines/{machine_code}"):
            self.assertEqual({method for route in router.routes if route.path == path
                              for method in route.methods}, {"GET"})

    def test_p132_reference_definition_and_manifest(self):
        from app.seed.bundle import compute_definition_checksum
        import json
        from pathlib import Path
        directory = Path(__file__).resolve().parents[1] / "seed_data"
        form = json.loads((directory / "forms/VINTO-P1-32.json").read_text())
        manifest = json.loads((directory / "manifest.json").read_text())
        self.assertEqual(form["definition_checksum"], compute_definition_checksum(form))
        self.assertEqual((form["area"], form["machines"], form["groups"][0]["min_rows"]),
                         ("quality", ["MP1", "MP3"], 1))
        self.assertIn(form["code"], manifest["scope"]["forms"])
        self.assertEqual(form["groups"][0]["code"], "quimicos")

    def test_separate_from_production_form(self):
        self.assertEqual(FORM_CODE, "VINTO-P1-32")


if __name__ == "__main__":
    unittest.main()
