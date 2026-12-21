"""PG17 proof of recipe-unit authority and authorization, using only a disposable database."""
import secrets
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch
from pydantic import SecretStr
from app import capture_service
from app.assignments import service as assignments_service
from app.auth.service import create_user
from app.auth.machine_form_grants import grant_machine_form
from app.capture_errors import CaptureValidationError
from app.config import settings
from app.conversion_material_units import material_units, validate_consumption_units
from app.ephemeral_db import build_reference_template, connect, drop_database, database_url
from app.p111_recipe_policy import recipe_codes
try:
    from test_assignments_api import call
except ModuleNotFoundError:
    from tests.test_assignments_api import call

DAY = datetime(2026, 10, 6, 16, tzinfo=timezone.utc)
FORM = "VINTO-P1-11"
PRODUCT = "10327"


class ConversionUnitsPG17(unittest.IsolatedAsyncioTestCase):
    @classmethod
    def setUpClass(cls):
        cls.db = build_reference_template("vinto_rprod03a")
        cls.addClassCleanup(drop_database, cls.db)
        cls.connection = connect(cls.db)
        cls.addClassCleanup(cls.connection.close)
        # Reference import is after schema migrations on disposable CI. Match
        # the existing P132 production-like master fixture, not a live VPS.
        migrations = Path(__file__).resolve().parents[1] / "migrations"
        for name in ("0038_p132_official_chemical_master.sql", "0040_p132_recipe_material_master.sql"):
            cls.connection.execute((migrations / name).read_text(encoding="utf-8"), prepare=False)
        db_patch = patch.object(settings,"database_url",SecretStr(database_url(cls.db)))
        db_patch.start(); cls.addClassCleanup(db_patch.stop)
        flag = patch.object(settings,"work_order_line_execution_enabled",False)
        flag.start(); cls.addClassCleanup(flag.stop)
        cls.users = {}
        for name, profile, sectors in (("jefe","JEFATURA",("CONVERSION",)),("super","SUPERVISION",("CONVERSION",)),
              ("operator","OPERACION",("CONVERSION",)),("ungranted","OPERACION",("CONVERSION",)),("outside","OPERACION",("BOBINAS",)),("admin","DATA_BALTREK",())):
            password = "units-"+secrets.token_urlsafe(18)
            user = create_user(cls.connection,username="rprod03a."+name,display_name=name,profile_code=profile,password=password,sectors=sectors)
            cls.users[name] = (user,password)
        assert grant_machine_form(cls.connection,user_id=cls.users["operator"][0].user_id,machine_code="SINCRO_II",form_code=FORM,actor_id=cls.users["admin"][0].user_id)

    async def test_online_recipe_scope_and_real_master_ums(self):
        for target in (capture_service, assignments_service):
            clock=patch.object(target,"_now",return_value=DAY)
            clock.start();self.addCleanup(clock.stop)
        cookies={}
        for key,(user,pw) in self.users.items():
            login=await call("POST","/api/auth/login",json_body={"username":user.username,"password":pw})
            self.assertEqual(login.status,200,login.text)
            cookies[key]=login.set_cookie_value()
        order=await call("POST","/api/work-orders",cookie=cookies["jefe"],json_body={"machine_code":"SINCRO_II","lines":[{"pv_reference":"PV-UNITS","article_code":PRODUCT,"quantity":10,"due_date":"2026-11-01"}]})
        self.assertEqual(order.status,201,order.text)
        pub=await call("POST",f"/api/work-orders/{order.json()['id']}/publish",cookie=cookies["jefe"])
        self.assertEqual(pub.status,200,pub.text)
        wo=pub.json()
        active=await call("POST","/api/assignments/activate",cookie=cookies["super"],json_body={"work_order_id":wo["id"],"baseline_line_id":wo["baseline"]["lines"][0]["id"]})
        self.assertEqual(active.status,201,active.text)
        assigned=active.json()["assignment"]
        url="/api/production/conversion-materials?assignment_id="+assigned["id"]+"&form_code="+FORM
        self.assertEqual((await call("GET",url)).status,401)
        for key in ("jefe","super","ungranted","outside"):
            response=await call("GET",url,cookie=cookies[key])
            self.assertIn(response.status,(403,404),response.text)
        response=await call("GET",url,cookie=cookies["operator"])
        self.assertEqual(response.status,200,response.text)
        result=response.json()
        self.assertEqual(result["article_code"],PRODUCT)
        self.assertEqual(result["assignment_id"],assigned["id"])
        self.assertEqual(set(x["code"] for x in result["items"]),set(recipe_codes()[PRODUCT]))
        self.assertEqual(result["missing_codes"],[])
        self.assertIn(("M3-3038","KG"),[(x["code"],x["unit"]) for x in result["items"]])
        self.assertEqual((await call("GET",url.replace(FORM,"VINTO-P1-13"),cookie=cookies["operator"])).status,404)
        # A real non-KG recipe item must keep its actual UM, even where KG was
        # historically shown. The validator must refuse forged KG or no unit.
        nonkg={code:unit for code,unit in self.connection.execute("SELECT a.code,u.code FROM vinto_master.article a JOIN vinto_master.article_version av ON av.article_id=a.id JOIN vinto_master.unit u ON u.id=av.unit_id WHERE a.active AND a.is_material AND u.active AND u.code<>'KG'").fetchall()}
        hit=next((product,code,nonkg[code]) for product,codes in recipe_codes().items() for code in codes if code in nonkg)
        product,code,unit=hit
        self.assertIn((code,unit),[(x["code"],x["unit"]) for x in material_units(self.connection,product)["items"]])
        values={"tipo_bobina":code,"unidad_medida":unit}
        validate_consumption_units(self.connection,article_code=product,form_code="VINTO-P1-13",values=values)
        with self.assertRaises(CaptureValidationError):
            validate_consumption_units(self.connection,article_code=product,form_code="VINTO-P1-13",values={**values,"unidad_medida":"KG"})
