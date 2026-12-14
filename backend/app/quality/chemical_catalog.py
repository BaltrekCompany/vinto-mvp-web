"""Reusable quality chemical catalogue for P1-32; no offline creation.

Both reads and inserts require the current effective P1-32 form grant.
"""
import hashlib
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

def generated_code(name: str) -> str:
    """Stable server-generated code: equivalent names cannot create duplicate chemicals."""
    canonical = normalized_name(name).casefold()
    return "Q-" + hashlib.sha256(canonical.encode("utf-8")).hexdigest()[:40].upper()

def normalized_name(value: str) -> str:
    result = " ".join(value.split())
    if not 2 <= len(result) <= 180:
        raise ValueError("Nombre de insumo invalido")
    return result

class ChemicalCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    machine_code: str = Field(min_length=1, max_length=48)
    name: str = Field(min_length=2, max_length=200)

def _grant(connection, user, machine_code, *, lock=False):
    if not re.fullmatch(r"[A-Za-z0-9_.-]{1,48}", machine_code):
        raise HTTPException(422, "Maquina invalida")
    decision = authorize(connection, user, Operation.QUALITY_BOBBIN_CAPTURE,
                         machine_code, FORM_CODE, lock=lock)
    if not decision.allowed or decision.grant_id is None:
        raise HTTPException(403, "Formulario de quimicos no autorizado")

@router.get("")
def list_chemicals(machine_code: str, response: Response,
                   user: AuthenticatedUser = Depends(require_permission(QUALITY_CAPTURE)),
                   connection=Depends(get_connection)):
    response.headers["Cache-Control"] = "private, no-store"
    with connection.transaction():
        connection.execute("SET TRANSACTION READ ONLY")
        _grant(connection, user, machine_code)
        rows = connection.execute(
            "SELECT id,code,name FROM vinto_master.quality_chemical "
            "WHERE active=true ORDER BY code").fetchall()
    return {"items": [{"id": str(x[0]), "code": x[1], "name": x[2]} for x in rows]}

@router.post("", status_code=201)
def create_chemical(body: ChemicalCreate, response: Response,
                    user: AuthenticatedUser = Depends(require_permission(QUALITY_CAPTURE)),
                    connection=Depends(get_connection)):
    response.headers["Cache-Control"] = "private, no-store"
    try:
        name = normalized_name(body.name)
        code = generated_code(name)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    with connection.transaction():
        _grant(connection, user, body.machine_code, lock=True)
        capture_service._lock(connection, "vinto-quality-chemical:" + code)
        prior = connection.execute(
            "SELECT id,code,name FROM vinto_master.quality_chemical WHERE code=%s",
            (code,)).fetchone()
        if prior:
            if normalized_name(prior[2]).casefold() != name.casefold():
                raise HTTPException(409, "Colision de codigo; revisar catalogo")
            response.status_code = 200
            return {"id": str(prior[0]), "code": prior[1], "name": prior[2], "already_exists": True}
        chem_id = uuid.uuid4()
        connection.execute(
            "INSERT INTO vinto_master.quality_chemical (id,code,name,created_by) VALUES (%s,%s,%s,%s)",
            (chem_id, code, name, user.user_id))
    return {"id": str(chem_id), "code": code, "name": name, "already_exists": False}
