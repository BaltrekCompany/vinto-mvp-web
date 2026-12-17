"""RPB01 read-only contract: aggregation and PDF without changing capture data."""
from datetime import date
from decimal import Decimal
from io import BytesIO
from unittest.mock import Mock
import pytest
from pypdf import PdfReader
from app.reports.bobinas_production_service import build_report, get_bobinas_report, BobinasReportForbidden
from app.reports.bobinas_production_pdf import production_pdf


def sample():
    productions = [
        ("cap-1", "AM", "Mañana", "30125", "Bobina Tissue", Decimal("4200"), Decimal("1200"), None, None),
        ("cap-2", "AM", "Mañana", "30125", "Bobina Tissue", Decimal("3850"), Decimal("900"), None, None),
        ("cap-3", "PM", "Noche", "30130", "Bobina Tissue 25", Decimal("3100"), None, None, None),
    ]
    fibers = [
        ("fib-1", "AM", "Mañana", "Fibra larga", 2, Decimal("105.5")),
        ("fib-2", "AM", "Mañana", "Fibra larga", 3, Decimal("20")),
    ]
    chemicals = [("chem-1", "Q-015", "Químico", "52.5")]
    return productions, fibers, chemicals


def test_one_or_two_real_shifts_not_fixed():
    p, f, c = sample()
    one = build_report(date(2026, 11, 18), "MP1", p[:2], f, c)
    assert len(one.shifts) == 1 and one.shifts[0].shift_name == "Mañana"
    both = build_report(date(2026, 11, 18), "MP1", p, f, c)
    assert [x.shift_name for x in both.shifts] == ["Mañana", "Noche"]
    assert both.shifts[0].production[0].bobbins == 2
    assert both.shifts[0].production[0].weight_kg == "8050"
    assert both.shifts[0].production[0].metraje_total == "2100"
    assert both.shifts[0].fiber[0].weight_kg == "271.0"
    assert both.shifts[0].fiber[0].code == "—"
    assert both.shifts[1].production[0].metraje_total is None
    assert len(both.chemicals_daily) == 1 and both.chemicals_daily[0].weight_kg == "52.5"
    assert "sin asignación" in " ".join(both.notes)


def test_empty_report_does_not_invent_shifts():
    report = build_report(date(2026, 11, 18), "MP3", [], [], [])
    assert report.shifts == [] and report.chemicals_daily == []


def test_pdf_is_valid_and_has_separate_daily_chemicals():
    p, f, c = sample()
    report = build_report(date(2026, 11, 18), "MP1", p, f, c)
    data = production_pdf(report)
    assert data.startswith(b"%PDF-")
    reader = PdfReader(BytesIO(data))
    extracted = "\n".join(page.extract_text() or "" for page in reader.pages)
    assert "30125" in extracted and "30130" in extracted
    assert "CONSUMO DE QU" in extracted or "CONSUMO DE QU" in extracted.upper()
    assert len(reader.pages) >= 1


def test_report_requires_bobinas_sector_and_does_not_query_without_it():
    db = Mock()
    with pytest.raises(BobinasReportForbidden):
        get_bobinas_report(db, sectors=("CONVERSION",), operating_date=date(2026, 11, 18), machine="MP1")
    db.execute.assert_not_called()


def test_query_keeps_capture_streams_separate():
    from app.reports.bobinas_production_service import PRODUCTION_SQL, FIBER_SQL, CHEMICAL_SQL
    for sql in (PRODUCTION_SQL, FIBER_SQL, CHEMICAL_SQL):
        assert "c.operating_date = %s" in sql
        assert "c.status IN ('submitted','closed')" in sql
        assert "wo.qa_retired IS FALSE" in sql
        assert "ANY(%s)" in sql
    assert "vinto_txn.bobbin b" in PRODUCTION_SQL
    assert "vinto_txn.bobbin b" not in FIBER_SQL
    assert "vinto_txn.bobbin b" not in CHEMICAL_SQL

def test_recipe_consumption_preserves_units_and_product_shifts():
    p, f, c = sample()
    consumption = [
        ("a", "AM", "Mañana", "30125", "Bobina Tissue", "309105", "Fieltro", "UN", Decimal("2"), None, 2),
        ("b", "AM", "Mañana", "30125", "Bobina Tissue", "309105", "Fieltro", "UN", Decimal("1"), None, 2),
        ("c", "AM", "Mañana", "30125", "Bobina Tissue", "9442", "Alcalino", "KG", Decimal("0.25"), None, 2),
        ("d", "PM", "Noche", "30130", "Bobina Tissue 25", "309105", "Fieltro", "UN", Decimal("4"), None, 2),
    ]
    report = build_report(date(2026, 11, 18), "MP1", p, f, c, consumption)
    rows = report.shifts[0].recipe_materials
    assert [(r.code, r.quantity, r.unit) for r in rows] == [("309105", "3", "UN"), ("9442", "0.25", "KG")]
    assert [(r.code, r.quantity, r.unit) for r in report.shifts[1].recipe_materials] == [("309105", "4", "UN")]
    assert report.shifts[0].production[0].weight_kg == "8050"
    pdf = production_pdf(report)
    text = "\n".join(page.extract_text() or "" for page in PdfReader(BytesIO(pdf)).pages)
    assert "Cantidad total UM" in text
    assert "3 UN" in text and "0.25 KG" in text

def test_pdf_preserves_weight_only_in_production_and_uses_um_in_materials():
    p, f, c = sample()
    consumption = [("mat-1", "AM", "Mañana", "30125", "Bobina Tissue",
                    "309105", "Fieltro", "UN", Decimal("2"), None, 2)]
    report = build_report(date(2026, 11, 18), "MP1", p, f, c, consumption)
    document = production_pdf(report)
    extracted = "\n".join(page.extract_text() or "" for page in PdfReader(BytesIO(document)).pages)
    assert "PRODUCCI" in extracted
    assert extracted.count("Peso total") == len(report.shifts), "Cada sección PRODUCCIÓN tiene Peso total; insumos usan UM"
    assert extracted.count("Cantidad total UM") >= len(report.shifts) + 2, "Fibra por turno y P1-32/P1-31 tienen Cantidad total UM"
    assert "2 UN" in extracted, "Las unidades de insumo deben mostrarse junto a su cantidad"
