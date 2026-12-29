"""RPROD-02 contract tests: no production DB required."""
from datetime import date
from decimal import Decimal
from io import BytesIO
from unittest import TestCase
from unittest.mock import Mock
from pypdf import PdfReader
from app.reports.rewinding_production_service import (
    build_report, get_rewinding_report, RewindingReportForbidden, RewindingReportSourceError,
    CAPTURES_SQL, POSITIONS,
)
from app.reports.rewinding_production_pdf import rewinding_pdf

DAY = date(2026, 11, 18)


def row(uid, label, mother, count, weight, length, *, code="P-100", name="Producto de prueba", shift="DIA", version=5):
    return (uid, shift, "Mañana" if shift == "DIA" else "Noche", code, name, version,
            label, Decimal(mother) if mother is not None else None, length, count, Decimal(weight))


def fixture():
    return [row("a", "LABEL-A", "250", 5, "250", "300"),
            row("b", "LABEL-A", "250", 5, "250", "300"),
            row("c", "LABEL-B", "225", 6, "275", "300"),
            row("d", "LABEL-C", "250", 5, "300", "250"),
            row("e", "LABEL-D", "250", 5, "300", "300")]


class RewindingReportTests(TestCase):
    def test_consolidation_dedup_and_operation_metraje(self):
        rows = fixture()
        data = build_report(DAY, "COPASA", rows + [rows[0]])
        product = data.shifts[0].products[0]
        self.assertEqual(len(data.shifts), 1)
        self.assertEqual(product.production.bobbins, 26)
        self.assertEqual(product.production.weight_kg, "1375")
        self.assertEqual(product.production.metraje_total, "1450")
        self.assertEqual(product.pending_materials[0].quantity, "975")
        self.assertIsNone(product.pending_materials[0].code)
        self.assertFalse(product.pending_materials[0].expertus_eligible)
        self.assertEqual(product.expertus_material_totals, {})
        self.assertNotIn("LABEL-A", data.model_dump_json())

    def test_shift_product_boundaries_and_legacy(self):
        rows = [row("a", "SAME", "100", 2, "10.5", "200", version=2),
                row("b", "SAME", "100", 1, "20", "300", code="P-200"),
                row("c", "SAME", "100", 1, "30", "400", shift="NOCHE")]
        report = build_report(DAY, "COPASA", rows)
        self.assertEqual([s.shift_code for s in report.shifts], ["DIA", "NOCHE"])
        self.assertEqual([p.article_code for p in report.shifts[0].products], ["P-100", "P-200"])
        for s in report.shifts:
            for p in s.products:
                self.assertEqual(p.pending_materials[0].quantity, "100")
        self.assertEqual(report.shifts[0].products[0].production.bobbins, 2)
        self.assertEqual(report.shifts[0].products[0].production.weight_kg, "10.5")

    def test_ambiguous_and_missing_values_not_invented(self):
        rows = [row("a", "SAME", "100", 2, "10", "not numeric"),
                row("b", "SAME", "120", 1, "20", "300"),
                row("c", "", None, 1, "30", "400")]
        p = build_report(DAY, "OVER", rows).shifts[0].products[0]
        self.assertIsNone(p.production.metraje_total)
        self.assertTrue(p.production.metraje_incomplete)
        self.assertEqual(p.pending_materials[0].quantity, "220")
        self.assertEqual(p.expertus_material_totals, {})
        self.assertIn("ambiguo", " ".join(p.notes))
        self.assertIn("incompletas", " ".join(p.notes))
        with self.assertRaises(RewindingReportSourceError):
            build_report(DAY, "COPASA", [row("a", "SAME", "100", 0, "0", "200")])
        with self.assertRaises(RewindingReportSourceError):
            build_report(DAY, "COPASA", [rows[0],row("a", "SAME", "100", 2, "20", "200")])

    def test_empty_invalid_machine_permission_and_query_contract(self):
        self.assertEqual(build_report(DAY, "BELOIT", []).shifts, [])
        with self.assertRaises(ValueError): build_report(DAY, "PERICHUN", [])
        db = Mock()
        with self.assertRaises(RewindingReportForbidden):
            get_rewinding_report(db, sectors=("CONVERSION",), operating_date=DAY, machine="COPASA")
        db.execute.assert_not_called()
        self.assertIn("wo.qa_retired IS FALSE", CAPTURES_SQL)
        self.assertIn("c.status IN ('submitted','closed')", CAPTURES_SQL)
        self.assertIn("c.operating_date=%s", CAPTURES_SQL)
        self.assertEqual(CAPTURES_SQL.count("CROSS JOIN LATERAL"), 2)
        self.assertNotIn(12, POSITIONS)
        self.assertEqual(len(POSITIONS), 21)

    def test_pdf_uses_consolidated_values_and_no_individual_ids(self):
        report = build_report(DAY, "COPASA", fixture())
        pdf = rewinding_pdf(report)
        self.assertTrue(pdf.startswith(b"%PDF-"))
        content = "\n".join(p.extract_text() or "" for p in PdfReader(BytesIO(pdf)).pages)
        for expected in ("1375 kg", "1450 m", "975 KG", "Cantidad total UM", "P-100", "Pendiente de", "vinculación", "EXPERTUS"):
            self.assertIn(expected, content)
        self.assertNotIn("LABEL-A", content)
        self.assertNotIn("Formato", content)
        self.assertNotIn("Cantidad de segunda", content)
        multi = build_report(DAY, "COPASA", [row(str(i), "private", "1", 1, "1", "1", code=f"P-{i:03}") for i in range(30)])
        pages = PdfReader(BytesIO(rewinding_pdf(multi))).pages
        self.assertGreater(len(pages), 1)
        extracted = "\n".join(p.extract_text() or "" for p in pages)
        self.assertIn("P-029", extracted)
