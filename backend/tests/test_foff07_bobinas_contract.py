"""FOFF-07: F3 stays on its atomic bobbin service, never central capture.

Fast checks deliberately avoid ephemeral PostgreSQL setup. The separate
PostgreSQL integration job covers real transactions and migration integrity.
"""
import uuid
from types import SimpleNamespace
from unittest.mock import patch

from app.bobbins import service as bobbins_service
from app.authz.policies import Operation
from app.foff_bobinas_preparation import BOBINAS_CODES
from app.foff_bobinas_sync_router import _submit_operational_capture


def test_f3_is_a_distinct_signed_offline_form():
    assert "VINTO-P1-03" in BOBINAS_CODES


def test_f3_delegates_to_existing_atomic_bobbin_service():
    actor = uuid.uuid4()
    body = SimpleNamespace(
        form_code="VINTO-P1-03", capture_id=uuid.uuid4(),
        assignment_id=uuid.uuid4(), device_key=uuid.uuid4(),
        values={"hora_inicio": "07:00", "hora_fin": "08:00", "diametro": "100",
                "peso_kg": "750", "numero_de_cortes": "2",
                "metraje": 1200, "codigo_de_tubete": 47},
    )
    user = SimpleNamespace(user_id=actor, sectors=("BOBINAS",))
    connection, gate, result = object(), object(), object()
    with patch.object(bobbins_service, "submit_bobbin_production", return_value=result) as f3, \
         patch("app.foff_bobinas_sync_router.capture_service.submit_production_capture") as central:
        assert _submit_operational_capture(connection, body, user, "request-id", gate) is result
    central.assert_not_called()
    f3.assert_called_once_with(
        connection, actor_id=actor, capture_id=body.capture_id,
        assignment_id=body.assignment_id, device_key=str(body.device_key),
        values=body.values, request_id="request-id", sectors=user.sectors, gate=gate,
    )


def test_non_f3_remains_on_central_capture_service():
    body = SimpleNamespace(form_code="VINTO-P1-01", capture_id=uuid.uuid4(),
        assignment_id=uuid.uuid4(), device_key=uuid.uuid4(), values={"note": "ok"})
    user = SimpleNamespace(user_id=uuid.uuid4(), sectors=("BOBINAS",))
    with patch("app.foff_bobinas_sync_router.capture_service.submit_production_capture",
               return_value="central") as central, \
         patch.object(bobbins_service, "submit_bobbin_production") as f3:
        assert _submit_operational_capture(object(), body, user, "request-id", None) == "central"
    central.assert_called_once()
    f3.assert_not_called()


def test_production_and_bobbin_operations_are_different():
    assert Operation.BOBBIN_PRODUCTION != Operation.PRODUCTION_CAPTURE

def test_new_offline_forms_match_reference_allowlists():
    from app.foff_bobinas_references import BOBINAS_CODES as bobinas_reference
    from app.foff_rebobinado_preparation import REBOBINADO_CODES
    from app.foff_rebobinado_references import REBOBINADO_CODES as rebobinado_reference
    assert BOBINAS_CODES == bobinas_reference
    assert REBOBINADO_CODES == rebobinado_reference
    assert "VINTO-P1-06" in BOBINAS_CODES
    assert "VINTO-P1-29" in REBOBINADO_CODES
