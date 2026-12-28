"""RPROD-03A: authority for material units, shared by online and signed offline references.

The recipe constrains the allowed codes; the master determines their current
canonical unit. Never infer a unit from a product, a numeric value or a label.
"""
from app.capture_errors import CaptureValidationError
from app.p111_recipe_policy import recipe_codes

FORMS = frozenset({"VINTO-P1-11", "VINTO-P1-13"})
UNIT_VERSION = 5

MATERIALS_SQL = """
SELECT a.code, av.description, u.code
FROM vinto_master.article a
JOIN LATERAL (
    SELECT description,unit_id FROM vinto_master.article_version
    WHERE article_id=a.id ORDER BY version_number DESC LIMIT 1
) av ON true
JOIN vinto_master.unit u ON u.id=av.unit_id AND u.active
WHERE a.active AND a.is_material AND a.code=ANY(%s)
ORDER BY a.code
"""


def material_units(connection, article_code):
    """Missing master records are explicit; no fallback to KG or another product."""
    codes = recipe_codes().get(article_code)
    if not codes:
        raise CaptureValidationError("El producto de la OT no tiene receta disponible")
    rows = connection.execute(MATERIALS_SQL, (sorted(codes),)).fetchall()
    items = [{"code": code, "name": name, "unit": unit}
             for code, name, unit in rows if code in codes and name and unit]
    return {"items": items, "missing_codes": sorted(codes - {row["code"] for row in items})}


def validate_consumption_units(connection, *, article_code, form_code, values):
    """Called only for v5+, after generic field validation and recipe validation.

    The input must name the unit displayed by the authorized master/signed
    preparation. Stale or forged units fail before any capture is persisted.
    """
    lookup = {item["code"]: item["unit"] for item in material_units(connection, article_code)["items"]}
    validate_unit_rows(form_code=form_code, values=values, units=lookup)


def validate_unit_rows(*, form_code, values, units, form_version=5):
    """Exact unit match for either an authenticated live master or a signed map."""
    if form_code not in FORMS or not isinstance(values, dict) or not isinstance(units, dict):
        raise CaptureValidationError("Formulario o referencias de consumo no admitidos")
    if form_code == "VINTO-P1-13" and form_version >= 6 and not values.get("tipo_bobina"):
        if any(key in values and values[key] not in (None, "") for key in
               ("saldo_inicial_um", "ingreso_um", "saldo_final_um", "unidad_medida")):
            raise CaptureValidationError("P1-13: selecciona material y UM para registrar consumo")
        if not any(value not in (None, "") for value in values.values()):
            raise CaptureValidationError("P1-13: indica al menos un dato")
        return
    if form_code == "VINTO-P1-11":
        groups = values.get("_groups")
        rows = groups.get("bobinas") if isinstance(groups, dict) else None
        if not isinstance(rows, list) or not 1 <= len(rows) <= 3:
            raise CaptureValidationError("Consumo: posiciones inválidas")
        field = "tipo_material"
    else:
        rows = (values,)
        field = "tipo_bobina"
    for number, row in enumerate(rows, start=1):
        material = row.get(field) if isinstance(row, dict) else None
        unit = units.get(material) if isinstance(material, str) else None
        if not isinstance(unit, str) or not unit:
            raise CaptureValidationError(f"Consumo {number}: material sin unidad verificable en el maestro")
        if row.get("unidad_medida") != unit:
            raise CaptureValidationError(f"Consumo {number}: la UM no coincide con las referencias autorizadas; actualiza la preparación")
