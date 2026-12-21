"""RPROD-03A real cut: v4 history, migration 0041, v5 online and signed offline.
All data is synthetic in an ephemeral *_test database.
"""
import contextlib
import hashlib
import io
import secrets
import unittest
from datetime import datetime, timezone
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
        for form,machine in ((P111,"SINCRO_II"),(P113,"OMET_II"),(P113,"PANUELERA")):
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
            apply(self.c,self.migrations)
            apply(self.c,self.migrations)
        self.assertEqual([x for x in self.versions() if x[1]<5],old_versions)
        self.assertEqual([x[:2] for x in self.versions() if x[1]==5],[(P111,5),(P113,5)])
        # Already registered v4 retries still reconcile (no extra pallet).
        again=await self.submit(old)
        self.assertEqual(again.status,200,again.text)
        self.assertEqual(again.json()["outcome"],"duplicate")
        pending=self.body(napkins,P113,"OMET_II",device,old_prep,old_values)
        review=await self.submit(pending)
        self.assertEqual(review.status,202,review.text)
        self.assertEqual(review.json()["reason"],"form_version_changed")
        self.assertEqual((await self.submit(pending)).status,202)
        self.assertEqual(self.c.execute("SELECT count(*) FROM vinto_txn.capture WHERE id=%s",(pending["capture_id"],)).fetchone()[0],0)
        self.assertEqual(self.c.execute("SELECT request_payload FROM vinto_txn.offline_conversion_review WHERE capture_id=%s",(pending["capture_id"],)).fetchone()[0],old_values)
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
