"""RPB-01: standalone read-only queries; never join distinct capture streams together."""
from collections import defaultdict
from datetime import date
from decimal import Decimal, InvalidOperation
from app.reports.bobinas_production_schemas import BobinasProductionReport, ShiftSection, ProductionRow, MaterialRow, RecipeMaterialRow
from app.sectors import SECTOR_BOBINAS, scoped_sector_codes

MACHINES = ("MP1", "MP3")
BASE = """
FROM vinto_txn.capture c
JOIN vinto_config.form_version fv ON fv.id = c.form_version_id
JOIN vinto_config.form f ON f.id = fv.form_id
JOIN vinto_master.machine m ON m.id = c.machine_id
JOIN vinto_master.sector sec ON sec.id = m.sector_id
JOIN vinto_config.shift_schedule sch ON sch.id = c.shift_schedule_id
JOIN vinto_config.shift sh ON sh.id = sch.shift_id
JOIN vinto_txn.assignment a ON a.id = c.assignment_id
JOIN vinto_txn.work_order_line wol ON wol.id = a.work_order_line_id
JOIN vinto_txn.work_order_version wov ON wov.id = wol.work_order_version_id
JOIN vinto_txn.work_order wo ON wo.id = wov.work_order_id
WHERE c.operating_date = %s AND m.code = %s
  AND sec.code = ANY(%s) AND wo.qa_retired IS FALSE
  AND fv.area = 'production' AND c.status IN ('submitted','closed')
  AND f.code = %s
"""
# The F3 source capture is unique for each numbered bobbin. Missing metraje
# remains NULL; the query must never derive it from weight or grammage.
PRODUCTION_SQL = """
SELECT c.id, sh.code, sh.name, ar.code, av.description, b.weight_kg,
       d.value_decimal, d.value_integer, d.value_text
""" + BASE.replace("WHERE c.operating_date", """JOIN vinto_txn.bobbin b ON b.source_capture_id = c.id AND b.sequence_number IS NOT NULL
JOIN vinto_master.article_version av ON av.id = b.article_version_id
JOIN vinto_master.article ar ON ar.id = av.article_id
LEFT JOIN vinto_config.field_definition fd ON fd.form_version_id = c.form_version_id
 AND fd.key = 'metraje' AND fd.field_group_id IS NULL
LEFT JOIN vinto_txn.capture_detail d ON d.capture_id = c.id AND d.field_definition_id = fd.id AND d.group_row_id IS NULL
WHERE c.operating_date""") + " ORDER BY sh.code, ar.code, c.id"

FIBER_SQL = """
SELECT c.id, sh.code, sh.name,
       MAX(d.value_text) FILTER (WHERE fd.key = 'material') AS material,
       MAX(d.value_integer) FILTER (WHERE fd.key = 'cantidad_um') AS quantity,
       MAX(d.value_decimal) FILTER (WHERE fd.key = 'peso_unitario_real') AS unit_weight
""" + BASE.replace("WHERE c.operating_date", """JOIN vinto_config.field_definition fd ON fd.form_version_id = c.form_version_id
 AND fd.key = ANY(ARRAY['material','cantidad_um','peso_unitario_real'])
LEFT JOIN vinto_txn.capture_detail d ON d.capture_id = c.id AND d.field_definition_id = fd.id AND d.group_row_id IS NULL
WHERE c.operating_date""").replace("  AND f.code = %s\n","  AND f.code = %s\nGROUP BY c.id, sh.code, sh.name\n") + " ORDER BY sh.code, c.id"

# P1-31 has daily, machine-specific consumption, not per shift or product.
# Keep a separate daily annex; do not invent shift/product allocations.
CHEMICAL_SQL = """
SELECT c.id,
       MAX(d.value_text) FILTER (WHERE fd.key = 'codigo_de_insumo') AS code,
       MAX(d.value_text) FILTER (WHERE fd.key = 'insumo_quimico') AS material,
       MAX(d.value_text) FILTER (WHERE fd.key = %s) AS daily_kg
""" + BASE.replace("WHERE c.operating_date", """JOIN vinto_config.field_definition fd ON fd.form_version_id = c.form_version_id
 AND fd.key = ANY(ARRAY['codigo_de_insumo','insumo_quimico','consumo_dia_mp1_kg','consumo_dia_mp3_kg'])
LEFT JOIN vinto_txn.capture_detail d ON d.capture_id = c.id AND d.field_definition_id = fd.id AND d.group_row_id IS NULL
WHERE c.operating_date""").replace("  AND f.code = %s\n","  AND f.code = %s\nGROUP BY c.id\n") + " ORDER BY c.id"

