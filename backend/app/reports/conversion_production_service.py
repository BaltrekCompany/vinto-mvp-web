"""RPROD-03B: read confirmed production and consumption at their persisted grain.

No recipe estimates, mutable nominal-weight recalculations or cross-product joins.
Historical KG is never relabelled. A material with an unverifiable link/unit or
negative consumption remains visible outside the totals ready for Expertus.
"""
from collections import defaultdict
from datetime import date
from decimal import Decimal, InvalidOperation, localcontext
import re

from app.conversion_material_units import MATERIALS_SQL
from app.production_pallets import P112_MACHINES, P113_MACHINES
from app.reports.conversion_production_schemas import (
    ConversionProductionReport, ConversionShift, ConversionProduct, ConversionProductionTotals,
    ConversionMaterial, PendingConversionMaterial, ConversionUnitTotal,
)
from app.reports.rewinding_production_service import shift_order
from app.sectors import SECTOR_CONVERSION, scoped_sector_codes

P111, P112, P113 = "VINTO-P1-11", "VINTO-P1-12", "VINTO-P1-13"
MACHINES = (*P112_MACHINES, *P113_MACHINES)
BALANCES = ("saldo_inicial", "ingreso", "saldo_final")

# One row per capture. The pallet is 1:1; the repeated P1-11 positions are
# aggregated in an independent lateral query. Numeric values are cast to text
# before JSON aggregation to preserve decimal precision in the driver.
CAPTURES_SQL = """
WITH selected AS (
    SELECT c.id, c.form_version_id, fv.version_number, f.code AS form_code,
           c.captured_at, sh.code AS shift_code, sh.name AS shift_name,
           ar.code AS article_code, av.description AS product,
           wo.id AS work_order_id, wol.line_code, c.machine_id, wol.article_version_id
    FROM vinto_txn.capture c
    JOIN vinto_config.form_version fv ON fv.id=c.form_version_id AND fv.area='production'
    JOIN vinto_config.form f ON f.id=fv.form_id AND f.code=ANY(%s)
    JOIN vinto_master.machine m ON m.id=c.machine_id
    JOIN vinto_master.sector sec ON sec.id=m.sector_id
    JOIN vinto_config.shift_schedule sch ON sch.id=c.shift_schedule_id
    JOIN vinto_config.shift sh ON sh.id=sch.shift_id
    LEFT JOIN vinto_txn.assignment a ON a.id=c.assignment_id
    LEFT JOIN vinto_txn.work_order_line wol ON wol.id=a.work_order_line_id
    LEFT JOIN vinto_txn.work_order_version wov ON wov.id=wol.work_order_version_id
    LEFT JOIN vinto_txn.work_order wo ON wo.id=wov.work_order_id
    LEFT JOIN vinto_master.article_version av ON av.id=wol.article_version_id
    LEFT JOIN vinto_master.article ar ON ar.id=av.article_id
    WHERE c.operating_date=%s AND m.code=%s AND sec.code=%s
      AND c.status IN ('submitted','closed')
      AND (c.assignment_id IS NULL OR (a.machine_id=c.machine_id AND wo.qa_retired IS FALSE
           AND wo.status IN ('published','in_progress','closed')))
)
SELECT s.id, s.shift_code, s.shift_name, s.article_code, s.product, s.form_code,
       s.version_number,
       CASE WHEN p.capture_id IS NULL THEN NULL ELSE
         (p.work_order_id=s.work_order_id AND p.line_code=s.line_code
          AND p.machine_id=s.machine_id AND p.article_version_id=s.article_version_id) END,
       p.quantity_jabas, p.total_weight_kg, d.fields, g.rows
FROM selected s
LEFT JOIN vinto_txn.production_pallet p ON p.capture_id=s.id
CROSS JOIN LATERAL (
    SELECT COALESCE(jsonb_object_agg(fd.key,
      COALESCE(cd.value_text,cd.value_decimal::text,cd.value_integer::text)), '{}'::jsonb) AS fields
    FROM vinto_txn.capture_detail cd
    JOIN vinto_config.field_definition fd ON fd.id=cd.field_definition_id AND fd.form_version_id=s.form_version_id
    WHERE cd.capture_id=s.id AND cd.group_row_id IS NULL
      AND fd.key IN ('tipo_bobina','unidad_medida','saldo_inicial_kg','ingreso_kg','saldo_final_kg',
                     'saldo_inicial_um','ingreso_um','saldo_final_um','cantidad_jabas','peso_bobina_consumida')
) d
CROSS JOIN LATERAL (
    SELECT COALESCE(jsonb_agg(row_fields.fields ORDER BY gr.row_number), '[]'::jsonb) AS rows
    FROM vinto_txn.capture_group_row gr
    JOIN vinto_config.field_group fg ON fg.id=gr.field_group_id AND fg.form_version_id=s.form_version_id AND fg.code='bobinas'
    CROSS JOIN LATERAL (
        SELECT COALESCE(jsonb_object_agg(fd.key, COALESCE(cd.value_text,cd.value_decimal::text)), '{}'::jsonb) AS fields
        FROM vinto_txn.capture_detail cd
        JOIN vinto_config.field_definition fd ON fd.id=cd.field_definition_id AND fd.form_version_id=s.form_version_id
        WHERE cd.capture_id=s.id AND cd.group_row_id=gr.id
          AND fd.key IN ('tipo_material','unidad_medida','saldo_inicial_kg','ingreso_kg','saldo_final_kg',
                        'saldo_inicial_um','ingreso_um','saldo_final_um')
    ) row_fields
    WHERE gr.capture_id=s.id AND gr.form_version_id=s.form_version_id
) g
ORDER BY s.shift_code, s.article_code, s.captured_at, s.id
"""


