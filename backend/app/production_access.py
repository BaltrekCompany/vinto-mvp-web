"""Disponibilidad de producción (M4-A), SOLO LECTURA: qué máquinas y formularios centrales puede operar la sesión.

`GET /api/production/machines` responde únicamente con lo que el backend VERIFICA en PostgreSQL y con la configuración real:
  - sectores del alcance de la sesión = concedidos ∩ operativos (`scoped_sector_codes`): un sector concedido pero NO operativo no aparece (la concesión no habilita un sector);
  - máquinas activas de esos sectores;
  - por máquina, los formularios habilitados por la política central (`capture_service.CENTRAL_FORM_CODES`) cuya versión publicada más alta es de área `production`,
    está activa y está vinculada a esa máquina (la misma regla que aplica el POST de capturas), con su nombre y versión;
  - opcionalmente (`articles=true`) los artículos vinculados a cada máquina, para que la programación no dependa de listas estáticas.
No hay flags ni variables de entorno que habiliten sectores o formularios: la fuente de verdad sigue siendo app/sectors.py y la política de capture_service. No escribe nada.
"""

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from uuid import UUID
from pydantic import BaseModel

from app import capture_service, mp3_inspection_policy
from app.auth.dependencies import FORBIDDEN, current_user, require_permission
from app.auth.permissions import ASSIGNMENT_READ, PRODUCTION_CAPTURE, WORK_ORDER_READ
from app.auth.service import AuthenticatedUser
from app.database import get_connection
from app.sectors import scoped_sector_codes

router = APIRouter(prefix="/api/production", tags=["Producción"])
VIEW_PERMISSIONS = (WORK_ORDER_READ, ASSIGNMENT_READ, PRODUCTION_CAPTURE)


class FormRef(BaseModel):
    code: str
    name: str
    version_number: int
    eligible: bool | None = None  # MF-13-02: elegibilidad del usuario (perfil, sector, máquina, formulario, versión vigente y concesión activa), independiente del modo de la compuerta


class ArticleRef(BaseModel):
    code: str
    description: str


class MachineOut(BaseModel):
    code: str
    name: str
    forms: list[FormRef]
    articles: list[ArticleRef] | None = None
    bobbin_forms: list[FormRef] | None = None  # MF-13-02: formularios de la operación ligada a la bobina que NO están en `forms` (F3 en producción; P1-19/P1-20 en Calidad por bobina)


class SectorOut(BaseModel):
    code: str
    name: str
    machines: list[MachineOut]


class ProductionMachinesOut(BaseModel):
    sectors: list[SectorOut]


def any_view_permission(user: AuthenticatedUser = Depends(current_user)) -> AuthenticatedUser:
    """Sesión válida con al menos un permiso de consulta de producción (OT, asignaciones o captura); si no, 403."""
    if not any(user.can(permission) for permission in VIEW_PERMISSIONS):
        raise HTTPException(status_code=403, detail=FORBIDDEN)
    return user