# P1-32 is recorded against a physical bobbin; the origin F3 supplies its OT,
# product and operational shift. Its quantities must never be added across UMs.
RECIPE_CONSUMPTION_SQL = """
SELECT c.id, sh.code, sh.name, ar.code, av.description,
       MAX(d.value_text) FILTER (WHERE fd.key='codigo_de_insumo') AS material_code,
       MAX(d.value_text) FILTER (WHERE fd.key='insumo_quimico') AS material,
       MAX(d.value_text) FILTER (WHERE fd.key='unidad_medida') AS unit,
       MAX(d.value_decimal) FILTER (WHERE fd.key='consumo_turno_um') AS quantity_um,
       MAX(d.value_decimal) FILTER (WHERE fd.key='consumo_turno_kg') AS legacy_kg,
       fv.version_number
FROM vinto_txn.capture c
JOIN vinto_config.form_version fv ON fv.id=c.form_version_id AND fv.area='quality'
JOIN vinto_config.form f ON f.id=fv.form_id AND f.code='VINTO-P1-32'
JOIN vinto_txn.bobbin b ON b.id=c.bobbin_id
JOIN vinto_txn.capture origin ON origin.id=b.source_capture_id
JOIN vinto_txn.assignment ass ON ass.id=origin.assignment_id
JOIN vinto_txn.work_order_line wol ON wol.id=ass.work_order_line_id
JOIN vinto_txn.work_order_version wov ON wov.id=wol.work_order_version_id
JOIN vinto_txn.work_order wo ON wo.id=wov.work_order_id
JOIN vinto_master.article_version av ON av.id=wol.article_version_id
JOIN vinto_master.article ar ON ar.id=av.article_id
JOIN vinto_master.machine m ON m.id=b.machine_id
JOIN vinto_master.sector sec ON sec.id=m.sector_id
JOIN vinto_config.shift_schedule sch ON sch.id=origin.shift_schedule_id
JOIN vinto_config.shift sh ON sh.id=sch.shift_id
JOIN vinto_txn.capture_group_row gr ON gr.capture_id=c.id AND gr.form_version_id=c.form_version_id
JOIN vinto_txn.capture_detail d ON d.capture_id=c.id AND d.group_row_id=gr.id
JOIN vinto_config.field_definition fd ON fd.id=d.field_definition_id
WHERE origin.operating_date=%s AND m.code=%s AND sec.code=ANY(%s)
  AND wo.qa_retired IS FALSE AND c.status IN ('submitted','closed')
  AND fd.key=ANY(ARRAY['codigo_de_insumo','insumo_quimico','unidad_medida','consumo_turno_um','consumo_turno_kg'])
GROUP BY c.id, sh.code, sh.name, ar.code, av.description, gr.id, fv.version_number
ORDER BY sh.code, ar.code, gr.row_number
"""

class BobinasReportForbidden(Exception): pass
class BobinasReportSourceError(Exception): pass

def decimal(value):
    if value is None: return None
    try:
        number = Decimal(str(value))
        if not number.is_finite() or number < 0: raise ValueError()
        return number
    except (ValueError, InvalidOperation):
        raise BobinasReportSourceError("Invalid numeric source value") from None

def output_number(value):
    return format(value, "f")

