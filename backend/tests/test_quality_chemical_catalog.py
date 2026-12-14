"""Pure and security boundary regression checks for the P1-32 chemical catalogue."""
import unittest
from pydantic import ValidationError
from app.quality.chemical_catalog import FORM_CODE, ChemicalCreate, generated_code, normalized_code, normalized_name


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

    def test_server_assigns_stable_codes_independent_of_whitespace_and_case(self):
        self.assertEqual(generated_code("  Adhesivo   A "), generated_code("adhesivo a"))
        self.assertTrue(normalized_code(generated_code("Adhesivo A")).startswith("Q-"))
        with self.assertRaises(ValidationError):
            ChemicalCreate(machine_code="MP1", name="Adhesivo A", code="MANUAL")

    def test_separate_from_production_form(self):
        self.assertEqual(FORM_CODE, "VINTO-P1-32")


if __name__ == "__main__":
    unittest.main()
