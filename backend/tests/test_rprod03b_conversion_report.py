"""RPROD-03B: deterministic consolidation/PDF/contracts without production database."""
from datetime import date
from decimal import Decimal
from io import BytesIO
from unittest import TestCase
from unittest.mock import MagicMock

from pypdf import PdfReader

from app.reports.conversion_production_service import (
    CAPTURES_SQL, MACHINES, P111, P112, P113, ConversionReportForbidden, ConversionReportSourceError,
    build_report, get_conversion_report, source_forms,
)
from app.reports.conversion_production_pdf import conversion_pdf

DAY = date(2026, 12, 21)
MASTER = {"M-KG": ("Bobina", "KG"), "M-UN": ("Caja", "UN"), "M-L": ("Líquido", "L")}


def row(cid, form=P111, version=5, *, shift="MANANA", product="P1", name="Producto",
        pallet_ok=None, jabas=None, weight=None, fields=None, positions=None):
    return (cid, shift, shift, product, name, form, version, pallet_ok, jabas, weight, fields or {}, positions or [])


def material(code, unit, amount, *, version=5, name="tipo_material", closing=None):
    values = {name: code}
    if version >= 5:
        values["unidad_medida"] = unit
    suffix = "_um" if version >= 5 else "_kg"
    values["ingreso"+suffix] = str(amount)
    if closing is not None:
        values["saldo_final"+suffix] = str(closing)
    return values


def pallet(cid, jabas, weight, **kwargs):
    return row(cid, P112, 4, pallet_ok=True, jabas=jabas, weight=Decimal(weight),
               fields={"cantidad_jabas":str(jabas)}, **kwargs)