def build_report(operating_date, machine, productions, fibers, chemicals, recipe_consumptions=()):
    if machine not in MACHINES: raise ValueError("Unexpected machine")
    sections = {}
    product_groups = defaultdict(lambda: [set(), Decimal(0), Decimal(0), False, "", ""])
    fiber_groups = defaultdict(lambda: defaultdict(Decimal))
    notes = []
    for capture_id, shift_code, shift_name, code, name, weight, dec_m, int_m, text_m in productions:
        key = (shift_code, code)
        entry = product_groups[key]
        if capture_id in entry[0]: continue
        entry[0].add(capture_id)
        weight_value = decimal(weight)
        if weight_value is None: raise BobinasReportSourceError("Missing bobbin weight")
        entry[1] += weight_value
        fields = [v for v in (dec_m, int_m, text_m) if v is not None]
        if fields:
            entry[2] += decimal(fields[0])
        else:
            entry[3] = True
        entry[4], entry[5] = name, shift_name
        sections[shift_code] = shift_name
    for capture_id, shift_code, shift_name, material, quantity, unit_weight in fibers:
        sections[shift_code] = shift_name
        if material is None or quantity is None or unit_weight is None:
            notes.append("Hay registros de fibra históricos que no permiten calcular su subtotal.")
            continue
        amount = decimal(quantity) * decimal(unit_weight)
        fiber_groups[shift_code][material] += amount
    recipe_totals = defaultdict(Decimal)
    recipe_names = {}
    for (capture_id, shift_code, shift_name, product_code, product_name,
         code, material, unit, quantity_um, legacy_kg, version_number) in recipe_consumptions:
        if not code or not material:
            notes.append("Algunas capturas P1-32 carecen de identificacion de insumo.")
            continue
        if version_number >= 2:
            if not unit or quantity_um is None:
                notes.append("Hay registros P1-32 sin UM o consumo valido.")
                continue
            quantity = quantity_um
        else:
            unit, quantity = "KG", legacy_kg
            if quantity is None:
                notes.append("Una captura historica P1-32 no tiene consumo KG.")
                continue
        if unit not in ("KG", "LT", "UN", "M", "G", "L", "MT") and not str(unit).strip():
            notes.append("Hay un consumo P1-32 sin unidad valida.")
            continue
        key = (shift_code, product_code, code, unit)
        recipe_totals[key] += decimal(quantity)
        recipe_names[key] = (product_name, material)
        sections[shift_code] = shift_name
    outputs = []
    for shift_code in sorted(sections, key=lambda code: (0 if "mañ" in sections[code].lower() or "man" in sections[code].lower() else 1 if "noch" in sections[code].lower() else 2, code)):
        products = []
        for (shift, code), (ids, weight, metraje, incomplete, name, _) in sorted(product_groups.items()):
            if shift != shift_code: continue
            products.append(ProductionRow(article_code=code, product=name, bobbins=len(ids),
                weight_kg=output_number(weight), metraje_total=None if incomplete else output_number(metraje),
                metraje_incomplete=incomplete))
        fiber = [MaterialRow(code="—", material=name, weight_kg=output_number(weight), source="VINTO-P1-04")
                 for name, weight in sorted(fiber_groups[shift_code].items())]
        recipe_rows = [RecipeMaterialRow(product_code=product_code, product=recipe_names[key][0],
                            code=code, material=recipe_names[key][1], unit=unit,
                            quantity=output_number(quantity))
                       for key, quantity in sorted(recipe_totals.items())
                       for shift, product_code, code, unit in [key] if shift==shift_code]
        outputs.append(ShiftSection(shift_code=shift_code, shift_name=sections[shift_code],
                                    production=products, fiber=fiber, recipe_materials=recipe_rows))
    daily = defaultdict(Decimal)
    if any(fiber_groups.values()):
        notes.append("Fibra P1-04 no registra código de material: se muestra el nombre sin inventar código.")
    for _, code, material, total in chemicals:
        # Invalid or blank daily text is not silently treated as zero.
        if not code or not material or total is None or not str(total).strip():
            notes.append("Algunos registros de químicos carecen de código, material o consumo diario.")
            continue
        try:
            amount = decimal(str(total).strip())
        except BobinasReportSourceError:
            notes.append("Un consumo químico diario no tiene un valor numérico válido.")
            continue
        daily[(code, material)] += amount
    if daily:
        notes.append("Químicos: consumo diario por máquina sin asignación verificable a turno o producto.")
    chemical_rows = [MaterialRow(code=code, material=material, weight_kg=output_number(q), source="VINTO-P1-31")
                     for (code, material), q in sorted(daily.items())]
    return BobinasProductionReport(operating_date=operating_date, machine=machine, shifts=outputs,
        chemicals_daily=chemical_rows, notes=sorted(set(notes)))

def get_bobinas_report(connection, *, sectors, operating_date: date, machine: str):
    allowed = scoped_sector_codes(sectors)
    if SECTOR_BOBINAS not in allowed: raise BobinasReportForbidden()
    if machine not in MACHINES: raise ValueError("Invalid machine")
    scope = [SECTOR_BOBINAS]
    with connection.transaction():
        connection.execute("SET TRANSACTION READ ONLY")
        production = connection.execute(PRODUCTION_SQL, (operating_date, machine, scope, "VINTO-P1-03")).fetchall()
        fiber = connection.execute(FIBER_SQL, (operating_date, machine, scope, "VINTO-P1-04")).fetchall()
        chemicals = connection.execute(CHEMICAL_SQL, ("consumo_dia_mp1_kg" if machine == "MP1" else "consumo_dia_mp3_kg",
            operating_date, machine, scope, "VINTO-P1-31")).fetchall()
        recipe_consumptions = connection.execute(RECIPE_CONSUMPTION_SQL, (operating_date, machine, scope)).fetchall()
    return build_report(operating_date, machine, production, fiber, chemicals, recipe_consumptions)
