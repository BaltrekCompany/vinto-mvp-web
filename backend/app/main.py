import psycopg
from fastapi import FastAPI, Request
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.admin.errors import AdminError
from app.authz.errors import AuthorizationError, public_response
from app.admin.router import router as admin_router
from app.auth.router import router as auth_router
from app.config import settings
from app.database import UNAVAILABLE_BODY, DatabaseUnavailable, check_database, logger
from app.assignments.router import router as assignments_router
from app.bobbins.router import router as bobbins_router
from app.captures import router as captures_router
from app.production_access import router as production_router
from app.offline_production import router as offline_production_router
from app.foff_conversion_sync_router import router as offline_conversion_capture_router
from app.foff_rebobinado_sync_router import router as offline_rebobinado_capture_router
from app.foff_bobinas_sync_router import router as offline_bobinas_capture_router
from app.reports.router import router as reports_router
from app.rewinding_export.router import router as rewinding_export_router
from app.quality.machine_router import router as quality_machine_router
from app.quality.offline_router import router as offline_quality_router
from app.quality.offline_sync_router import router as offline_quality_sync_router
from app.quality.router import router as quality_router
from app.quality.chemical_catalog import router as quality_chemical_catalog_router
from app.quality.chemical_catalog import router as quality_chemical_router
from app.shifts import SHIFT_AMBIGUOUS, SHIFT_NOT_CONFIGURED, ShiftResolutionError
from app.work_orders.errors import WorkOrderError
from app.work_orders.router import router as work_orders_router

app = FastAPI(title=settings.app_name)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,  # cookie de sesión; los orígenes son explícitos, nunca "*"
    allow_methods=["GET", "POST", "PATCH"],
    allow_headers=["Content-Type"],
)
app.include_router(captures_router)
app.include_router(production_router)
app.include_router(offline_production_router)
app.include_router(offline_conversion_capture_router)
app.include_router(offline_rebobinado_capture_router)
app.include_router(offline_bobinas_capture_router)
app.include_router(bobbins_router)
app.include_router(reports_router)
app.include_router(rewinding_export_router)
app.include_router(quality_router)
app.include_router(quality_chemical_catalog_router)
app.include_router(quality_chemical_router)
app.include_router(quality_machine_router)
app.include_router(offline_quality_router)
app.include_router(offline_quality_sync_router)
app.include_router(auth_router)
app.include_router(work_orders_router)
app.include_router(assignments_router)
app.include_router(admin_router)

@app.middleware("http")
async def private_report_response(request: Request, call_next):
    """El reporte contiene información operativa y nunca debe almacenarse en cachés compartidas."""
    response = await call_next(request)
    if request.url.path.startswith("/api/reports/"):
        response.headers["Cache-Control"] = "private, no-store"
    return response


UNAVAILABLE = UNAVAILABLE_BODY


@app.exception_handler(DatabaseUnavailable)
async def database_unavailable_handler(request: Request, error: DatabaseUnavailable):
    return JSONResponse(status_code=503, content=UNAVAILABLE)


@app.exception_handler(AuthorizationError)
async def authorization_error_handler(request: Request, error: AuthorizationError):
    """MF-13-01D.2A: 403/404/503 fijos del motor de autorización, sin razón interna, SQL ni identificadores (la razón va solo al registro del servidor)."""
    status, body = public_response(error)
    return JSONResponse(status_code=status, content=body)


@app.exception_handler(AdminError)
async def admin_error_handler(request: Request, error: AdminError):
    """Mensaje público fijo, sin SQL ni identificadores internos."""
    return JSONResponse(status_code=error.http_status, content={"detail": error.public_message, "code": error.code})


@app.exception_handler(WorkOrderError)
async def work_order_error_handler(request: Request, error: WorkOrderError):
    """Mensaje público sin SQL. Los 422 de datos devuelven su detalle (texto propio); el resto, un mensaje genérico."""
    message = error.detail if error.http_status == 422 and error.detail else error.public_message
    return JSONResponse(status_code=error.http_status, content={"detail": message, "code": error.code})


SHIFT_MESSAGES = {
    SHIFT_NOT_CONFIGURED: "No hay un turno configurado para este momento; no se puede activar la asignación",
    SHIFT_AMBIGUOUS: "La configuración de turnos es ambigua; no se puede activar la asignación",
}


@app.exception_handler(ShiftResolutionError)
async def shift_resolution_handler(request: Request, error: ShiftResolutionError):
    """La configuración de turnos impide operar: 409 con un mensaje seguro (sin horarios, ids ni SQL)."""
    message = SHIFT_MESSAGES.get(error.code, "La configuración de turnos no permite operar ahora")
    return JSONResponse(status_code=409, content={"detail": message, "code": error.code})


@app.exception_handler(psycopg.Error)
async def postgres_error_handler(request: Request, error: psycopg.Error):
    # Solo el tipo: str(error) podría incluir SQL, la URL o datos de la consulta.
    logger.warning("PostgreSQL: error durante %s (%s)", request.url.path, type(error).__name__)
    return JSONResponse(status_code=503, content=UNAVAILABLE)


@app.exception_handler(RequestValidationError)
async def validation_error_handler(request: Request, error: RequestValidationError):
    """Los 422 de /api/auth/* no repiten la entrada (podría contener una contraseña); el resto conserva el formato de FastAPI."""
    if request.url.path.startswith("/api/auth/") or (request.url.path == "/api/admin/users" and request.method == "POST") or (request.url.path.startswith("/api/admin/users/") and request.method == "PATCH") or (request.url.path.startswith("/api/admin/users/") and request.url.path.endswith("/reset-password") and request.method == "POST") or (request.url.path.startswith("/api/admin/users/") and (request.url.path.endswith("/deactivate") or request.url.path.endswith("/reactivate")) and request.method == "POST"):
        # USR-02: Pydantic errors may include the submitted password in "input".
        # The administrative create endpoint must never echo secret input or its value.
        return JSONResponse(status_code=422, content={"detail": "Solicitud inválida"})
    return await request_validation_exception_handler(request, error)


@app.get("/health")
async def health() -> dict[str, str]:
    """Comprueba la API sin acceder a PostgreSQL."""
    return {"status": "ok"}


@app.get(
    "/api/health",
    responses={503: {"description": "PostgreSQL no disponible"}},
)
def api_health():
    """Psycopg síncrono corre en el thread pool de FastAPI."""
    try:
        check_database()
    except DatabaseUnavailable:
        return JSONResponse(
            status_code=503,
            content={"status": "error", "database": "unavailable"},
        )
    return {"status": "ok", "database": "ok"}
