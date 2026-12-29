"""RPROD-03A real cut: v4 history, migration 0041, v5 online and signed offline.
All data is synthetic in an ephemeral *_test database.
"""
import contextlib
import hashlib
import io
import secrets
import unittest
from datetime import datetime, timezone
from decimal import Decimal
from pypdf import PdfReader
from unittest.mock import patch
from uuid import uuid4

from pydantic import SecretStr
from app import capture_service
from app.assignments import service as assignment_service
from app.auth.service import create_user
from app.auth.machine_form_grants import grant_machine_form
from app.config import settings
from app.ephemeral_db import create_database, connect, drop_database, database_url
from app.quality.offline_capture_scope import _canonical
from app.seed import reference
from app.seed.bundle import load_bundle
from migrate import apply, read_migrations
try:
    from test_assignments_api import call
except ModuleNotFoundError:
    from tests.test_assignments_api import call

DAY=datetime(2026,10,6,16,tzinfo=timezone.utc)
P111="VINTO-P1-11"
P113="VINTO-P1-13"
P112="VINTO-P1-12"
PATH="/api/offline/production/conversion/captures"


class V5ProductionCut(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.db=f"vinto_rprod03v5_{uuid4().hex[:10]}_test"
        create_database(self.db)
        self.addCleanup(drop_database,self.db)
        self.c=connect(self.db)
        self.addCleanup(self.c.close)
        self.migrations=read_migrations()
        with contextlib.redirect_stdout(io.StringIO()):
            apply(self.c,self.migrations[:37])
        reference.apply(self.c,load_bundle())
        with contextlib.redirect_stdout(io.StringIO()):
            apply(self.c,self.migrations[:40])
        for obj,key,value in (
            (settings,"database_url",SecretStr(database_url(self.db))),
            (settings,"offline_production_enrollment_enabled",True),
            (settings,"offline_conversion_preparation_enabled",True),
            (settings,"offline_conversion_capture_enabled",True),
            (settings,"offline_conversion_preparation_signing_seed_hex",SecretStr("01"*32)),
            (settings,"offline_conversion_capture_signing_seed_hex",SecretStr("02"*32)),
            (settings,"work_order_line_execution_enabled",False),
            (capture_service,"_now",lambda *args:DAY),
            (assignment_service,"_now",lambda *args:DAY),
        ):
            p=patch.object(obj,key,value);p.start();self.addCleanup(p.stop)
        self.users={}
        self.cookies={}
        for profile in ("DATA_BALTREK","JEFATURA","SUPERVISION","OPERACION"):
            password=secrets.token_urlsafe(24)
            user=create_user(self.c,username="v5."+profile.lower(),display_name=profile,profile_code=profile,
                             password=password,sectors=() if profile=="DATA_BALTREK" else ("CONVERSION",))
            self.users[profile]=(user,password)
        outside_password=secrets.token_urlsafe(24)
        outside=create_user(self.c,username="v5.outside",display_name="Outside",profile_code="JEFATURA",
                            password=outside_password,sectors=("REBOBINADO",))
        self.users["OUTSIDE"]=(outside,outside_password)
        for form,machine in ((P111,"SINCRO_II"),(P113,"OMET_II"),(P113,"PANUELERA"),(P112,"GAMBINI"),(P111,"GAMBINI")):
            grant_machine_form(self.c,user_id=self.users["OPERACION"][0].user_id,machine_code=machine,form_code=form,
                               actor_id=self.users["DATA_BALTREK"][0].user_id)

    async def cookie(self,role):
        if role not in self.cookies:
            user,password=self.users[role]
            response=await call("POST","/api/auth/login",json_body={"username":user.username,"password":password})
            self.assertEqual(response.status,200,response.text)
            self.cookies[role]=response.set_cookie_value()
        return self.cookies[role]

    async def assignment(self,machine,article):
        answer=await call("POST","/api/work-orders",cookie=await self.cookie("JEFATURA"),
                          json_body={"machine_code":machine,"lines":[{"pv_reference":"PV-V5","article_code":article,
                          "quantity":10,"due_date":"2026-11-01"}]})
        self.assertEqual(answer.status,201,answer.text)
        answer=await call("POST",f"/api/work-orders/{answer.json()['id']}/publish",cookie=await self.cookie("JEFATURA"))
        self.assertEqual(answer.status,200,answer.text)
        order=answer.json()
        active=await call("POST","/api/assignments/activate",cookie=await self.cookie("SUPERVISION"),
                          json_body={"work_order_id":order["id"],"baseline_line_id":order["baseline"]["lines"][0]["id"]})
        self.assertEqual(active.status,201,active.text)
        return active.json()["assignment"]["id"]

    async def prepared(self,assignment,form,device):
        cookie=await self.cookie("OPERACION")
        response=await call("POST","/api/offline/production/enroll",cookie=cookie,json_body={"device_key":device})
        self.assertEqual(response.status,200,response.text)
        response=await call("POST","/api/offline/production/conversion/prepare",cookie=cookie,
                            json_body={"device_key":device,"assignment_id":assignment,"form_code":form})
        self.assertEqual(response.status,200,response.text)
        p=response.json();self.assertTrue(p["captureEnabled"])
        return p

    def body(self,assignment,form,machine,device,prep,values):
        return {"capture_id":str(uuid4()),"author_user_id":str(self.users["OPERACION"][0].user_id),
                "assignment_id":assignment,"device_key":device,"machine_code":machine,"form_code":form,
                "form_version":prep["referencePackage"]["form_version"],"values":values,
                "scope_snapshot_id":prep["envelope"]["payload"]["snapshot_id"],
                "payload_sha256":hashlib.sha256(_canonical(values)).hexdigest(),
                "preparation":prep["envelope"],"capture_authority":prep["captureAuthority"],
                "reference_package":prep["referencePackage"]}

    async def submit(self,body):
        return await call("POST",PATH,cookie=await self.cookie("OPERACION"),json_body=body)

    async def online(self,body):
        return await call("POST","/api/captures",cookie=await self.cookie("OPERACION"),json_body=body)

    def versions(self):
        return self.c.execute("""SELECT f.code,fv.version_number,fv.id,fv.definition_checksum FROM vinto_config.form f
            JOIN vinto_config.form_version fv ON fv.form_id=f.id WHERE f.code IN ('VINTO-P1-11','VINTO-P1-13')
            ORDER BY f.code,fv.version_number""").fetchall()

    async def assert_version_review(self, body):
        """An old signed package remains reviewable, never a production capture."""
        def counts():
            return tuple(self.c.execute("SELECT count(*) FROM vinto_txn."+table).fetchone()[0]
                         for table in ("capture", "capture_detail", "capture_group_row", "production_pallet"))

        before=counts()
        capture_id=body["capture_id"]
        path=f"{PATH}/{capture_id}"
        expected={"capture_id":capture_id,"payload_sha256":body["payload_sha256"],
                  "outcome":"review","reason":"form_version_changed","operational_registered":False}
        for _ in range(2):
            review=await self.submit(body)
            self.assertEqual(review.status,202,review.text)
            self.assertEqual({key:review.json()[key] for key in expected},expected)
            self.assertTrue(review.json()["technical_acceptance"])
            receipt=await call("GET",path,cookie=await self.cookie("OPERACION"))
            self.assertEqual(receipt.status,200,receipt.text)
            self.assertTrue(receipt.json()["found"])
            self.assertEqual({key:receipt.json()[key] for key in expected},expected)
            self.assertEqual(self.c.execute(
                "SELECT request_payload,payload_sha256,form_version,reason FROM vinto_txn.offline_conversion_review WHERE capture_id=%s",
                (capture_id,)).fetchall(),[(body["values"],body["payload_sha256"],body["form_version"],"form_version_changed")])
            self.assertEqual(counts(),before)
        self.assertEqual((await call("GET",path)).status,401)
        self.assertEqual(self.c.execute("SELECT count(*) FROM vinto_txn.capture WHERE id=%s",(capture_id,)).fetchone()[0],0)

    async def test_both_forms_and_safe_offline_cut(self):
        old_versions=self.versions()
        napkins=await self.assignment("OMET_II","11203")
        device=str(uuid4())
        old_prep=await self.prepared(napkins,P113,device)
        self.assertEqual(old_prep["referencePackage"]["form_version"],4)
        old_values={"tipo_bobina":"BC-1229-210","numero_bobina":"V4","ingreso_kg":"12","cantidad_jabas":3}
        old=self.body(napkins,P113,"OMET_II",device,old_prep,old_values)
        self.assertEqual((await self.submit(old)).status,201)
        with contextlib.redirect_stdout(io.StringIO()):
            apply(self.c,self.migrations[:41])
            apply(self.c,self.migrations[:41])
        self.assertEqual([x for x in self.versions() if x[1]<5],old_versions)
        self.assertEqual([x[:2] for x in self.versions() if x[1]==5],[(P111,5),(P113,5)])
        # Already registered v4 retries still reconcile (no extra pallet).
        again=await self.submit(old)
        self.assertEqual(again.status,200,again.text)
        self.assertEqual(again.json()["outcome"],"duplicate")
        pending=self.body(napkins,P113,"OMET_II",device,old_prep,old_values)
        await self.assert_version_review(pending)
        # P113 new signed references with pallet, no KG relabel.
        fresh=await self.prepared(napkins,P113,str(uuid4()))
        self.assertEqual(fresh["referencePackage"]["form_version"],5)
        refs=fresh["referencePackage"]["references"]
        self.assertTrue(refs["recipe_material_units"])
        chosen,unit=next(iter(refs["recipe_material_units"].items()))
        values={"tipo_bobina":chosen,"numero_bobina":"V5","unidad_medida":unit,"ingreso_um":"4","cantidad_jabas":2}
        v5=self.body(napkins,P113,"OMET_II",fresh["envelope"]["payload"]["device_key"],fresh,values)
        forged=self.body(napkins,P113,"OMET_II",v5["device_key"],fresh,{**values,"unidad_medida":"INVALID"})
        self.assertEqual((await self.submit(forged)).status,422)
        accepted=await self.submit(v5)
        self.assertEqual(accepted.status,201,accepted.text)
        self.assertEqual((await self.submit(v5)).status,200)
        for capture_id,version,field in ((old["capture_id"],4,"ingreso_kg"),(v5["capture_id"],5,"ingreso_um")):
            record=await call("GET",f"/api/captures/{capture_id}",cookie=await self.cookie("OPERACION"))
            self.assertEqual(record.status,200,record.text)
            self.assertEqual(record.json()["form"]["version_number"],version)
            self.assertIn(field,record.json()["values"])
            self.assertEqual("unidad_medida" in record.json()["values"],version==5)
        # Real non-KG conversion recipe: 11503 in PANUELERA has 9991 in UN.
        # It has no Pack nominal weight; consumption-only remains available.
        special=await self.assignment("PANUELERA","11503")
        special_device=str(uuid4())
        special_prep=await self.prepared(special,P113,special_device)
        self.assertEqual(special_prep["referencePackage"]["references"]["recipe_material_units"]["9991"],"UN")
        unit_values={"tipo_bobina":"9991","numero_bobina":"CAJA-V5","unidad_medida":"UN","ingreso_um":"12"}
        un_capture=self.body(special,P113,"PANUELERA",special_device,special_prep,unit_values)
        accepted=await self.submit(un_capture)
        self.assertEqual(accepted.status,201,accepted.text)
        self.assertEqual((await self.submit(un_capture)).status,200)
        un_online={"capture_id":str(uuid4()),"form_code":P113,"assignment_id":special,"device_key":str(uuid4()),"values":unit_values}
        accepted=await self.online(un_online)
        self.assertEqual(accepted.status,201,accepted.text)
        self.assertEqual(accepted.json()["capture"]["values"]["unidad_medida"],"UN")
        # P111: real recipe 10327 materials have KG in this master snapshot.
        # Test mixed units in the pure suite; never falsify the authoritative catalog.
        paper=await self.assignment("SINCRO_II","10327")
        url=f"/api/production/conversion-materials?assignment_id={paper}&form_code={P111}"
        materials=await call("GET",url,cookie=await self.cookie("OPERACION"))
        self.assertEqual(materials.status,200,materials.text)
        master=materials.json()
        self.assertEqual(master["form_version"],5)
        by_unit={item["unit"]:item["code"] for item in master["items"]}
        self.assertIn("KG",by_unit)
        kg_codes=[m["code"] for m in master["items"] if m["unit"]=="KG"]
        self.assertGreaterEqual(len(kg_codes),2)
        rows=[{"posicion":"no_aplica","tipo_material":code,"numero_bobina":f"V5-{i}",
               "unidad_medida":"KG","saldo_inicial_um":"10","ingreso_um":"3","saldo_final_um":"2"} for i,code in enumerate(kg_codes[:2])]
        payload={"capture_id":str(uuid4()),"form_code":P111,"assignment_id":paper,"device_key":str(uuid4()),"values":{"_groups":{"bobinas":rows}}}
        bad={**payload,"capture_id":str(uuid4()),"values":{"_groups":{"bobinas":[{**rows[1],"unidad_medida":"UN"}]}}}
        self.assertEqual((await self.online(bad)).status,422)
        actual=await self.online(payload)
        self.assertEqual(actual.status,201,actual.text)
        self.assertEqual((await self.online(payload)).status,200)
        stored=actual.json()["capture"]
        self.assertEqual(stored["form"]["version_number"],5)
        self.assertEqual([r["unidad_medida"] for r in stored["values"]["_groups"]["bobinas"]],["KG","KG"])
        # Same v5 P111 contract via independently signed preparation.
        offline_device=str(uuid4())
        p111_prep=await self.prepared(paper,P111,offline_device)
        offline=self.body(paper,P111,"SINCRO_II",offline_device,p111_prep,payload["values"])
        accepted=await self.submit(offline)
        self.assertEqual(accepted.status,201,accepted.text)
        self.assertEqual((await self.submit(offline)).status,200)


        # RPROD-03B: exercise both production/consumption mappings through real HTTP
        # on the same migrated database, including actual replays and v4 review.
        gambini=await self.assignment("GAMBINI","10351")  # official nominal weight 1.74 kg/jaba
        paper_production={"capture_id":str(uuid4()),"form_code":P112,"assignment_id":gambini,
                          "device_key":str(uuid4()),"values":{"cantidad_jabas":2,"hora_inicio":"08:15","hora_fin":"09:05"}}
        first=await self.online(paper_production)
        self.assertEqual(first.status,201,first.text)
        self.assertEqual((await self.online(paper_production)).status,200)
        second=await self.online({**paper_production,"capture_id":str(uuid4()),"values":{**paper_production["values"],"cantidad_jabas":3}})
        self.assertEqual(second.status,201,second.text)
        gambini_material={"capture_id":str(uuid4()),"form_code":P111,"assignment_id":gambini,"device_key":str(uuid4()),
                          "values":{"_groups":{"bobinas":[{"posicion":"no_aplica","tipo_material":"9483",
                          "numero_bobina":"RPROD-PRIVATE-LABEL","unidad_medida":"KG","ingreso_um":"6","saldo_final_um":"1"}]}}}
        added=await self.online(gambini_material)
        self.assertEqual(added.status,201,added.text)
        self.assertEqual((await self.online(gambini_material)).status,200)
        day=first.json()["capture"]["operating_date"]
        path="/api/reports/conversion-production"

        async def query(machine, role="JEFATURA", pdf=False, date=day):
            url=path+("/pdf" if pdf else "")+f"?date={date}&machine={machine}"
            return await call("GET",url,cookie=await self.cookie(role))

        for ext in ("","/pdf"):
            url=path+ext+f"?date={day}&machine=GAMBINI"
            self.assertEqual((await call("GET",url)).status,401)
            for role in ("OPERACION","DATA_BALTREK","OUTSIDE"):
                self.assertEqual((await call("GET",url,cookie=await self.cookie(role))).status,403)

        def counts():
            return tuple(self.c.execute("SELECT count(*) FROM vinto_txn."+t).fetchone()[0]
                         for t in ("capture","capture_detail","capture_group_row","production_pallet","offline_conversion_review"))
        before=counts()
        reports=[]
        for role in ("JEFATURA","SUPERVISION"):
            reply=await query("GAMBINI",role)
            self.assertEqual(reply.status,200,reply.text)
            reports.append(reply.json())
        self.assertEqual(reports[0],reports[1])
        p=reports[0]["shifts"][0]["products"][0]
        self.assertEqual(p["article_code"],"10351")
        self.assertEqual((p["production"]["pallets"],p["production"]["jabas"],Decimal(p["production"]["weight_kg"])),(2,5,Decimal("8.70")))
        self.assertEqual([(m["code"],m["unit"],Decimal(m["quantity"])) for m in p["materials"]],[("9483","KG",Decimal(5))])
        self.assertEqual(p["pending_materials"],[])
        self.assertEqual({t["unit"]:Decimal(t["quantity"]) for t in p["expertus_material_totals"]},{"KG":Decimal(5)})
        pdf=await query("GAMBINI","SUPERVISION",pdf=True)
        self.assertEqual(pdf.status,200,pdf.text)
        self.assertTrue(pdf.body.startswith(b"%PDF-"))
        pdf_text="\n".join(page.extract_text() or "" for page in PdfReader(io.BytesIO(pdf.body)).pages)
        for text in ("10351","9483","Cantidad total UM","5 KG",p["production"]["weight_kg"]+" kg"):
            self.assertIn(text,pdf_text)
        self.assertNotIn("RPROD-PRIVATE-LABEL",pdf_text)
        self.assertNotIn(paper_production["capture_id"],pdf_text)
        # Two signed P1-13 captures (v4 and v5) created exactly one pallet each;
        # a 202 old-version technical review and duplicate retries add nothing.
        reply=await query("OMET_II")
        self.assertEqual(reply.status,200,reply.text)
        p=reply.json()["shifts"][0]["products"][0]
        self.assertEqual(p["article_code"],"11203")
        self.assertEqual((p["production"]["pallets"],p["production"]["jabas"]),(2,5))
        by_code={m["code"]:Decimal(m["quantity"]) for m in p["materials"]}
        expected={"BC-1229-210":Decimal(12)}
        expected[chosen]=expected.get(chosen,Decimal(0))+Decimal(4)
        self.assertEqual(by_code,expected)
        special_report=await query("PANUELERA")
        self.assertEqual(special_report.status,200,special_report.text)
        p=special_report.json()["shifts"][0]["products"][0]
        self.assertEqual(p["article_code"],"11503")
        self.assertEqual((p["production"]["pallets"],p["production"]["jabas"]),(0,0))
        self.assertEqual(p["materials"][0]["unit"],"UN")
        self.assertEqual(Decimal(p["materials"][0]["quantity"]),24)
        self.assertEqual(p["expertus_material_totals"],[{"unit":"UN","quantity":p["materials"][0]["quantity"]}])
        p111_report=await query("SINCRO_II")
        self.assertEqual(p111_report.status,200,p111_report.text)
        p=p111_report.json()["shifts"][0]["products"][0]
        self.assertIsNone(p["production"]["pallets"])
        self.assertEqual({m["code"]:Decimal(m["quantity"]) for m in p["materials"]},{code:Decimal(22) for code in kg_codes[:2]})
        empty=await query("GAMBINI",date="2026-10-07")
        self.assertEqual(empty.status,200,empty.text)
        self.assertEqual(empty.json()["shifts"],[])
        self.assertEqual((await query("COPASA")).status,422)
        self.assertEqual(counts(),before)

        # OFFOP-FIX-03: preserve all v5 versions and activate v6 only after
        # the original release assertions above have passed.
        v5_versions=self.versions()
        with contextlib.redirect_stdout(io.StringIO()):
            apply(self.c,self.migrations)
            apply(self.c,self.migrations)
        self.assertEqual([v for v in self.versions() if v[1]<6],v5_versions)
        self.assertEqual([v[:2] for v in self.versions() if v[1]==6],[(P113,6)])
        old_pending=self.body(napkins,P113,"OMET_II",v5["device_key"],fresh,values)
        await self.assert_version_review(old_pending)
        new_device=str(uuid4())
        v6_prep=await self.prepared(napkins,P113,new_device)
        self.assertEqual(v6_prep["referencePackage"]["form_version"],6)
        production=self.body(napkins,P113,"OMET_II",new_device,v6_prep,{"cantidad_jabas":2})
        accepted=await self.submit(production)
        self.assertEqual(accepted.status,201,accepted.text)
        self.assertEqual((await self.submit(production)).status,200)
        online={"capture_id":str(uuid4()),"form_code":P113,"assignment_id":napkins,
                "device_key":str(uuid4()),"values":{"cantidad_jabas":1}}
        registered=await self.online(online)
        self.assertEqual(registered.status,201,registered.text)
        self.assertEqual(registered.json()["capture"]["form"]["version_number"],6)
        invalid={**online,"capture_id":str(uuid4()),"values":{"ingreso_um":"2"}}
        self.assertEqual((await self.online(invalid)).status,422)
        report=await query("OMET_II")
        self.assertEqual(report.status,200,report.text)
        p=report.json()["shifts"][0]["products"][0]
        self.assertEqual((p["production"]["pallets"],p["production"]["jabas"]),(4,8))
        self.assertEqual({m["code"]:Decimal(m["quantity"]) for m in p["materials"]},expected)
        self.assertEqual(p["pending_materials"],[])

        # OFFOP-FIX-02: inspect real published catalog after 0043 on the
        # already migrated isolated database; no new production-like writes.
        await self.assert_operation_catalog_parity()

    async def assert_operation_catalog_parity(self):
        from app.foff_bobinas_references import BOBINAS_CODES, bobinas_reference_bundle
        from app.foff_rebobinado_references import REBOBINADO_CODES, rebobinado_reference_bundle
        from app.foff_conversion_references import CONVERSION_CODES, _fields
        from app.authz.policies import Operation, policy_for
        from app.quality.offline_capture_scope import FORM_OPERATION

        admitted = {"BOBINAS": BOBINAS_CODES, "REBOBINADO": REBOBINADO_CODES,
                    "CONVERSION": CONVERSION_CODES}
        self.assertEqual(set().union(*admitted.values()),
                         policy_for(Operation.PRODUCTION_CAPTURE).admitted() |
                         policy_for(Operation.BOBBIN_PRODUCTION).admitted())
        for operation in (Operation.QUALITY_MACHINE_CAPTURE, Operation.QUALITY_BOBBIN_CAPTURE):
            self.assertEqual({code for code, op in FORM_OPERATION.items() if op == operation.value},
                             policy_for(operation).admitted())
        password = secrets.token_urlsafe(24)
        operator = create_user(self.c, username="offop.matrix", display_name="OFFOP matrix",
                               profile_code="OPERACION", password=password, sectors=tuple(admitted))
        login = await call("POST", "/api/auth/login",
                           json_body={"username": operator.username, "password": password})
        self.assertEqual(login.status, 200, login.text)
        cookie = login.set_cookie_value()
        online = "/api/production/machines"
        offline = "/api/offline/production/offers"
        catalog = await call("GET", online, cookie=cookie)
        self.assertEqual(catalog.status, 200, catalog.text)

        def entries(data):
            return [(s["code"], m["code"], f) for s in data["sectors"] for m in s["machines"]
                    for f in [*m["forms"], *(m.get("bobbin_forms") or [])]]

        rows = entries(catalog.json())
        self.assertEqual(len({(sector, machine) for sector, machine, _ in rows}), 18)
        self.assertTrue(rows)
        self.assertTrue(all(f.get("eligible") is False for _, _, f in rows))
        empty = await call("GET", offline, cookie=cookie)
        self.assertEqual(empty.status, 200, empty.text)
        self.assertEqual(empty.json()["offers"], [])
        self.assertNotIn("VINTO-P1-05", {f["code"] for _, _, f in rows})
        for sector, machine, f in rows:
            code = f["code"]
            self.assertIn(code, admitted[sector])
            grant_machine_form(self.c, user_id=operator.user_id, machine_code=machine, form_code=code,
                               actor_id=self.users["DATA_BALTREK"][0].user_id)
            machine_id = self.c.execute("SELECT id FROM vinto_master.machine WHERE code=%s", (machine,)).fetchone()[0]
            version_id = capture_service.published_form_version(self.c, code, machine_id)
            if sector == "CONVERSION":
                definition = _fields(self.c, version_id)
            else:
                bundle = bobinas_reference_bundle if sector == "BOBINAS" else rebobinado_reference_bundle
                definition = bundle(self.c, machine_id=machine_id, machine_code=machine,
                                    article_code="OFFOP-MATRIX", form_code=code,
                                    form_version=f["version_number"])["bundle"]["definition"]
            self.assertEqual(definition["name"], f["name"])
            self.assertEqual({(x["key"], x["label"], x["required"]) for x in definition["fields"]},
                             set(self.c.execute(
                                 "SELECT key,label,required FROM vinto_config.field_definition WHERE form_version_id=%s AND source='manual'",
                                 (version_id,)).fetchall()))
            self.assertEqual({(x["code"], x["label"]) for x in definition["groups"]},
                             set(self.c.execute(
                                 "SELECT code,label FROM vinto_config.field_group WHERE form_version_id=%s",
                                 (version_id,)).fetchall()))
        catalog = await call("GET", online, cookie=cookie)
        actual = await call("GET", offline, cookie=cookie)
        self.assertEqual(catalog.status, 200, catalog.text)
        self.assertEqual(actual.status, 200, actual.text)
        updated = entries(catalog.json())
        self.assertTrue(all(f.get("eligible") is True for _, _, f in updated))
        expected = {(sector, machine, f["code"], f["version_number"], f["name"]) for sector, machine, f in updated}
        offers = actual.json()["offers"]
        self.assertFalse(actual.json()["captureEnabled"])
        self.assertEqual(len(offers), len(expected))
        self.assertEqual({(o["sectorCode"], o["machineCode"], o["formCode"], o["formVersion"], o["formName"])
                          for o in offers}, expected)
