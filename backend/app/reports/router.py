"""GET /api/reports/tubetes-used: read-only MP1/MP3 tubete usage report."""

import logging
from datetime import date
from typing import Literal
from fastapi import Query

from fastapi import APIRouter, Depends, HTTPException, Response

from app.auth.dependencies import require_permission
from app.auth.permissions import REPORT_READ
from app.auth.service import AuthenticatedUser
from app.database import get_connection
from app.reports.tubetes_schemas import TubetesReportOut
from app.reports.tubetes_service import (
    TubetesReportDataError,
    TubetesReportForbiddenError,
    get_tubetes_report,
)

from app.reports.bobinas_production_pdf import production_pdf
from app.reports.bobinas_production_schemas import BobinasProductionReport
from app.reports.bobinas_production_service import (
    BobinasReportForbidden, BobinasReportSourceError, get_bobinas_report,
)

from app.reports.rewinding_production_schemas import RewindingMachine, RewindingProductionReport
from app.reports.rewinding_production_service import (
    RewindingReportForbidden, RewindingReportSourceError, get_rewinding_report,
)
from app.reports.rewinding_production_pdf import rewinding_pdf

from app.reports.conversion_production_schemas import ConversionMachine, ConversionProductionReport
from app.reports.conversion_production_service import (
    ConversionReportForbidden, ConversionReportSourceError, get_conversion_report,
)
from app.reports.conversion_production_pdf import conversion_pdf

logger = logging.getLogger("uvicorn.error")
router = APIRouter(prefix="/api/reports", tags=["Reportes"])


@router.get(
    "/tubetes-used",
    response_model=TubetesReportOut,
    responses={
        401: {"description": "No autenticado"},
        403: {"description": "Permiso report.read o sector BOBINAS insuficiente"},
        503: {"description": "Reporte no disponible"},
    },
)
def tubetes_used_report(
    user: AuthenticatedUser = Depends(require_permission(REPORT_READ)),
    connection=Depends(get_connection),
):
    """Return both Bobinas machines; scope and machine filters are server-owned."""
    try:
        return get_tubetes_report(connection, sectors=user.sectors)
    except TubetesReportForbiddenError:
        raise HTTPException(status_code=403, detail="Permiso insuficiente") from None
    except TubetesReportDataError:
        # Never include source values, capture IDs or SQL in the public response/log.
        logger.warning("Tubetes report unavailable: P1-03 source data contract mismatch")
        raise HTTPException(status_code=503, detail="Reporte no disponible") from None


@router.get(
    "/bobinas-production",
    response_model=BobinasProductionReport,
    responses={401: {"description": "No autenticado"}, 403: {"description": "Sin permiso de reportes o sector BOBINAS"}, 503: {"description": "Reporte no disponible"}},
)
def bobinas_production_report(
    date_value: date = Query(alias="date"),
    machine: Literal["MP1", "MP3"] = Query(),
    user: AuthenticatedUser = Depends(require_permission(REPORT_READ)),
    connection=Depends(get_connection),
):
    """Read-only report by operating date and machine; shifts are derived from records."""
    try:
        return get_bobinas_report(connection, sectors=user.sectors, operating_date=date_value, machine=machine)
    except BobinasReportForbidden:
        raise HTTPException(status_code=403, detail="Permiso insuficiente") from None
    except BobinasReportSourceError:
        logger.warning("Bobinas production report unavailable: invalid source record")
        raise HTTPException(status_code=503, detail="Reporte no disponible") from None

@router.get(
    "/bobinas-production/pdf",
    responses={401: {"description": "No autenticado"}, 403: {"description": "Sin permiso"}, 503: {"description": "Reporte no disponible"}},
)
def bobinas_production_pdf(
    date_value: date = Query(alias="date"),
    machine: Literal["MP1", "MP3"] = Query(),
    user: AuthenticatedUser = Depends(require_permission(REPORT_READ)),
    connection=Depends(get_connection),
):
    """Same authorization and filters as the JSON endpoint. Generate PDF after read-only query."""
    try:
        report = get_bobinas_report(connection, sectors=user.sectors, operating_date=date_value, machine=machine)
        content = production_pdf(report)
    except BobinasReportForbidden:
        raise HTTPException(status_code=403, detail="Permiso insuficiente") from None
    except BobinasReportSourceError:
        logger.warning("Bobinas production report PDF unavailable: invalid source record")
        raise HTTPException(status_code=503, detail="Reporte no disponible") from None
    return Response(
        content=content, media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="bobinas-{date_value.isoformat()}-{machine}.pdf"',
                 "Cache-Control": "private, no-store"},
    )

def _rewinding_report(connection, user, date_value, machine):
    try:
        return get_rewinding_report(connection, sectors=user.sectors, operating_date=date_value, machine=machine)
    except RewindingReportForbidden:
        raise HTTPException(status_code=403, detail="Permiso insuficiente") from None
    except RewindingReportSourceError:
        logger.warning("Rewinding production report unavailable: invalid source record")
        raise HTTPException(status_code=503, detail="Reporte no disponible") from None


@router.get("/rewinding-production", response_model=RewindingProductionReport)
def rewinding_production_report(
    response: Response,
    date_value: date = Query(alias="date"),
    machine: RewindingMachine = Query(),
    user: AuthenticatedUser = Depends(require_permission(REPORT_READ)),
    connection=Depends(get_connection),
):
    response.headers["Cache-Control"] = "private, no-store"
    return _rewinding_report(connection, user, date_value, machine)


@router.get("/rewinding-production/pdf")
def rewinding_production_pdf(
    date_value: date = Query(alias="date"),
    machine: RewindingMachine = Query(),
    user: AuthenticatedUser = Depends(require_permission(REPORT_READ)),
    connection=Depends(get_connection),
):
    report = _rewinding_report(connection, user, date_value, machine)
    return Response(content=rewinding_pdf(report), media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="rebobinado-{date_value.isoformat()}-{machine}.pdf"',
                             "Cache-Control": "private, no-store"})


def _conversion_report(connection, user, date_value, machine):
    try:
        return get_conversion_report(connection, sectors=user.sectors, operating_date=date_value, machine=machine)
    except ConversionReportForbidden:
        raise HTTPException(status_code=403, detail="Permiso insuficiente") from None
    except ConversionReportSourceError:
        logger.warning("Conversion production report unavailable: invalid source record")
        raise HTTPException(status_code=503, detail="Reporte no disponible") from None


@router.get("/conversion-production", response_model=ConversionProductionReport)
def conversion_production_report(
    response: Response,
    date_value: date = Query(alias="date"),
    machine: ConversionMachine = Query(),
    user: AuthenticatedUser = Depends(require_permission(REPORT_READ)),
    connection=Depends(get_connection),
):
    response.headers["Cache-Control"] = "private, no-store"
    return _conversion_report(connection, user, date_value, machine)


@router.get("/conversion-production/pdf")
def conversion_production_pdf(
    date_value: date = Query(alias="date"),
    machine: ConversionMachine = Query(),
    user: AuthenticatedUser = Depends(require_permission(REPORT_READ)),
    connection=Depends(get_connection),
):
    report = _conversion_report(connection, user, date_value, machine)
    return Response(content=conversion_pdf(report), media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="conversion-{date_value.isoformat()}-{machine}.pdf"',
                             "Cache-Control": "private, no-store"})
