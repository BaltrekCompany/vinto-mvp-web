"""Reusable quality chemical catalogue for P1-32; human-assigned material codes, no offline creation.

Both reads and inserts require the current effective P1-32 form grant.
"""
import re
import uuid
from app.p111_recipe_policy import recipe_codes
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

def _grant(connection, user, machine_code, *, lock=False):
    if not re.fullmatch(r"[A-Za-z0-9_.-]{1,48}", machine_code):
        raise HTTPException(422, "Maquina invalida")
    decision = authorize(connection, user, Operation.QUALITY_MACHINE_CAPTURE,
                         machine_code, FORM_CODE, lock=lock)
    if not decision.allowed or decision.grant_id is None:
        raise HTTPException(403, "Formulario de quimicos no autorizado")

# Recipe authority: generated product-material codes from MFRutaMaterialOP.
# Includes chemicals, felts, fabrics, pulp, packaging, and other recipe materials.
RECIPE_MATERIALS_SQL = """
SELECT a.id, a.code, latest.description, u.code
FROM vinto_master.article a
JOIN LATERAL (
    SELECT v.description, v.unit_id FROM vinto_master.article_version v
    WHERE v.article_id=a.id ORDER BY v.version_number DESC LIMIT 1
) latest ON true
JOIN vinto_master.unit u ON u.id=latest.unit_id AND u.active
WHERE a.active AND a.is_material AND a.code=ANY(%s)
ORDER BY a.code
"""

def _historical_product_code(connection, bobbin_id, machine_code):
    row = connection.execute(
        """SELECT a.code
        FROM vinto_txn.bobbin b
        JOIN vinto_txn.capture origin ON origin.id=b.source_capture_id
        JOIN vinto_txn.assignment ass ON ass.id=origin.assignment_id
        JOIN vinto_txn.work_order_line line ON line.id=ass.work_order_line_id
        JOIN vinto_master.article_version av ON av.id=line.article_version_id
        JOIN vinto_master.article a ON a.id=av.article_id
        JOIN vinto_master.machine m ON m.id=b.machine_id
        WHERE b.id=%s AND m.code=%s AND ass.machine_id=b.machine_id
        AND b.rewind_child_position IS NULL""", (bobbin_id, machine_code),
    ).fetchone()
    if row is None:
        raise HTTPException(404, "Bobina o producto de OT no disponible")
    return row[0]

@router.get("")
def list_chemicals(machine_code: str, bobbin_id: uuid.UUID, response: Response,
                   user: AuthenticatedUser = Depends(require_permission(QUALITY_CAPTURE)),
                   connection=Depends(get_connection)):
    """Read-only recipe materials scoped to the selected bobbin and its historical OT."""
    response.headers["Cache-Control"] = "private, no-store"
    with connection.transaction():
        connection.execute("SET TRANSACTION READ ONLY")
        _grant(connection, user, machine_code)
        article_code = _historical_product_code(connection, bobbin_id, machine_code)
        allowed = recipe_codes().get(article_code)
        if not allowed:
            raise HTTPException(409, "El producto de la OT no tiene receta configurada")
        rows = connection.execute(RECIPE_MATERIALS_SQL, (list(allowed),)).fetchall()
        found = {r[1] for r in rows}
        if missing := allowed - found:
            raise HTTPException(409, f"La receta tiene {len(missing)} materiales no disponibles en el maestro")
    return {"items": [{"id": str(r[0]), "code": r[1], "name": r[2], "unit": r[3]} for r in rows]}


# P132_FIX_03: no physical bobbin is selected for a new capture.
from app.quality import p132_machine
from typing import Any

class MachineChemicalIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    capture_id: uuid.UUID
    assignment_id: uuid.UUID
    form_code: str
    device_key: uuid.UUID
    values: dict[str, Any]

@router.get("/machines/{machine_code}")
def machine_recipe(machine_code: str, response: Response,
                   user: AuthenticatedUser = Depends(require_permission(QUALITY_CAPTURE)),
                   connection=Depends(get_connection)):
    response.headers["Cache-Control"]="private, no-store"
    with connection.transaction():
        connection.execute("SET TRANSACTION READ ONLY")
        p132_machine.grant(connection,user,machine_code)
        return p132_machine.context_and_recipe(connection,user,machine_code)

@router.post("/machines/{machine_code}/captures")
def machine_chemical_capture(machine_code: str, body: MachineChemicalIn, response: Response,
                         user: AuthenticatedUser = Depends(require_permission(QUALITY_CAPTURE)),
                         connection=Depends(get_connection)):
    if body.form_code != FORM_CODE:
        raise HTTPException(422,"Formulario inválido")
    result=p132_machine.submit(connection,user,machine_code,capture_id=body.capture_id,
        assignment_id=body.assignment_id,device_key=body.device_key,values=body.values)
    response.status_code=201 if result["created"] else 200
    return result

@router.get("/machines/{machine_code}/captures")
def machine_chemical_history(machine_code: str, response: Response,
                         user: AuthenticatedUser = Depends(require_permission(QUALITY_CAPTURE)),
                         connection=Depends(get_connection)):
    response.headers["Cache-Control"]="private, no-store"
    with connection.transaction():
        connection.execute("SET TRANSACTION READ ONLY")
        return p132_machine.history(connection,user,machine_code)
