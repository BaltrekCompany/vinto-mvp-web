"""FOFF-04 — signed reference *content* for Bobinas Offline.

Presentation data only; this function does not authorize a capture.
Bobinas central forms use central capture. F3/P1-03 is admitted as a signed\npreparation but must be persisted by the distinct atomic bobbin service.
"""
import hashlib

from app.capture_service import load_fields, load_groups, published_form_version
from app.foff_presentation import published_presentation
from app.quality.offline_capture_scope import _canonical

BOBINAS_CODES = frozenset({"VINTO-P1-01", "VINTO-P1-02", "VINTO-P1-03", "VINTO-P1-04", "VINTO-P1-05", "VINTO-P1-06", "VINTO-P1-31", "VINTO-MP3-01"})


class BobinasReferencesUnavailable(ValueError):
    pass


def bobinas_reference_bundle(connection, *, machine_id, machine_code,
                                 article_code, form_code, form_version):
    if form_code not in BOBINAS_CODES:
        raise BobinasReferencesUnavailable("form_not_allowed")
    version_id = published_form_version(connection, form_code, machine_id)
    row = connection.execute(
        "SELECT version_number FROM vinto_config.form_version WHERE id=%s",
        (version_id,),
    ).fetchone()
    if not row or row[0] != form_version:
        raise BobinasReferencesUnavailable("published_version_changed")
    fields = load_fields(connection, version_id, allow_groups=True)
    groups = load_groups(connection, version_id)
    if any(field.source != "manual" for field in fields):
        # Existing online form may contain calculated/automatic metadata. Only
        # the signed, manually editable subset can be sent by an offline editor.
        editable = [field for field in fields if field.source == "manual"]
    else:
        editable = fields
    name, field_labels, group_labels = published_presentation(connection, version_id)
    definition = {
        "name": name,
        "fields": [
            {
                "key": field.key,
                "label": field_labels[field.id],
                "value_type": field.value_type,
                "source": "manual",
                "required": bool(field.required),
                "group_id": str(field.group_id) if field.group_id else None,
                "unit": field.unit,
                "display_order": field.display_order,
                "options": sorted(field.options),
            }
            for field in editable
        ],
        "groups": [
            {
                "id": str(group.id),
                "code": group.code,
                "label": group_labels[group.id],
                "display_order": group.display_order,
                "repeatable": bool(group.repeatable),
                "min_rows": group.min_rows,
                "max_rows": group.max_rows,
            }
            for group in groups
        ],
    }
    bundle = {
        "schema": "vinto.foff.bobinas.references.v1",
        "machine_code": machine_code,
        "form_code": form_code,
        "form_version": form_version,
        "article_code": article_code,
        "definition": definition,
        "references": {},
    }
    return {"bundle": bundle, "sha256": hashlib.sha256(_canonical(bundle)).hexdigest()}
