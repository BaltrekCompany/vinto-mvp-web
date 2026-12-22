"""RPROD-02: submitted P1-07 only, separate per-capture aggregates in a read-only snapshot."""
from collections import defaultdict
from datetime import date
from decimal import Decimal, InvalidOperation
import re

from app.reports.rewinding_production_schemas import (
    PendingMaterial, ProductionTotals, RewindingProduct, RewindingProductionReport, RewindingShift,
)
from app.sectors import SECTOR_REBOBINADO, scoped_sector_codes

MACHINES = ("BELOIT", "COPASA", "OVER")
POSITIONS = (*range(1, 12), *range(13, 23))
WEIGHT_KEYS = [f"peso_cria_{n}" for n in POSITIONS]
NUMERIC = re.compile(r"^[0-9]+(?:\.[0-9]+)?$")

# Exactly one row per confirmed capture. LATERAL aggregations are independent:
# neither many details nor many crías may multiply a weight or metraje.
# The historic versions 1/2 have no physical crías. Their 0 fields are blanks.
CAPTURES_SQL = """
WITH selected AS (
    SELECT c.id, c.form_version_id, fv.version_number, c.captured_at,
           sh.code AS shift_code, sh.name AS shift_name,
           ar.code AS article_code, av.description AS product
    FROM vinto_txn.capture c
    JOIN vinto_config.form_version fv ON fv.id=c.form_version_id AND fv.area='production'
    JOIN vinto_config.form f ON f.id=fv.form_id AND f.code='VINTO-P1-07'
    JOIN vinto_master.machine m ON m.id=c.machine_id
    JOIN vinto_master.sector sec ON sec.id=m.sector_id
    JOIN vinto_config.shift_schedule sch ON sch.id=c.shift_schedule_id
    JOIN vinto_config.shift sh ON sh.id=sch.shift_id
    JOIN vinto_txn.assignment a ON a.id=c.assignment_id
    JOIN vinto_txn.work_order_line wol ON wol.id=a.work_order_line_id
    JOIN vinto_txn.work_order_version wov ON wov.id=wol.work_order_version_id
    JOIN vinto_txn.work_order wo ON wo.id=wov.work_order_id
    JOIN vinto_master.article_version av ON av.id=wol.article_version_id
    JOIN vinto_master.article ar ON ar.id=av.article_id
    WHERE c.operating_date=%s AND m.code=%s AND sec.code=%s
      AND c.status IN ('submitted','closed') AND wo.qa_retired IS FALSE
      AND wo.status IN ('published','in_progress','closed')
)
SELECT s.id, s.shift_code, s.shift_name, s.article_code, s.product, s.version_number,
       d.mother_label, d.mother_weight, d.metraje,
       CASE WHEN s.version_number<3 THEN d.legacy_count ELSE b.child_count END,
       CASE WHEN s.version_number<3 THEN d.legacy_weight ELSE b.child_weight END
FROM selected s
CROSS JOIN LATERAL (
    SELECT MAX(cd.value_text) FILTER (WHERE fd.key='etiqueta_numero_de_bobina') AS mother_label,
           MAX(cd.value_decimal) FILTER (WHERE fd.key='peso') AS mother_weight,
           MAX(COALESCE(cd.value_text, cd.value_decimal::text, cd.value_integer::text))
                FILTER (WHERE fd.key='metraje') AS metraje,
           COUNT(*) FILTER (WHERE fd.key=ANY(%s) AND cd.value_decimal>0) AS legacy_count,
           COALESCE(SUM(cd.value_decimal) FILTER (WHERE fd.key=ANY(%s) AND cd.value_decimal>0),0) AS legacy_weight
    FROM vinto_txn.capture_detail cd
    JOIN vinto_config.field_definition fd ON fd.id=cd.field_definition_id AND fd.form_version_id=s.form_version_id
    WHERE cd.capture_id=s.id AND cd.group_row_id IS NULL
) d
CROSS JOIN LATERAL (
    SELECT COUNT(*) AS child_count, COALESCE(SUM(b.weight_kg),0) AS child_weight
    FROM vinto_txn.bobbin b
    WHERE b.source_capture_id=s.id AND b.rewind_child_position=ANY(%s) AND b.weight_kg>0
) b
ORDER BY s.shift_code, s.article_code, s.captured_at, s.id
"""


class RewindingReportForbidden(Exception):
    pass


class RewindingReportSourceError(Exception):
    pass


def numeric(value):
    if value is None:
        return None
    text = str(value).strip()
    if not isinstance(value, (Decimal, int)) and not NUMERIC.fullmatch(text):
        return None
    try:
        number = Decimal(text)
    except InvalidOperation:
        return None
    return number if number.is_finite() and number >= 0 else None


def number(value):
    return format(value, "f")


def shift_order(shift_code, name):
    codes = {"DIA": 0, "MANANA": 0, "TARDE": 1, "NOCHE": 2}
    return (codes.get(shift_code.upper(), codes.get(name.upper(), 3)), shift_code)


