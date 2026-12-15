"""Pure and security boundary regression checks for the P1-32 chemical catalogue."""
import unittest
from pydantic import ValidationError
from app.quality.chemical_catalog import FORM_CODE, ChemicalCreate, normalized_code, normalized_name


class ChemicalCatalogueTests(unittest.TestCase):
    def test_code_canonicalization(self):
        self.assertEqual(normalized_code(" ab-12 "), "AB-12")
        self.assertEqual(normalized_code("x.3"), "X.3")

    def test_code_rejects_invalid(self):
        for code in ("", "  ", "../a", "a b", "x" * 49, "a@b"):
            with self.subTest(code=code), self.assertRaises(ValueError):
                normalized_code(code)

    def test_name_normalization(self):
        self.assertEqual(normalized_name("  Quimico  \t  A "), "Quimico A")
        with self.assertRaises(ValueError):
            normalized_name(" ")

    def test_no_client_privilege_override(self):
        with self.assertRaises(ValidationError):
            ChemicalCreate(machine_code="MP1", name="Quimico",
                           permission="catalog.manage")

    def test_code_and_name_are_required_and_canonicalized(self):
        created = ChemicalCreate(machine_code="MP1", code=" 9423 ", name="Monofosfato M278")
        self.assertEqual(normalized_code(created.code), "9423")
        self.assertEqual(normalized_name(created.name), "Monofosfato M278")
        with self.assertRaises(ValidationError):
            ChemicalCreate(machine_code="MP1", name="Monofosfato M278")
        with self.assertRaises(ValidationError):
            ChemicalCreate(machine_code="MP1", name="Monofosfato M278", code="9423", permission="catalog.manage")

    def test_p132_repeated_rows_validate_catalog_and_numbers(self):
        from decimal import Decimal
        from uuid import uuid4
        from app.quality.capture_service import _validate_p132
        from app.capture_errors import CaptureValidationError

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
        catalog.lookup[item] = ("Q-001", "Adhesivo A")
        row = {"quimico_id": str(item), "codigo_de_insumo": "Q-001", "insumo_quimico": "Adhesivo A",
               "caudal_ml_min": Decimal("1.250"), "consumo_turno_kg": Decimal("0.500")}
        _validate_p132(catalog, {"_groups": {"quimicos": [row]}})
        self.assertIn("vinto_master.article", catalog.last_query)
        self.assertIn("vinto_master.quality_chemical", catalog.last_query)
        for changed in ({"caudal_ml_min": Decimal("-0.1")}, {"consumo_turno_kg": Decimal("0.0001")},
                        {"codigo_de_insumo": "ALTERADO"}, {"insumo_quimico": "Falso"}):
            with self.subTest(changed=changed), self.assertRaises(CaptureValidationError):
                _validate_p132(catalog, {"_groups": {"quimicos": [{**row, **changed}]}})
        with self.assertRaises(CaptureValidationError):
            _validate_p132(catalog, {"_groups": {"quimicos": [row, row]}})
        with self.assertRaises(CaptureValidationError):
            _validate_p132(catalog, {"_groups": {"quimicos": []}})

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