class ConversionReportForbidden(Exception):
    pass


class ConversionReportSourceError(Exception):
    pass


def decimal(value):
    if value is None or isinstance(value, bool):
        return None
    try:
        text = format(value, "f") if isinstance(value, Decimal) and value.is_finite() else str(value).strip()
        if len(text) > 80 or not re.fullmatch(r"-?[0-9]+(?:\.[0-9]+)?", text):
            return None
        result = Decimal(text)
        return result if result.is_finite() else None
    except (InvalidOperation, ValueError):
        return None


def fmt(value):
    return format(abs(value) if value == 0 else value, "f") if value is not None else None


def source_forms(machine):
    if machine in P112_MACHINES:
        return (P111, P112)
    if machine in P113_MACHINES:
        return (P113,)
    raise ValueError("Invalid conversion report machine")


def declared_materials(row):
    """Return only actual submitted positions, not recipe members."""
    _, _, _, _, _, form, version, _, _, _, fields, positions = row
    if form == P111:
        if not positions:
            raise ConversionReportSourceError("Missing P1-11 positions")
        return [(p.get("tipo_material") if version >= 3 else None, p, version) for p in positions]
    if form == P113:
        if version >= 6 and not fields.get("tipo_bobina") and not any(k+"_um" in fields for k in BALANCES):
            return []  # production-only capture, not an unlinked consumption
        return [(fields.get("tipo_bobina") if version >= 3 else None, fields, version)]
    return []


def consumption(values, version, form):
    # P1-13 legacy has a declared consumed weight, not the v3 balance contract.
    if form == P113 and version < 3 and not any(k+"_kg" in values for k in BALANCES):
        return decimal(values.get("peso_bobina_consumida"))
    suffix = "_um" if version >= 5 else "_kg"
    amounts = []
    for key in BALANCES:
        raw = values.get(key+suffix)
        if raw is None:
            # Optional balances since v4; prior versions require all three.
            if version < 4:
                return None
            amounts.append(Decimal(0))
        else:
            n = decimal(raw)
            if n is None:
                return None
            amounts.append(n)
    return amounts[0]+amounts[1]-amounts[2]


def add_material(entry, form, code, values, version, master, *, missing_product=False):
    item = master.get(code) if isinstance(code, str) else None
    # v5's persisted UM is authoritative about the quantity, not today's recipe.
    unit = values.get("unidad_medida") if version >= 5 else "KG"
    unit = unit if isinstance(unit, str) and unit else None
    quantity = consumption(values, version, form)
    known_code = code if item else None
    name = item[0] if item else ("Bobina/insumo declarado" if version >= 3 or form == P111 else "Bobina declarada (formulario histórico)")
    if missing_product:
        reason = "missing_product"
    elif version < 3 and form == P113:
        reason = "legacy_contract"
    elif not item:
        reason = "missing_link"
    elif unit != item[1]:
        reason = "unit_mismatch"
    elif quantity is None:
        reason = "missing_quantity"
    elif quantity < 0:
        reason = "negative_consumption"
    else:
        entry["materials"][(code, name, unit)] += quantity
        return
    key = (known_code, name, unit, reason)
    # Unknown amounts cannot be represented as zero or a misleading subtotal.
    prior = entry["pending"].get(key, Decimal(0))
    entry["pending"][key] = None if prior is None or quantity is None else prior + quantity


def add_production(entry, form, version, pallet_valid, jabas, weight, fields):
    if form == P111:
        if pallet_valid is not None:
            raise ConversionReportSourceError("P1-11 unexpectedly has pallet")
        return
    entry["production_source"] = True
    minimum = 4 if form == P112 else 3
    if version < minimum:
        if pallet_valid is not None:
            raise ConversionReportSourceError("Unexpected historical pallet")
        entry["incomplete"] = True
        entry["notes"].add("Producción histórica sin pallet persistido: los totales incluyen solo pallets verificables.")
        return
    # P1-13 v4/v5 supports consumption-only submissions without a pallet.
    recorded_jabas = fields.get("cantidad_jabas")
    if form == P113 and version >= 4 and recorded_jabas is None and pallet_valid is None:
        entry["verified_production"] = True
        return
    w = decimal(weight)
    if pallet_valid is not True or not isinstance(jabas, int) or jabas <= 0 or decimal(recorded_jabas) != jabas or w is None or w <= 0:
        raise ConversionReportSourceError("Missing or conflicting production pallet")
    entry["verified_production"] = True
    entry["pallets"] += 1  # One immutable record per capture; number only unique per OT + line.
    entry["jabas"] += jabas
    entry["weight"] += w