def production_machines(connection, sectors, *, include_articles: bool = False, user: AuthenticatedUser | None = None) -> ProductionMachinesOut:
    scoped = list(scoped_sector_codes(sectors))
    with connection.transaction():
        connection.execute("SET TRANSACTION READ ONLY")
        machines = connection.execute(
            """SELECT s.code, s.name, m.id, m.code, m.name FROM vinto_master.machine m JOIN vinto_master.sector s ON s.id = m.sector_id
               WHERE m.active AND s.active AND s.code = ANY(%s) ORDER BY s.code, m.code""", (scoped,)).fetchall()
        ids = [row[2] for row in machines]
        machine_code_by_id = {row[2]: row[3] for row in machines}
        forms: dict = {}
        if ids:
            # La versión publicada MÁS ALTA de cada formulario activo y habilitado (área production), y solo si está vinculada a la máquina: como published_form_version().
            for machine_id, code, name, version in connection.execute(
                    """WITH latest AS (SELECT DISTINCT ON (f.id) f.code, fv.id AS version_id, fv.name, fv.version_number
                                       FROM vinto_config.form f JOIN vinto_config.form_version fv ON fv.form_id = f.id
                                       WHERE f.active AND fv.status = 'published' AND fv.area = 'production' AND f.code = ANY(%s)
                                       ORDER BY f.id, fv.version_number DESC)
                       SELECT fvm.machine_id, l.code, l.name, l.version_number FROM latest l JOIN vinto_config.form_version_machine fvm ON fvm.form_version_id = l.version_id
                       WHERE fvm.machine_id = ANY(%s) ORDER BY fvm.machine_id, l.code""", (sorted(capture_service.CENTRAL_FORM_CODES), ids)).fetchall():
                # Además de la relación publicada, no ofrecer P1-01 a MP3.
                # Captura central aplica la MISMA regla a los POST directos.
                if not mp3_inspection_policy.allowed_for_machine(code, machine_code_by_id[machine_id]):
                    continue
                forms.setdefault(machine_id, []).append(FormRef(code=code, name=name, version_number=version))
        articles: dict = {}
        if ids and include_articles:
            for machine_id, code, description in connection.execute(
                    """SELECT am.machine_id, ar.code, av.description FROM vinto_master.article_machine am JOIN vinto_master.article ar ON ar.id = am.article_id
                       JOIN LATERAL (SELECT description FROM vinto_master.article_version WHERE article_id = ar.id ORDER BY version_number DESC LIMIT 1) av ON true
                       WHERE am.machine_id = ANY(%s) ORDER BY am.machine_id, ar.code""", (ids,)).fetchall():
                articles.setdefault(machine_id, []).append(ArticleRef(code=code, description=description))
        # MF-13-02: con un usuario, cada formulario lleva su elegibilidad (mismo motor que `enforce`, sin mirar el modo) y F3 —que no es un formulario «central»— se lista aparte.
        bobbin_forms: dict = {}
        if user is not None:
            from app.authz.availability import is_eligible, published_forms_by_machine
            from app.authz.policies import Operation, policy_for
            f3_codes = policy_for(Operation.BOBBIN_PRODUCTION).admitted()
            f3 = published_forms_by_machine(connection, ids, f3_codes, "production")
            codes_by_id = {row[2]: row[3] for row in machines}
            for machine_id, items in forms.items():
                for item in items:
                    item.eligible = is_eligible(connection, user, Operation.PRODUCTION_CAPTURE, codes_by_id[machine_id], item.code)
            for machine_id, items in f3.items():
                bobbin_forms[machine_id] = [FormRef(**item, eligible=is_eligible(connection, user, Operation.BOBBIN_PRODUCTION, codes_by_id[machine_id], item["code"])) for item in items]
    out: dict = {}
    for sector_code, sector_name, machine_id, machine_code, machine_name in machines:
        sector = out.setdefault(sector_code, SectorOut(code=sector_code, name=sector_name, machines=[]))
        sector.machines.append(MachineOut(code=machine_code, name=machine_name, forms=forms.get(machine_id, []), articles=articles.get(machine_id, []) if include_articles else None,
                                          bobbin_forms=(bobbin_forms.get(machine_id, []) if user is not None else None)))
    return ProductionMachinesOut(sectors=list(out.values()))


class PalletPreviewOut(BaseModel):
    work_order: str
    line_code: str
    pv_reference: str
    machine: str
    article_code: str
    article_description: str
    nominal_weight_kg: str | None
    weight_available: bool
    unit: str | None


