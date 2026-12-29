"""Real HTTP and source aggregation in an isolated PG17 reference database."""
import secrets
import unittest
from datetime import datetime, timezone
from decimal import Decimal
from io import BytesIO
from unittest.mock import patch
from uuid import uuid4
from pydantic import SecretStr
from pypdf import PdfReader
from app import capture_service
from app.assignments import service as assignments_service
from app.auth.service import create_user
from app.config import settings
from app.ephemeral_db import build_reference_template, connect, copy_database, database_url, drop_database
from app.seed.bundle import load_bundle
try:
    from test_assignments_api import call
except ModuleNotFoundError:
    from tests.test_assignments_api import call

BUNDLE = load_bundle()
P107 = next(f for f in BUNDLE.forms if f["code"] == "VINTO-P1-07")
ARTICLE = next(r["article_code"] for r in BUNDLE.article_machines if r["machine_code"] == "COPASA")
DAY = datetime(2026, 10, 6, 16, tzinfo=timezone.utc)


class RewindingReportPG17(unittest.IsolatedAsyncioTestCase):
    @classmethod
    def setUpClass(cls):
        cls.template = build_reference_template("vinto_rprod02_tpl")
        cls.addClassCleanup(drop_database, cls.template)
        cls.database = copy_database(cls.template, "vinto_rprod02")
        cls.addClassCleanup(drop_database, cls.database)
        cls.connection = connect(cls.database)
        cls.addClassCleanup(cls.connection.close)
        p = patch.object(settings, "database_url", SecretStr(database_url(cls.database)))
        p.start(); cls.addClassCleanup(p.stop)
        cls.users = {}
        for key, role, sectors in (("jefatura", "JEFATURA", ("REBOBINADO",)), ("supervision", "SUPERVISION", ("REBOBINADO",)),
                                    ("operation", "OPERACION", ("REBOBINADO",)), ("outside", "JEFATURA", ("CONVERSION",))):
            password = "rprod-" + secrets.token_urlsafe(18)
            user = create_user(cls.connection, username="rprod02."+key, display_name=key, profile_code=role, password=password, sectors=sectors)
            cls.users[key] = (user.username, password)

    async def test_real_captures_replay_permissions_aggregation_and_pdf(self):
        for target in (capture_service, assignments_service):
            clock = patch.object(target, "_now", return_value=DAY)
            clock.start(); self.addCleanup(clock.stop)
        cookies = {}
        for key, (username, password) in self.users.items():
            login = await call("POST", "/api/auth/login", json_body={"username":username,"password":password})
            self.assertEqual(login.status, 200, login.text)
            cookies[key] = login.set_cookie_value()
        order = await call("POST", "/api/work-orders", cookie=cookies["jefatura"], json_body={"machine_code":"COPASA","lines":[{"pv_reference":"PV-RPROD02","article_code":ARTICLE,"quantity":10,"due_date":"2026-11-01"}]})
        self.assertEqual(order.status, 201, order.text)
        published = await call("POST", f"/api/work-orders/{order.json()['id']}/publish", cookie=cookies["jefatura"])
        self.assertEqual(published.status, 200, published.text)
        wo = published.json()
        assignment = await call("POST", "/api/assignments/activate", cookie=cookies["supervision"], json_body={"work_order_id":wo["id"],"baseline_line_id":wo["baseline"]["lines"][0]["id"]})
        self.assertEqual(assignment.status, 201, assignment.text)
        a = assignment.json()["assignment"]
        values = {f["key"]: ("06:30" if f["value_type"] == "time" else "1.50" if f["value_type"] == "decimal" else "qa-texto") for f in P107["fields"] if f["required"]}
        values.update(etiqueta_numero_de_bobina="RPROD-PRIVATE-LABEL", peso="250", metraje="150", peso_cria_1="12.50", peso_cria_2="9.30", diametro="1200")
        body = {"capture_id":str(uuid4()),"device_key":str(uuid4()),"form_code":"VINTO-P1-07","assignment_id":a["id"],"values":values}
        created = await call("POST", "/api/captures", cookie=cookies["operation"], json_body=body)
        self.assertEqual(created.status, 201, created.text)
        replay = await call("POST", "/api/captures", cookie=cookies["operation"], json_body=body)
        self.assertEqual(replay.status, 200, replay.text)
        query = "?date="+a["operating_date"]+"&machine=COPASA"
        for endpoint in ("/api/reports/rewinding-production", "/api/reports/rewinding-production/pdf"):
            self.assertEqual((await call("GET", endpoint+query)).status, 401)
            for role in ("operation", "outside"):
                self.assertEqual((await call("GET", endpoint+query, cookie=cookies[role])).status, 403)
        reports = []
        for role in ("jefatura", "supervision"):
            reply = await call("GET", "/api/reports/rewinding-production"+query, cookie=cookies[role])
            self.assertEqual(reply.status, 200, reply.text)
            reports.append(reply.json())
        self.assertEqual(reports[0], reports[1])
        product = reports[0]["shifts"][0]["products"][0]
        self.assertEqual(product["article_code"], ARTICLE)
        self.assertEqual(product["production"]["bobbins"], 2)
        self.assertEqual(Decimal(product["production"]["weight_kg"]), Decimal("21.80"))
        self.assertEqual(Decimal(product["production"]["metraje_total"]), Decimal("150"))
        self.assertEqual(Decimal(product["pending_materials"][0]["quantity"]), Decimal("250"))
        self.assertIsNone(product["pending_materials"][0]["code"])
        self.assertEqual(product["expertus_material_totals"], {})
        pdf = await call("GET", "/api/reports/rewinding-production/pdf"+query, cookie=cookies["supervision"])
        self.assertEqual(pdf.status, 200, pdf.text)
        self.assertTrue(pdf.body.startswith(b"%PDF-"))
        extracted = "\n".join(p.extract_text() or "" for p in PdfReader(BytesIO(pdf.body)).pages)
        self.assertIn(ARTICLE, extracted)
        self.assertNotIn("RPROD-PRIVATE-LABEL", extracted)
        self.assertNotIn(body["capture_id"], extracted)
        empty = await call("GET", "/api/reports/rewinding-production?date=2026-10-07&machine=COPASA", cookie=cookies["supervision"])
        self.assertEqual(empty.status, 200, empty.text)
        self.assertEqual(empty.json()["shifts"], [])
        invalid = await call("GET", "/api/reports/rewinding-production"+query.replace("COPASA", "PERICHUN"), cookie=cookies["jefatura"])
        self.assertEqual(invalid.status, 422, invalid.text)
