"""P132: actual PG17 migration order: published v1 -> 0038/0039/0040.
All databases here are disposable *_test. Never access production.
"""
import contextlib
import io
import hashlib
import json
from app.quality.offline_capture_scope import _canonical
import unittest
from uuid import uuid4
from unittest.mock import patch
from pydantic import SecretStr
from app.config import settings
from app.auth.service import create_user
from app.auth.machine_form_grants import grant_machine_form
from app.ephemeral_db import database_url

try:
    from test_assignments_api import call, order_body
    from test_f3_bobbins_api import VALUES as F3_VALUES
except ModuleNotFoundError:
    from tests.test_assignments_api import call, order_body
    from tests.test_f3_bobbins_api import VALUES as F3_VALUES

from app.ephemeral_db import create_database, drop_database, connect
from app.p111_recipe_policy import recipe_codes
from app.seed.bundle import load_bundle
from app.seed import reference
from migrate import apply, read_migrations


class P132ProductionLikeMigrationTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.name = f"vinto_p132_preflight_{uuid4().hex[:12]}_test"
        create_database(self.name)
        self.addCleanup(drop_database, self.name)
        self.connection = connect(self.name)
        self.addCleanup(self.connection.close)

    def test_existing_published_v1_migrates_to_v2_and_covers_all_recipes(self):
        c = self.connection
        migrations = read_migrations()
        self.assertEqual(len(migrations), 41)
        with contextlib.redirect_stdout(io.StringIO()):
            apply(c, migrations[:37])
        reference.apply(c, load_bundle())
        original = c.execute(
            """SELECT fv.id, fv.definition_checksum, fv.status FROM vinto_config.form_version fv
               JOIN vinto_config.form f ON f.id=fv.form_id
               WHERE f.code='VINTO-P1-32' AND fv.version_number=1"""
        ).fetchone()
        self.assertIsNotNone(original)
        self.assertEqual(original[2], "published")

        with contextlib.redirect_stdout(io.StringIO()):
            apply(c, migrations)
        rows = c.execute(
            """SELECT fv.version_number, fv.status, fv.definition_checksum
               FROM vinto_config.form_version fv JOIN vinto_config.form f ON f.id=fv.form_id
               WHERE f.code='VINTO-P1-32' ORDER BY fv.version_number"""
        ).fetchall()
        self.assertEqual([(x[0],x[1]) for x in rows], [(1,"published"),(2,"published")])
        self.assertEqual(rows[0][2], original[1])
        self.assertEqual(c.execute("SELECT count(*) FROM vinto_master.article WHERE active").fetchone()[0] > 0, True)
        keys = {code for material in recipe_codes().values() for code in material}
        master = dict(c.execute(
            """SELECT a.code, (a.is_material AND a.active AND u.active) FROM vinto_master.article a
               JOIN LATERAL (
                 SELECT av.unit_id FROM vinto_master.article_version av WHERE av.article_id=a.id
                 ORDER BY av.version_number DESC LIMIT 1
               ) latest ON true JOIN vinto_master.unit u ON u.id=latest.unit_id
               WHERE a.code=ANY(%s)""", (list(keys),)
        ).fetchall())
        missing = sorted(code for code in keys if not master.get(code))
        self.assertEqual(missing, [], f"Recipe codes missing or unusable in master: {missing[:15]}")
        fields = dict(c.execute(
            """SELECT fd.key, fd.required FROM vinto_config.field_definition fd
               JOIN vinto_config.form_version fv ON fv.id=fd.form_version_id
               JOIN vinto_config.form f ON f.id=fv.form_id
               WHERE f.code='VINTO-P1-32' AND fv.version_number=2
               AND fd.field_group_id IS NOT NULL"""
        ).fetchall())
        self.assertEqual(fields.get("consumo_turno_um"), True)
        self.assertEqual(fields.get("unidad_medida"), True)
        self.assertEqual(fields.get("caudal_ml_min"), False)
        self.assertNotIn("consumo_turno_kg", fields)
        with contextlib.redirect_stdout(io.StringIO()):
            apply(c, migrations)
        self.assertEqual(c.execute("SELECT count(*) FROM vinto_config.form_version fv JOIN vinto_config.form f ON f.id=fv.form_id WHERE f.code='VINTO-P1-32'").fetchone()[0], 2)


    async def test_v2_http_capture_history_and_idempotent_replay(self):
        """A real published v1 plus migrated v2 accepts an optional-flow KG capture."""
        c = self.connection
        migrations = read_migrations()
        with contextlib.redirect_stdout(io.StringIO()):
            apply(c, migrations[:37])
        reference.apply(c, load_bundle())
        with contextlib.redirect_stdout(io.StringIO()):
            apply(c, migrations)
        passwords = {}
        users = {}
        for profile in ("DATA_BALTREK", "JEFATURA", "SUPERVISION", "OPERACION", "CALIDAD"):
            password = "p132-ci-" + uuid4().hex
            user = create_user(
                c, username="p132." + profile.lower() + "." + uuid4().hex[:6],
                display_name="P132 " + profile, profile_code=profile,
                password=password, sectors=("BOBINAS",),
            )
            users[profile] = user
            passwords[profile] = password
        grant_machine_form(
            c, user_id=users["CALIDAD"].user_id,
            machine_code="MP1", form_code="VINTO-P1-32",
            actor_id=users["DATA_BALTREK"].user_id,
        )
        with patch.object(settings, "database_url", SecretStr(database_url(self.name))), patch.object(settings, "offline_quality_capture_enabled", True), patch.object(settings, "offline_quality_signing_seed_hex", SecretStr("ab"*32)):
            cookies = {}
            for profile in ("JEFATURA", "SUPERVISION", "OPERACION", "CALIDAD"):
                reply = await call(
                    "POST", "/api/auth/login",
                    json_body={"username": users[profile].username, "password": passwords[profile]},
                )
                self.assertEqual(reply.status, 200, reply.text)
                cookies[profile] = reply.set_cookie_value()
            order = await call("POST", "/api/work-orders",
                               json_body=order_body("MP1"), cookie=cookies["JEFATURA"])
            self.assertEqual(order.status, 201, order.text)
            oid = order.json()["id"]
            published = await call("POST", f"/api/work-orders/{oid}/publish", cookie=cookies["JEFATURA"])
            self.assertEqual(published.status, 200, published.text)
            active = await call(
                "POST", "/api/assignments/activate", cookie=cookies["SUPERVISION"],
                json_body={"work_order_id": oid,
                           "baseline_line_id": published.json()["baseline"]["lines"][0]["id"]},
            )
            self.assertEqual(active.status, 201, active.text)
            bobbin = await call(
                "POST", "/api/bobbins", cookie=cookies["OPERACION"],
                json_body={"capture_id": str(uuid4()), "assignment_id": active.json()["assignment"]["id"],
                           "device_key": str(uuid4()), "values": dict(F3_VALUES)},
            )
            self.assertEqual(bobbin.status, 201, bobbin.text)
            bid = bobbin.json()["bobbin"]["id"]
            catalog = await call(
                "GET", "/api/quality/chemicals/machines/MP1",
                cookie=cookies["CALIDAD"],
            )
            self.assertEqual(catalog.status, 200, catalog.text)
            record = next(row for row in catalog.json()["items"] if row["code"] == "9315")
            self.assertEqual(record["unit"], "KG")
            payload = {
                "capture_id": str(uuid4()),
                "assignment_id":active.json()["assignment"]["id"],
                "form_code": "VINTO-P1-32",
                "device_key": str(uuid4()),
                "values": {"_groups": {"quimicos": [{
                    "quimico_id": record["id"], "codigo_de_insumo": record["code"],
                    "insumo_quimico": record["name"], "unidad_medida": "KG",
                    "consumo_turno_um": "1.250",
                }]}},
            }
            endpoint = "/api/quality/chemicals/machines/MP1/captures"
            # Actual offline receiver using the same production assignment, signed recipe and author.
            device = payload["device_key"]
            enrolled = await call("POST", "/api/offline/quality/enroll", cookie=cookies["CALIDAD"], json_body={"device_key":device})
            self.assertEqual(enrolled.status, 200, enrolled.text)
            prepared = await call("POST", "/api/offline/quality/capture-authority", cookie=cookies["CALIDAD"],
                                  json_body={"device_key":device,"form_code":"VINTO-P1-32","machine_code":"MP1"})
            self.assertEqual(prepared.status, 200, prepared.text)
            context = prepared.json()["context"]
            raw = {"synthetic":False,"payload":{"p132_ticket":context["p132"]["ticket"],
                    "p132_values":json.dumps({"notes":"","rows":{record["id"]:{"flow":"","usage":"1.250"}}})}}
            offline_body = {"capture_id":payload["capture_id"],"author_user_id":str(users["CALIDAD"].user_id),
               "device_key":device,"form_code":"VINTO-P1-32","form_version":2,"machine_code":"MP1",
               "scope_snapshot_id":context["scopeSnapshotId"],"context_version":context["contextVersion"],
               "payload":raw,"payload_sha256":hashlib.sha256(_canonical(raw)).hexdigest()}
            received = await call("POST","/api/offline/captures",cookie=cookies["CALIDAD"],json_body=offline_body)
            self.assertEqual(received.status,201,received.text)
            self.assertTrue(received.json()["operational_registered"])
            again = await call("POST","/api/offline/captures",cookie=cookies["CALIDAD"],json_body=offline_body)
            self.assertEqual(again.status,200,again.text)
            submitted = await call("POST", endpoint, json_body=payload, cookie=cookies["CALIDAD"])
            self.assertEqual(submitted.status, 200, submitted.text)
            self.assertEqual(c.execute("SELECT bobbin_id FROM vinto_txn.capture WHERE id=%s",(payload["capture_id"],)).fetchone(),(None,))
            duplicate = await call("POST", endpoint, json_body={**payload,"capture_id":str(uuid4())}, cookie=cookies["CALIDAD"])
            self.assertEqual(duplicate.status,409,duplicate.text)
            self.assertEqual((await call("GET","/api/quality/chemicals/machines/MP3",cookie=cookies["CALIDAD"])).status,403)
            self.assertEqual(submitted.json()["capture"]["form"]["version_number"], 2)
            values = submitted.json()["capture"]["values"]["_groups"]["quimicos"]
            self.assertEqual(values[0]["unidad_medida"], "KG")
            self.assertEqual(values[0]["consumo_turno_um"], "1.250")
            self.assertNotIn("caudal_ml_min", values[0])
            replay = await call("POST", endpoint, json_body=payload, cookie=cookies["CALIDAD"])
            self.assertEqual(replay.status, 200, replay.text)
            self.assertTrue(replay.json()["already_submitted"])
            history = await call("GET", endpoint, cookie=cookies["CALIDAD"])
            self.assertEqual(history.status, 200, history.text)
            self.assertIn(payload["capture_id"], [row["id"] for row in history.json()])


if __name__ == "__main__":
    unittest.main()
