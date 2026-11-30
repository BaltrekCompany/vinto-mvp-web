"""FOFF-03: isolated PostgreSQL 17 and HTTP regression, no production DB.

Covers actual enrollment, signed preparation + CAPTURE authority, original
production service, pallet idempotency and durable 202 receipts.
"""
import hashlib
import secrets
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch
from uuid import uuid4

from pydantic import SecretStr
from app import capture_service
from app.assignments import service as assignments_service
from app.auth.service import create_user
from app.auth.machine_form_grants import grant_machine_form
from app.config import settings
from app.ephemeral_db import build_reference_template, connect, copy_database, database_url, drop_database
from app.foff_conversion_preparation import sign_conversion_preparation
from app.foff_conversion_capture_authority import sign_conversion_capture_authority
from app.quality.offline_capture_scope import _canonical

try:
    from test_assignments_api import call
except ModuleNotFoundError:
    from tests.test_assignments_api import call

FORM="VINTO-P1-13"
MACHINE="OMET_II"
ARTICLE="11203"
SEED_PREP="01"*32
SEED_CAPTURE="02"*32
DAY=datetime(2026,10,6,16,0,tzinfo=timezone.utc)
TEMPLATE=None


def setUpModule():
    global TEMPLATE
    TEMPLATE=build_reference_template("vinto_foff03_receiver_tpl")


def tearDownModule():
    if TEMPLATE:
        drop_database(TEMPLATE)