class ConversionReportTests(TestCase):
    def test_paper_products_shifts_and_units(self):
        consumption = row("c1", positions=[material("M-KG","KG",10),material("M-UN","UN",3),material("M-L","L",2)])
        rows = [consumption, consumption,  # exact retry must not inflate a report
                row("c2",positions=[material("M-KG","KG","2.25",closing="0.5"),material("M-KG","KG","0.25")]),
                pallet("p1",4,"8.40"), pallet("p2",3,"6.30"),
                row("c3",product="P2",name="Segunda programada",positions=[material("M-KG","KG",7)]),
                row("c4",shift="NOCHE",positions=[material("M-KG","KG",1)]),
                pallet("p3",2,"4.20",shift="NOCHE")]
        report = build_report(DAY, "GAMBINI", rows, MASTER)
        self.assertEqual([s.shift_code for s in report.shifts], ["MANANA","NOCHE"])
        first, other = report.shifts[0].products
        self.assertEqual(first.article_code,"P1")
        self.assertEqual((first.production.pallets,first.production.jabas,Decimal(first.production.weight_kg)),(2,7,Decimal("14.70")))
        self.assertEqual({m.code:Decimal(m.quantity) for m in first.materials},{"M-KG":Decimal("12"),"M-UN":Decimal("3"),"M-L":Decimal("2")})
        self.assertEqual({m.unit:Decimal(m.quantity) for m in first.expertus_material_totals},{"KG":Decimal("12"),"UN":Decimal("3"),"L":Decimal("2")})
        self.assertEqual(other.article_code,"P2")
        self.assertIsNone(other.production.pallets)
        self.assertEqual(Decimal(other.materials[0].quantity),7)
        self.assertEqual(report.shifts[1].products[0].production.pallets,1)
        self.assertEqual(Decimal(report.shifts[1].products[0].materials[0].quantity),1)

    def test_napkins_historical_units_and_consumption_only(self):
        def nap(cid, version, mat, **kwargs):
            fields = {**mat, **kwargs.pop("fields", {})}
            return row(cid,P113,version,fields=fields,**kwargs)
        rows = [
            nap("a",4,material("M-KG","KG",12,version=4,name="tipo_bobina"),pallet_ok=True,jabas=3,weight=Decimal("6"),fields={"cantidad_jabas":"3"}),
            nap("b",5,material("M-UN","UN",4,name="tipo_bobina"),pallet_ok=True,jabas=2,weight=Decimal("4"),fields={"cantidad_jabas":"2"}),
            nap("c",5,material("M-UN","UN",5,name="tipo_bobina")),
            nap("d",4,material("M-UN","KG",6,version=4,name="tipo_bobina")),
            nap("e",5,material("M-L","L",4,name="tipo_bobina",closing=6)),
            nap("f",5,material("X","KG",9,name="tipo_bobina")),
            nap("g",2,{"peso_bobina_consumida":"8.25"}),
        ]
        p = build_report(DAY,"OMET_II",rows,MASTER).shifts[0].products[0]
        self.assertEqual((p.production.pallets,p.production.jabas,Decimal(p.production.weight_kg)),(2,5,Decimal("10")))
        self.assertTrue(p.production.incomplete)
        self.assertEqual({(m.code,m.unit):Decimal(m.quantity) for m in p.materials},{("M-KG","KG"):Decimal(12),("M-UN","UN"):Decimal(9)})
        pending = {m.reason:(m.code,m.unit,Decimal(m.quantity)) for m in p.pending_materials}
        self.assertEqual(pending,{"unit_mismatch":("M-UN","KG",Decimal(6)),"negative_consumption":("M-L","L",Decimal(-2)),
                                  "missing_link":(None,"KG",Decimal(9)),"legacy_contract":(None,"KG",Decimal("8.25"))})
        self.assertEqual({t.unit:Decimal(t.quantity) for t in p.expertus_material_totals},{"KG":Decimal(12),"UN":Decimal(9)})
        self.assertTrue(all(not x.expertus_eligible for x in p.pending_materials))

    def test_legacy_missing_product_and_negative_zero_fail_closed(self):
        legacy = row("legacy",version=2,positions=[{"saldo_inicial_kg":"3","ingreso_kg":"2","saldo_final_kg":"1"}])
        orphan = row("orphan",product=None,name=None,positions=[material("M-KG","KG",10)])
        zero = row("zero",positions=[material("M-L","L","-0")])
        report = build_report(DAY,"GAMBINI",[legacy,orphan,zero,row("legacy-production",P112,3)],MASTER)
        orphan_product, known = report.shifts[0].products
        self.assertIsNone(orphan_product.article_code)
        self.assertEqual(orphan_product.pending_materials[0].reason,"missing_product")
        self.assertEqual(orphan_product.expertus_material_totals,[])
        self.assertEqual(known.materials[0].quantity,"0")
        self.assertEqual(known.pending_materials[0].quantity,"4")
        self.assertIsNone(known.production.pallets)
        self.assertTrue(known.production.incomplete)
        self.assertNotIn("orphan",report.model_dump_json())

    def test_missing_data_and_invalid_pallet(self):
        for invalid in (row("a",P112,4,fields={"cantidad_jabas":"1"}),pallet("a",1,"0"),
                        row("a",P113,3,fields={"cantidad_jabas":"1"}),row("a",positions=[])):
            with self.subTest(invalid=invalid), self.assertRaises(ConversionReportSourceError):
                build_report(DAY,"OMET_I" if invalid[5]==P113 else "GAMBINI",[invalid],MASTER)
        with self.assertRaises(ConversionReportSourceError):
            build_report(DAY,"GAMBINI",[pallet("a",1,"2"),pallet("a",2,"4")],MASTER)

    def test_permissions_sources_and_empty(self):
        c = MagicMock()
        with self.assertRaises(ConversionReportForbidden):
            get_conversion_report(c,sectors=["BOBINAS"],operating_date=DAY,machine="GAMBINI")
        c.execute.assert_not_called()
        c.execute.return_value.fetchall.return_value=[]
        result = get_conversion_report(c,sectors=["CONVERSION"],operating_date=DAY,machine="GAMBINI")
        self.assertEqual(result.shifts,[])
        c.execute.assert_any_call("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        c.execute.assert_any_call(CAPTURES_SQL,([P111,P112],DAY,"GAMBINI","CONVERSION"))
        self.assertEqual(source_forms("8002"),(P113,))
        self.assertEqual(len(MACHINES),11)
        for phrase in ("c.status IN ('submitted','closed')","wo.qa_retired IS FALSE","c.operating_date=%s","m.code=%s","sec.code=%s"):
            self.assertIn(phrase,CAPTURES_SQL)
        with self.assertRaises(ValueError):
            source_forms("COPASA")

    def test_master_lookup_uses_only_observed_material_codes(self):
        c=MagicMock()
        actual_rows=MagicMock()
        actual_rows.fetchall.return_value=[row("one",positions=[material("M-KG","KG",2),material("M-UN","UN",5),material("absent","KG",3)])]
        master_rows=MagicMock()
        master_rows.fetchall.return_value=[("M-KG","Bobina","KG"),("M-UN","Caja","UN")]
        c.execute.side_effect=[MagicMock(),actual_rows,master_rows]
        p=get_conversion_report(c,sectors=["CONVERSION"],operating_date=DAY,machine="GAMBINI").shifts[0].products[0]
        self.assertEqual(c.execute.call_args.args[1],(["M-KG","M-UN","absent"],))
        self.assertEqual({m.code for m in p.materials},{"M-KG","M-UN"})
        self.assertEqual(p.pending_materials[0].reason,"missing_link")
        self.assertIsNone(p.pending_materials[0].code)

    def test_pdf_multipage_no_individual_identifiers(self):
        rows = []
        for i in range(35):
            code=f"PRODUCTO-{i:02}"
            rows.extend([pallet(f"private-capture-{i}",3,"12.34",product=code),
                         row(f"private-material-{i}",product=code,positions=[material("M-UN","UN",5),material("unknown","KG",8)])])
        report=build_report(DAY,"GAMBINI",rows,MASTER)
        reader=PdfReader(BytesIO(conversion_pdf(report)))
        self.assertGreater(len(reader.pages),1)
        content="\n".join(p.extract_text() for p in reader.pages)
        for text in ("Reporte de Producción Conversión","Total pallets","Total jabas","Peso total","Cantidad total UM","5 UN","12.34 kg","8 KG",
                     "PRODUCTO-00","PRODUCTO-34","Pendiente de vinculación"):
            self.assertIn(text,content)
        self.assertNotIn("private-capture",content)
        self.assertNotIn("private-material",content)
        self.assertNotIn("unknown",content)