@router.get("/pallet-preview", response_model=PalletPreviewOut)
def pallet_preview(assignment_id: UUID, user: AuthenticatedUser = Depends(require_permission(PRODUCTION_CAPTURE)),
                   connection=Depends(get_connection)):
    """Peso de pallet P1-12/P1-13: OT/linea verificadas por sesion; solo lectura."""
    from app.production_pallets import preview, form_for_machine
    from app.authz.availability import is_eligible
    from app.authz.policies import Operation
    result = preview(connection, assignment_id, user.sectors)
    form_code = form_for_machine(result["machine"])
    if form_code is None or not is_eligible(connection, user, Operation.PRODUCTION_CAPTURE, result["machine"], form_code):
        raise HTTPException(status_code=404, detail="Asignacion no disponible")
    return PalletPreviewOut(**result)

@router.get("/conversion-materials")
def conversion_materials(assignment_id: UUID, form_code: str, response: Response,
                         user: AuthenticatedUser = Depends(require_permission(PRODUCTION_CAPTURE)),
                         connection=Depends(get_connection)):
    """Recipe and UM of the active authorized line, never an arbitrary article lookup."""
    from app.conversion_material_units import FORMS, material_units
    from app.capture_errors import CaptureValidationError
    from app.assignments import service as assignment_service, execution_read
    from app.authz import visibility
    from app.authz.engine import authorize
    from app.authz.policies import Operation
    from app.config import settings
    from app.sectors import SECTOR_CONVERSION
    from app.production_pallets import P112_MACHINES, P113_MACHINES

    response.headers["Cache-Control"] = "private, no-store"
    if form_code not in FORMS:
        raise HTTPException(422, "Formulario no admitido")
    if SECTOR_CONVERSION not in scoped_sector_codes(user.sectors):
        raise HTTPException(404, "Asignación no disponible")
    with connection.transaction():
        connection.execute("SET TRANSACTION READ ONLY")
        scope = visibility.authorized_production_machine_codes(connection, user)
        matched = [entry for entry in assignment_service.list_operational_lines(connection,
                   sectors=user.sectors, machine_codes=scope)
                   if str(entry.assignment.id) == str(assignment_id) and entry.stale is False]
        if len(matched) != 1 or matched[0].assignment.status != "active":
            raise HTTPException(404, "Asignación no disponible")
        a = matched[0].assignment
        machines = P112_MACHINES if form_code == "VINTO-P1-11" else P113_MACHINES
        if a.machine_code not in machines:
            raise HTTPException(404, "Asignación no disponible")
        decision = authorize(connection, user, Operation.PRODUCTION_CAPTURE, a.machine_code, form_code, lock=False)
        if not decision.allowed or decision.grant_id is None or decision.effective_version is None:
            raise HTTPException(403, "Formulario no autorizado")
        if settings.work_order_line_execution_enabled:
            status = execution_read.read_machine_execution(connection, machine_code=a.machine_code,
                sectors=user.sectors, machine_codes=scope)
            if not any(str(x["assignment_id"]) == str(a.id) and x["status"] == "in_production" for x in status["assignments"]):
                raise HTTPException(409, "Línea no iniciada")
        try:
            result = material_units(connection, a.line.article_code)
        except CaptureValidationError:
            raise HTTPException(409, "Receta no disponible") from None
        return {"assignment_id": str(a.id), "machine_code": a.machine_code, "article_code": a.line.article_code,
                "form_code": form_code, "form_version": decision.effective_version, **result}


@router.get("/machines", response_model=ProductionMachinesOut, response_model_exclude_none=True,
            responses={401: {"description": "No autenticado"}, 403: {"description": "Sin permiso de consulta de producción"}, 503: {"description": "Consulta no disponible"}})
def machines(articles: bool = Query(default=False), user: AuthenticatedUser = Depends(any_view_permission), connection=Depends(get_connection)):
    """Máquinas y formularios centrales operables por la sesión (alcance verificado por el backend). Solo lectura."""
    # Con `articles` (programación de OT) la salida no cambia: la programación se rige por permiso y alcance de sector, no por concesiones máquina-formulario.
    return production_machines(connection, user.sectors, include_articles=articles, user=None if articles else user)