class ConversionOfflinePg17Tests(unittest.IsolatedAsyncioTestCase):
    @classmethod
    def setUpClass(cls):
        cls.database=copy_database(TEMPLATE,"vinto_foff03_receiver")
        cls.conn=connect(cls.database)
        cls.patches=[]
        for obj,key,val in (
            (settings,"database_url",SecretStr(database_url(cls.database))),
            (settings,"offline_production_enrollment_enabled",True),
            (settings,"offline_conversion_preparation_enabled",True),
            (settings,"offline_conversion_capture_enabled",True),
            (settings,"offline_conversion_preparation_signing_seed_hex",SecretStr(SEED_PREP)),
            (settings,"offline_conversion_capture_signing_seed_hex",SecretStr(SEED_CAPTURE)),
            (settings,"work_order_line_execution_enabled",False),
            (capture_service,"_now",lambda *args:DAY),
            (assignments_service,"_now",lambda *args:DAY),
        ):
            p=patch.object(obj,key,val)
            p.start();cls.patches.append(p)
        cls.admin=create_user(cls.conn,username="foff03.data",
                              display_name="FOFF03 Administrador",profile_code="DATA_BALTREK",
                              password=secrets.token_urlsafe(24),sectors=()).user_id
        cls.users={}
        cls.passwords={}
        for role in ("JEFATURA","SUPERVISION","OPERACION"):
            password=secrets.token_urlsafe(24)
            user=create_user(cls.conn,username="foff03."+role.lower(),
                             display_name="FOFF03 "+role,profile_code=role,
                             password=password,sectors=("CONVERSION",))
            cls.users[role]=user
            cls.passwords[role]=password
        grant_machine_form(cls.conn,user_id=cls.users["OPERACION"].user_id,
                           machine_code=MACHINE,form_code=FORM,
                           actor_id=cls.admin)
        cls.cookies={}

    @classmethod
    def tearDownClass(cls):
        for p in reversed(cls.patches):p.stop()
        cls.conn.close()
        drop_database(cls.database)

    async def cookie(self,role):
        if role not in self.cookies:
            r=await call("POST","/api/auth/login",json_body={
                "username":self.users[role].username,"password":self.passwords[role]})
            self.assertEqual(r.status,200,r.text)
            self.cookies[role]=r.set_cookie_value()
        return self.cookies[role]

    async def assignment(self):
        response=await call("POST","/api/work-orders",cookie=await self.cookie("JEFATURA"),
                            json_body={"machine_code":MACHINE,"lines":[{
                                "pv_reference":"PV-FOFF03","article_code":ARTICLE,
                                "quantity":10,"due_date":"2026-11-01"}]})
        self.assertEqual(response.status,201,response.text)
        published=await call("POST",f"/api/work-orders/{response.json()['id']}/publish",
                             cookie=await self.cookie("JEFATURA"))
        self.assertEqual(published.status,200,published.text)
        order=published.json()
        activated=await call("POST","/api/assignments/activate",
            cookie=await self.cookie("SUPERVISION"),json_body={
                "work_order_id":order["id"],"baseline_line_id":order["baseline"]["lines"][0]["id"]})
        self.assertEqual(activated.status,201,activated.text)
        return order,activated.json()["assignment"]

    async def prepared(self):
        order,assignment=await self.assignment()
        device=str(uuid4())
        cookie=await self.cookie("OPERACION")
        enrolled=await call("POST","/api/offline/production/enroll",cookie=cookie,
                            json_body={"device_key":device})
        self.assertEqual(enrolled.status,200,enrolled.text)
        self.assertIsNotNone(enrolled.json()["capture_signing_pin"])
        response=await call("POST","/api/offline/production/conversion/prepare",
            cookie=cookie,json_body={
                "device_key":device,"assignment_id":assignment["id"],"form_code":FORM})
        self.assertEqual(response.status,200,response.text)
        prepared=response.json()
        self.assertTrue(prepared["captureEnabled"])
        self.assertEqual(prepared["referencePackage"]["form_code"],FORM)
        return order,assignment,device,prepared,cookie

    def body(self,assignment,device,prepared,capture_id=None):
        values={"tipo_bobina":"BC-1229-210","numero_bobina":"BOB-FOFF03",
                "saldo_inicial_kg":"15","ingreso_kg":"20",
                "saldo_final_kg":"5","cantidad_jabas":10,
                "hora_inicio":"08:15","hora_fin":"09:05"}
        return {"capture_id":capture_id or str(uuid4()),
                "author_user_id":str(self.users["OPERACION"].user_id),
                "device_key":device,"assignment_id":assignment["id"],
                "machine_code":MACHINE,"form_code":FORM,"form_version":4,
                "scope_snapshot_id":prepared["envelope"]["payload"]["snapshot_id"],
                "payload_sha256":hashlib.sha256(_canonical(values)).hexdigest(),
                "values":values,"preparation":prepared["envelope"],
                "capture_authority":prepared["captureAuthority"],
                "reference_package":prepared["referencePackage"]}

    async def submit(self,cookie,body):
        return await call("POST","/api/offline/production/conversion/captures",
                          cookie=cookie,json_body=body)

    async def test_p113_201_duplicate_200_and_second_capture_no_duplicate_pallet(self):
        order,assignment,device,prepared,cookie=await self.prepared()
        body=self.body(assignment,device,prepared)
        first=await self.submit(cookie,body)
        self.assertEqual(first.status,201,first.text)
        self.assertTrue(first.json()["operational_registered"])
        retry=await self.submit(cookie,body)
        self.assertEqual(retry.status,200,retry.text)
        self.assertEqual(retry.json()["outcome"],"duplicate")
        n=self.conn.execute(
            "SELECT count(*) FROM vinto_txn.production_pallet WHERE work_order_id=%s",
            (order["id"],)).fetchone()[0]
        self.assertEqual(n,1)
        again=self.body(assignment,device,prepared)
        again["values"]["numero_bobina"]="BOB-FOFF03-SECOND"
        again["payload_sha256"]=hashlib.sha256(_canonical(again["values"])).hexdigest()
        second=await self.submit(cookie,again)
        self.assertEqual(second.status,201,second.text)
        self.assertEqual(self.conn.execute(
            "SELECT count(*) FROM vinto_txn.production_pallet WHERE work_order_id=%s",
            (order["id"],)).fetchone()[0],2)

    async def test_reused_capture_id_with_different_payload_fails_closed(self):
        order,assignment,device,prepared,cookie=await self.prepared()
        body=self.body(assignment,device,prepared)
        accepted=await self.submit(cookie,body)
        self.assertEqual(accepted.status,201,accepted.text)
        forged=self.body(assignment,device,prepared,capture_id=body["capture_id"])
        forged["values"]["numero_bobina"]="BOB-FOFF03-CONFLICT"
        forged["payload_sha256"]=hashlib.sha256(_canonical(forged["values"])).hexdigest()
        rejected=await self.submit(cookie,forged)
        self.assertEqual(rejected.status,409,rejected.text)
        self.assertEqual(self.conn.execute(
            "SELECT count(*) FROM vinto_txn.production_pallet WHERE work_order_id=%s",
            (order["id"],)).fetchone()[0],1)
        # An unchanged retry still reconciles idempotently after a conflict.
        repeated=await self.submit(cookie,body)
        self.assertEqual(repeated.status,200,repeated.text)
        self.assertEqual(repeated.json()["payload_sha256"],body["payload_sha256"])

    async def test_expired_authority_gets_202_persisted_review_not_pallet(self):
        order,assignment,device,prepared,cookie=await self.prepared()
        original=prepared["envelope"]["payload"]["context"]
        old=datetime.now(timezone.utc)-timedelta(hours=14)
        prep=sign_conversion_preparation(
            seed_hex=SEED_PREP,user_id=str(self.users["OPERACION"].user_id),
            device_key=device,context=original,now=old)
        authority=sign_conversion_capture_authority(
            seed_hex=SEED_CAPTURE,user_id=str(self.users["OPERACION"].user_id),
            device_key=device,snapshot_id=prep["payload"]["snapshot_id"],
            assignment_id=assignment["id"],machine_code=MACHINE,form_code=FORM,
            form_version=4,grant_id=prepared["captureAuthority"]["payload"]["grant_id"],
            reference_sha256=original["reference_sha256"],now=old)
        data=self.body(assignment,device,prepared)
        data["preparation"]=prep
        data["capture_authority"]=authority
        data["scope_snapshot_id"]=prep["payload"]["snapshot_id"]
        first=await self.submit(cookie,data)
        self.assertEqual(first.status,202,first.text)
        self.assertFalse(first.json()["operational_registered"])
        reconciled=await call("GET",f"/api/offline/production/conversion/captures/{data['capture_id']}",cookie=cookie)
        self.assertEqual(reconciled.status,200,reconciled.text)
        self.assertEqual(reconciled.json()["outcome"],"review")
        self.assertEqual(reconciled.json()["payload_sha256"],data["payload_sha256"])
        self.assertFalse(reconciled.json()["operational_registered"])
        again=await self.submit(cookie,data)
        self.assertEqual(again.status,202,again.text)
        self.assertEqual(self.conn.execute(
            "SELECT count(*) FROM vinto_txn.offline_conversion_review WHERE capture_id=%s",
            (data["capture_id"],)).fetchone()[0],1)
        self.assertEqual(self.conn.execute(
            "SELECT count(*) FROM vinto_txn.production_pallet WHERE work_order_id=%s",
            (order["id"],)).fetchone()[0],0)
        with self.assertRaises(Exception):
            with self.conn.transaction():
                self.conn.execute("DELETE FROM vinto_txn.offline_conversion_review WHERE capture_id=%s",
                                  (data["capture_id"],))
