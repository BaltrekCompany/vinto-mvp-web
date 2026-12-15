"""Reusable quality chemical catalogue for P1-32; human-assigned material codes, no offline creation.

Both reads and inserts require the current effective P1-32 form grant.
"""
import re
import uuid
from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field
from app.auth.dependencies import require_permission
from app.auth.permissions import QUALITY_CAPTURE
from app.auth.service import AuthenticatedUser
from app.authz.engine import authorize
from app.authz.policies import Operation
from app.database import get_connection
from app import capture_service

FORM_CODE = "VINTO-P1-32"
CODE = re.compile(r"^[A-Z0-9][A-Z0-9._-]{0,47}$")
router = APIRouter(prefix="/api/quality/chemicals", tags=["Quimicos de Calidad"])

def normalized_code(value: str) -> str:
    result = value.strip().upper()
    if not CODE.fullmatch(result):
        raise ValueError("Codigo de insumo invalido")
    return result

def normalized_name(value: str) -> str:
    result = " ".join(value.split())
    if not 2 <= len(result) <= 180:
        raise ValueError("Nombre de insumo invalido")
    return result

class ChemicalCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    machine_code: str = Field(min_length=1, max_length=48)
    code: str = Field(min_length=1, max_length=48)
    name: str = Field(min_length=2, max_length=200)

def _grant(connection, user, machine_code, *, lock=False):
    if not re.fullmatch(r"[A-Za-z0-9_.-]{1,48}", machine_code):
        raise HTTPException(422, "Maquina invalida")
    decision = authorize(connection, user, Operation.QUALITY_BOBBIN_CAPTURE,
                         machine_code, FORM_CODE, lock=lock)
    if not decision.allowed or decision.grant_id is None:
        raise HTTPException(403, "Formulario de quimicos no autorizado")

# The general VINTO material master is the durable source of chemical identities.
# Keep the 0037 specialist table readable only for legacy P1-32 rows.
CHEMICALS_SQL = """
SELECT a.id, a.code, current.description
FROM vinto_master.article AS a
JOIN LATERAL (
    SELECT av.description, av.material_class_id
    FROM vinto_master.article_version AS av
    WHERE av.article_id=a.id ORDER BY av.version_number DESC LIMIT 1
) AS current ON true
JOIN vinto_master.material_class AS cls ON cls.id=current.material_class_id
WHERE a.is_material=true AND a.active=true AND cls.code='QUIMICOS'
UNION ALL
SELECT q.id, q.code, q.name
FROM vinto_master.quality_chemical AS q
WHERE q.active=true
  AND NOT EXISTS (SELECT 1 FROM vinto_master.article AS a WHERE a.code=q.code)
ORDER BY 2
"""

@router.get("")
def list_chemicals(machine_code: str, response: Response,
                   user: AuthenticatedUser = Depends(require_permission(QUALITY_CAPTURE)),
                   connection=Depends(get_connection)):
    response.headers["Cache-Control"] = "private, no-store"
    with connection.transaction():
        connection.execute("SET TRANSACTION READ ONLY")
        _grant(connection, user, machine_code)
        rows = connection.execute(
            CHEMICALS_SQL).fetchall()
    return {"items": [{"id": str(x[0]), "code": x[1], "name": x[2]} for x in rows]}

@router.post("", status_code=201)
def create_chemical(body: ChemicalCreate, response: Response,
                    user: AuthenticatedUser = Depends(require_permission(QUALITY_CAPTURE)),
                    connection=Depends(get_connection)):
    response.headers["Cache-Control"] = "private, no-store"
    try:
        name = normalized_name(body.name)
        code = normalized_code(body.code)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    with connection.transaction():
        _grant(connection, user, body.machine_code, lock=True)
        capture_service._lock(connection, "vinto-quality-chemical:" + code)
        prior = connection.execute(
            """SELECT a.id, a.is_material, a.active, v.description, cls.code
               FROM vinto_master.article AS a
               JOIN LATERAL (
                 SELECT av.description,av.material_class_id
                 FROM vinto_master.article_version AS av
                 WHERE av.article_id=a.id
                 ORDER BY av.version_number DESC LIMIT 1
               ) AS v ON true
               LEFT JOIN vinto_master.material_class cls ON cls.id=v.material_class_id
               WHERE a.code=%s""", (code,)).fetchone()
        if prior:
            if not prior[1] or not prior[2] or prior[4] != "QUIMICOS" or normalized_name(prior[3]).casefold() != name.casefold():
                raise HTTPException(409, "El codigo ya pertenece a otro articulo, nombre o clase de material")
            response.status_code = 200
            return {"id": str(prior[0]), "code": code, "name": prior[3], "already_exists": True}
        legacy = connection.execute(
            "SELECT id,name,active FROM vinto_master.quality_chemical WHERE code=%s",
            (code,)).fetchone()
        if legacy is not None and (not legacy[2] or normalized_name(legacy[1]).casefold() != name.casefold()):
            raise HTTPException(409, "El codigo ya existe en el catalogo historico con otro nombre")
        material_class = connection.execute(
            "SELECT id FROM vinto_master.material_class WHERE code='QUIMICOS'"
        ).fetchone()
        unit = connection.execute(
            "SELECT id FROM vinto_master.unit WHERE code='KG' AND active=true"
        ).fetchone()
        if material_class is None or unit is None:
            raise HTTPException(503, "El maestro de quimicos no esta instalado")
        chem_id = legacy[0] if legacy is not None else uuid.uuid4()
        connection.execute(
            """INSERT INTO vinto_master.article
                 (id,code,is_product,is_material,active,created_by)
               VALUES (%s,%s,false,true,true,%s)""",
            (chem_id,code,user.user_id))
        connection.execute(
            """INSERT INTO vinto_master.article_version
                 (id,article_id,version_number,description,unit_id,material_class_id,created_by)
               VALUES (%s,%s,1,%s,%s,%s,%s)""",
            (uuid.uuid4(),chem_id,name,unit[0],material_class[0],user.user_id))
    return {"id": str(chem_id), "code": code, "name": name, "already_exists": legacy is not None}
