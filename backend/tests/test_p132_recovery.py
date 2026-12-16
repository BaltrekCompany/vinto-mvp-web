"""P132_FIX_03: the recovery release on a database with P1-32 v2 published and a v2 capture.

Disposable *_test databases only. Never access production.
"""
import contextlib
import io
import unittest
from uuid import uuid4
from unittest.mock import patch

from pydantic import SecretStr

from app import capture_service as cs
from app.auth.machine_form_grants import grant_machine_form
from app.auth.service import create_user
from app.config import settings
from app.ephemeral_db import connect, create_database, database_url, drop_database
from app.quality import capture_service as quality
from app.seed import reference
from app.seed.bundle import load_bundle
from migrate import apply, read_migrations

try:
    from test_assignments_api import call, order_body
    from test_f3_bobbins_api import VALUES as F3_VALUES
except ModuleNotFoundError:
    from tests.test_assignments_api import call, order_body
    from tests.test_f3_bobbins_api import VALUES as F3_VALUES


class P132RecoveryTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.name = f"vinto_p132_recovery_{uuid4().hex[:12]}_test"
        create_database(self.name)
        self.addCleanup(drop_database, self.name)
        self.c = connect(self.name)
        self.addCleanup(self.c.close)

    async def test_v2_history_replay_report_and_suspension(self):
        c = self.c
        migrations = read_migrations()
        self.assertEqual(len(migrations), 40)
        with contextlib.redirect_stdout(io.StringIO()):
            apply(c, migrations[:37])
        reference.apply(c, load_bundle())
        with contextlib.redirect_stdout(io.StringIO()):
            apply(c, migrations)
        users, passwords = {}, {}
        for profile in ("DATA_BALTREK", "JEFATURA", "SUPERVISION", "OPERACION", "CALIDAD"):
            passwords[profile] = "p132-ci-" + uuid4().hex
            users[profile] = create_user(
                c, username=f"p132.{profile.lower()}.{uuid4().hex[:6]}", display_name="P132 " + profile,
                profile_code=profile, password=passwords[profile], sectors=("BOBINAS",))
        grant_machine_form(c, user_id=users["CALIDAD"].user_id, machine_code="MP1",
                           form_code="VINTO-P1-32", actor_id=users["DATA_BALTREK"].user_id)
        with patch.object(settings, "database_url", SecretStr(database_url(self.name))):
            cookies = {}
            for profile in ("JEFATURA", "SUPERVISION", "OPERACION", "CALIDAD"):
                reply = await call("POST", "/api/auth/login", json_body={
                    "username": users[profile].username, "password": passwords[profile]})
                self.assertEqual(reply.status, 200, reply.text)
                cookies[profile] = reply.set_cookie_value()
            order = await call("POST", "/api/work-orders", json_body=order_body("MP1"), cookie=cookies["JEFATURA"])
            published = await call("POST", f"/api/work-orders/{order.json()['id']}/publish", cookie=cookies["JEFATURA"])
            active = await call("POST", "/api/assignments/activate", cookie=cookies["SUPERVISION"], json_body={
                "work_order_id": order.json()["id"],
                "baseline_line_id": published.json()["baseline"]["lines"][0]["id"]})
            self.assertEqual(active.status, 201, active.text)
            bobbins = []
            for _ in range(2):
                made = await call("POST", "/api/bobbins", cookie=cookies["OPERACION"], json_body={
                    "capture_id": str(uuid4()), "assignment_id": active.json()["assignment"]["id"],
                    "device_key": str(uuid4()), "values": dict(F3_VALUES)})
                self.assertEqual(made.status, 201, made.text)
                bobbins.append(made.json()["bobbin"]["id"])

            # A v2 capture as the candidate release stores it (this build cannot create one).
            material = c.execute(
                """SELECT a.id::text, a.code, v.description, u.code FROM vinto_master.article a
                   JOIN vinto_master.article_version v ON v.article_id=a.id
                   JOIN vinto_master.unit u ON u.id=v.unit_id WHERE a.code='9315'""").fetchone()
            values = {"_groups": {"quimicos": [{
                "quimico_id": material[0], "codigo_de_insumo": material[1], "insumo_quimico": material[2],
                "unidad_medida": material[3], "consumo_turno_um": "1.250"}]}}
            capture_id, device_key = str(uuid4()), str(uuid4())
            with c.transaction():
                quality._context(c, users["CALIDAD"].user_id, "p132-recovery-seed")
                context = quality._bobbin_context(c, cs._uuid(bobbins[0], ValueError), ("BOBINAS",))
                version = cs.published_form_version(c, "VINTO-P1-32", context.machine_id, area="quality")
                device = cs._resolve_device(c, device_key, context.machine_id)
                fields = cs.load_fields(c, version, allow_groups=True)
                groups = cs.load_groups(c, version)
                clean = cs.validate_form_values(fields, groups, values)
                quality._insert_capture(c, capture_id=capture_id, form_version_id=version,
                                        context=context, device_id=device)
                cs._insert_details(c, capture_id, version, [f for f in fields if f.group_id is None], clean)
                cs._insert_groups(c, capture_id, version, fields, groups, clean[cs.GROUPS_KEY])
                c.execute("UPDATE vinto_txn.capture SET status='submitted', submitted_at=clock_timestamp() "
                          "WHERE id=%s", (capture_id,))

            def state():
                return c.execute(
                    """SELECT (SELECT count(*) FROM vinto_txn.capture), (SELECT count(*) FROM vinto_txn.capture_detail),
                              (SELECT count(*) FROM vinto_master.user_machine_form_grant WHERE revoked_at IS NULL),
                              (SELECT count(*) FROM vinto_audit.audit_event WHERE entity_table LIKE 'capture%')""").fetchone()

            before = state()
            cookie = cookies["CALIDAD"]
            path = f"/api/quality/bobbins/{bobbins[0]}/captures"
            body = {"capture_id": capture_id, "form_code": "VINTO-P1-32", "device_key": device_key, "values": values}
            replay = await call("POST", path, json_body=body, cookie=cookie)
            self.assertEqual(replay.status, 200, replay.text)
            self.assertTrue(replay.json()["already_submitted"])
            changed = {**body, "values": {"_groups": {"quimicos": [
                {**values["_groups"]["quimicos"][0], "consumo_turno_um": "2.000"}]}}}
            self.assertEqual((await call("POST", path, json_body=changed, cookie=cookie)).status, 409)
            for bobbin in bobbins:
                new = await call("POST", f"/api/quality/bobbins/{bobbin}/captures",
                                 json_body={**body, "capture_id": str(uuid4())}, cookie=cookie)
                self.assertEqual(new.status, 422, new.text)
                self.assertIn("suspendido", new.text)
            catalog = await call("GET", "/api/quality/chemicals?machine_code=MP1", cookie=cookie)
            self.assertEqual(catalog.status, 503, catalog.text)
            history = await call("GET", path, cookie=cookie)
            self.assertEqual([row["id"] for row in history.json()], [capture_id])
            date = history.json()[0]["operating_date"]
            report = await call("GET", f"/api/reports/bobinas-production?date={date}&machine=MP1",
                                cookie=cookies["JEFATURA"])
            self.assertEqual(report.status, 200, report.text)
            self.assertEqual([(r["code"], r["quantity"], r["unit"])
                              for s in report.json()["shifts"] for r in s["recipe_materials"]],
                             [("9315", "1.250", "KG")])
            self.assertEqual(state(), before)


if __name__ == "__main__":
    unittest.main()
