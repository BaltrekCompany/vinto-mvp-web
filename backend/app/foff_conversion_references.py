"""FOFF-03 — authoritative read-only reference bundle for Conversion.

Never invents a recipe or pallet number. Called only after the user, machine,
form and assignment have been authorized by the calling service.
This bundle is NOT a CAPTURE authority and must not enable an offline editor.
"""
import hashlib

from app.capture_service import load_fields, load_groups, published_form_version
from app.foff_presentation import published_presentation
from app.foff_conversion_preparation import CONVERSION_CODES
from app.p111_recipe_policy import recipe_codes
from app.production_pallets import _nominal, form_for_machine
from app.quality.offline_capture_scope import _canonical


class ConversionReferencesUnavailable(ValueError):
    pass


def _fields(connection, form_version_id):
    fields = load_fields(connection, form_version_id, allow_groups=True)
    groups = load_groups(connection, form_version_id)
    name, field_labels, group_labels = published_presentation(connection, form_version_id)
    return {
        "name": name,
        "fields": [
            {
                "key": f.key,
                "label": field_labels[f.id],
                "value_type": f.value_type,
                "source": f.source,
                "required": bool(f.required),
                "group_id": str(f.group_id) if f.group_id else None,
                "unit": f.unit,
                "display_order": f.display_order,
                "options": sorted(f.options),
            }
            for f in fields
        ],
        "groups": [
            {
                "id": str(g.id),
                "code": g.code,
                "label": group_labels[g.id],
                "display_order": g.display_order,
                "repeatable": bool(g.repeatable),
                "min_rows": g.min_rows,
                "max_rows": g.max_rows,
            }
            for g in groups
        ],
    }


def conversion_reference_bundle(connection, *, machine_id, machine_code,
                                article_code, form_code, form_version):
    if form_code not in CONVERSION_CODES:
        raise ConversionReferencesUnavailable("form_not_allowed")
    version_id = published_form_version(connection, form_code, machine_id)
    row = connection.execute(
        "SELECT version_number FROM vinto_config.form_version WHERE id=%s",
        (version_id,),
    ).fetchone()
    if not row or row[0] != form_version:
        raise ConversionReferencesUnavailable("published_version_changed")
    definition = _fields(connection, version_id)
    references = {"recipe_material_codes": [], "pallet": None}
    if form_code in {"VINTO-P1-11", "VINTO-P1-13"} and form_version >= 3:
        materials = recipe_codes().get(article_code)
        optional_consumption = form_code == "VINTO-P1-13" and form_version >= 6
        if not materials and not optional_consumption:
            raise ConversionReferencesUnavailable("recipe_unavailable")
        materials = materials or frozenset()
        references["recipe_material_codes"] = sorted(materials)
        # Signed presentation labels from the authoritative article catalog.
        # Numeric/material codes remain unchanged for server-side recipe validation.
        descriptions = connection.execute(
            """SELECT ar.code, av.description
               FROM vinto_master.article ar
               JOIN LATERAL (
                   SELECT description FROM vinto_master.article_version
                   WHERE article_id = ar.id ORDER BY version_number DESC LIMIT 1
               ) av ON true
               WHERE ar.code = ANY(%s)""", (sorted(materials),)
        ).fetchall()
        references["recipe_material_labels"] = {
            str(code): str(description) for code, description in descriptions
            if description
        }
        # RPROD-03A: this extra map is part of the signed reference digest.
        # Legacy v3/v4 snapshots keep their exact KG contract and shape.
        if form_version >= 5:
            from app.conversion_material_units import material_units
            verified = material_units(connection, article_code) if materials else {"items": [], "missing_codes": []}
            references["recipe_material_units"] = {item["code"]: item["unit"] for item in verified["items"]}
            references["recipe_material_labels"] = {item["code"]: item["name"] for item in verified["items"]}
            references["recipe_material_missing_codes"] = verified["missing_codes"]
            if not verified["items"] and not optional_consumption:
                raise ConversionReferencesUnavailable("recipe_material_units_unavailable")
    if form_code in {"VINTO-P1-12", "VINTO-P1-13"}:
        if form_for_machine(machine_code) != form_code:
            raise ConversionReferencesUnavailable("form_machine_mismatch")
        if (form_code == "VINTO-P1-12" and form_version >= 4) or (
            form_code == "VINTO-P1-13" and form_version >= 3
        ):
            nominal = _nominal(connection, article_code)
            if nominal is None:
                # P113 v5 permits a consumption-only capture, just as Online.
                # No pallet may be allocated without authorized nominal weight.
                if not (form_code == "VINTO-P1-13" and form_version >= 5):
                    raise ConversionReferencesUnavailable("pallet_weight_unavailable")
            else:
                references["pallet"] = {
                    "nominal_weight_kg": str(nominal[0]),
                    "source_sha256": str(nominal[1]),
                    "number_allocated": False,
                }
    bundle = {
        "schema": "vinto.foff.conversion.references.v1",
        "machine_code": machine_code,
        "form_code": form_code,
        "form_version": form_version,
        "article_code": article_code,
        "definition": definition,
        "references": references,
    }
    return {"bundle": bundle, "sha256": hashlib.sha256(_canonical(bundle)).hexdigest()}
