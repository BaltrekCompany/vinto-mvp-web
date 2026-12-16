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
from app.quality import capture_service as capture_service_quality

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
    raise HTTPException(503, capture_service_quality.P132_SUSPENDED_MESSAGE)

@router.post("", status_code=201)
def create_chemical(body: ChemicalCreate,
                    user: AuthenticatedUser = Depends(require_permission(QUALITY_CAPTURE)),
                    connection=Depends(get_connection)):
    """Suspended in the recovery release: same authorization, no write."""
    with connection.transaction():
        connection.execute("SET TRANSACTION READ ONLY")
        _grant(connection, user, body.machine_code)
    raise HTTPException(503, capture_service_quality.P132_SUSPENDED_MESSAGE)