def build_report(operating_date, machine, rows, master):
    forms = source_forms(machine)
    products, shifts, seen = {}, {}, {}
    # Decimal arithmetic, never binary floating point. Capture validator limits
    # numeric input; enough precision for the stored numbers and daily sums.
    with localcontext() as ctx:
        ctx.prec = 80
        for row in rows:
            cid, shift, shift_name, code, product, form, version, pallet_valid, jabas, weight, fields, positions = row
            if cid in seen:
                if seen[cid] != row:
                    raise ConversionReportSourceError("Conflicting capture rows")
                continue
            seen[cid] = row
            if form not in forms or not shift or not shift_name or bool(code) != bool(product):
                raise ConversionReportSourceError("Invalid conversion product context")
            missing_product = not code
            code = code or ""  # Internal key only; API uses null, never a fabricated article code.
            product = product or "Pendiente de vinculación (sin producto asociado)"
            entry = products.setdefault((shift, code), {
                "name": product, "pallets": 0, "jabas": 0, "weight": Decimal(0),
                "production_source": False, "verified_production": False, "incomplete": False,
                "materials": defaultdict(Decimal), "pending": {}, "notes": set(),
            })
            if entry["name"] != product:
                entry["name"] = product
                entry["notes"].add("Se muestra la descripción histórica más reciente del código de producto.")
            shifts[shift] = shift_name
            if missing_product:
                entry["notes"].add("Registro sin producto asociado: excluido de los totales listos para Expertus.")
            else:
                add_production(entry, form, version, pallet_valid, jabas, weight, fields)
            for material, values, v in declared_materials(row):
                add_material(entry, form, material, values, v, master, missing_product=missing_product)

        report_shifts = []
        for shift in sorted(shifts, key=lambda key: shift_order(key, shifts[key])):
            result = []
            for (product_shift, code), e in sorted(products.items()):
                if product_shift != shift:
                    continue
                if not e["production_source"]:
                    e["notes"].add("Sin registros de producción confirmados para este producto y turno.")
                sums = defaultdict(Decimal)
                materials = []
                for (material, name, unit), quantity in sorted(e["materials"].items()):
                    materials.append(ConversionMaterial(code=material, material=name, unit=unit, quantity=fmt(quantity)))
                    sums[unit] += quantity
                pending = [
                    PendingConversionMaterial(code=k[0], material=k[1], unit=k[2], reason=k[3], quantity=fmt(q))
                    for k, q in sorted(e["pending"].items(), key=lambda pair: tuple(x or "" for x in pair[0]))
                ]
                if not materials and not pending:
                    e["notes"].add("Sin registros de consumo confirmados para este producto y turno.")
                result.append(ConversionProduct(
                    article_code=code or None, product=e["name"],
                    production=ConversionProductionTotals(
                        pallets=e["pallets"] if e["verified_production"] else None,
                        jabas=e["jabas"] if e["verified_production"] else None,
                        weight_kg=fmt(e["weight"]) if e["verified_production"] else None,
                        incomplete=e["incomplete"],
                    ),
                    materials=materials, pending_materials=pending,
                    expertus_material_totals=[ConversionUnitTotal(unit=u, quantity=fmt(q)) for u,q in sorted(sums.items())],
                    notes=sorted(e["notes"]),
                ))
            report_shifts.append(ConversionShift(shift_code=shift, shift_name=shifts[shift], products=result))
    return ConversionProductionReport(operating_date=operating_date, machine=machine, shifts=report_shifts, notes=[
        "Consumo = saldo inicial + ingreso − saldo final; saldos opcionales vacíos cuentan como cero para ese cálculo.",
        "UM histórica KG y UM registrada v5 se conservan. No se mezclan unidades ni se convierten cantidades.",
        "Los pendientes y consumos negativos se excluyen de los totales listos para Expertus. No se estiman materiales desde recetas.",
    ] if report_shifts else [])


def get_conversion_report(connection, *, sectors, operating_date: date, machine: str):
    if SECTOR_CONVERSION not in scoped_sector_codes(sectors):
        raise ConversionReportForbidden()
    forms = source_forms(machine)
    with connection.transaction():
        connection.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        rows = connection.execute(CAPTURES_SQL, (list(forms), operating_date, machine, SECTOR_CONVERSION)).fetchall()
        codes = sorted({code for row in rows for code, _, _ in declared_materials(row) if isinstance(code, str) and code})
        master = {code: (name, unit) for code, name, unit in connection.execute(MATERIALS_SQL, (codes,)).fetchall()} if codes else {}
    return build_report(operating_date, machine, rows, master)