def build_report(operating_date, machine, rows):
    if machine not in MACHINES:
        raise ValueError("Invalid P1-07 report machine")
    products = {}
    shifts = {}
    seen = {}
    for row in rows:
        (capture_id, shift, shift_name, code, product, version, label, mother_weight,
         metraje, child_count, child_weight) = row
        if capture_id in seen:
            if seen[capture_id] != row:
                raise RewindingReportSourceError("Conflicting capture rows")
            continue
        seen[capture_id] = row
        if not code or not product or not shift:
            raise RewindingReportSourceError("Invalid product context")
        if not isinstance(child_count, int) or child_count < 0:
            raise RewindingReportSourceError("Invalid child count")
        weight = numeric(child_weight)
        if weight is None or (version >= 3 and (child_count == 0 or weight == 0)):
            raise RewindingReportSourceError("Missing P1-07 child records")
        key = (shift, code)
        entry = products.setdefault(key, {
            "name": product, "bobbins": 0, "weight": Decimal(0),
            "metraje": Decimal(0), "metraje_missing": False, "mothers": set(), "notes": set(),
            "label_weights": defaultdict(set), "mother_missing": False,
        })
        if entry["name"] != product:
            entry["notes"].add("El código tiene varias descripciones históricas; se muestra la más reciente de las capturas.")
            entry["name"] = product  # SQL ordered by capture timestamp within product
        shifts[shift] = shift_name
        entry["bobbins"] += child_count
        entry["weight"] += weight
        length = numeric(metraje)
        if length is None:
            entry["metraje_missing"] = True
        else:
            entry["metraje"] += length  # D2: exactly once per operation/capture.
        declared_weight = numeric(mother_weight)
        declared_label = label.strip() if isinstance(label, str) else ""
        if not declared_label or declared_weight is None:
            entry["mother_missing"] = True
            continue
        identity = (declared_label, declared_weight)
        if identity in entry["mothers"]:
            entry["notes"].add("Se consolidaron declaraciones de madre con la misma etiqueta y peso (identidad física no verificada).")
        entry["mothers"].add(identity)
        entry["label_weights"][declared_label].add(declared_weight)
    result = []
    for shift in sorted(shifts, key=lambda v: shift_order(v, shifts[v])):
        consolidated = []
        for (code_shift, code), entry in sorted(products.items()):
            if code_shift != shift:
                continue
            if entry["metraje_missing"]:
                entry["notes"].add("Metraje total no disponible: al menos una operación no tiene metraje numérico verificable.")
            if entry["mother_missing"]:
                entry["notes"].add("Hay declaraciones de madre incompletas; no se estiman cantidades faltantes.")
            if any(len(weights)>1 for weights in entry["label_weights"].values()):
                entry["notes"].add("Una etiqueta tiene pesos distintos: subtotal declarado ambiguo, no apto para Expertus.")
            # Aggregate the only known material type, without inventing a material
            # code from the finished article, recipe, internal ID or mother label.
            quantity = number(sum((weight for _, weight in entry["mothers"]), Decimal(0))) if entry["mothers"] else None
            consolidated.append(RewindingProduct(
                article_code=code, product=entry["name"],
                production=ProductionTotals(
                    bobbins=entry["bobbins"], weight_kg=number(entry["weight"]),
                    metraje_total=None if entry["metraje_missing"] else number(entry["metraje"]),
                    metraje_incomplete=entry["metraje_missing"],
                ),
                pending_materials=[PendingMaterial(material="Bobina madre declarada", quantity=quantity)],
                expertus_material_totals={}, notes=sorted(entry["notes"]),
            ))
        result.append(RewindingShift(shift_code=shift, shift_name=shifts[shift], products=consolidated))
    return RewindingProductionReport(operating_date=operating_date, machine=machine, shifts=result,
        notes=[
            "Metraje: suma de la operación registrada una vez por captura; interpretación provisional D2.",
            "Materia prima: sin vinculación verificable con el maestro, se muestra Pendiente de vinculación; excluida del total listo para Expertus.",
            "No se infieren otros insumos ni consumos teóricos desde recetas. La deduplicación de madres usa etiqueta y peso por fecha, máquina, turno y producto.",
        ] if result else [])


def get_rewinding_report(connection, *, sectors, operating_date: date, machine: str):
    if SECTOR_REBOBINADO not in scoped_sector_codes(sectors):
        raise RewindingReportForbidden()
    if machine not in MACHINES:
        raise ValueError("Invalid P1-07 report machine")
    with connection.transaction():
        connection.execute("SET TRANSACTION READ ONLY")
        captures = connection.execute(CAPTURES_SQL, (
            operating_date, machine, SECTOR_REBOBINADO, WEIGHT_KEYS, WEIGHT_KEYS, list(POSITIONS),
        )).fetchall()
    return build_report(operating_date, machine, captures)
