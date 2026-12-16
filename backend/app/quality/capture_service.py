"""Capturas de Calidad ligadas a una Bobina física (P1-19, P1-20 y, solo con política habilitada, los candidatos por bobina).

La autoridad del contexto es la BOBINA pedida: máquina, turno, fecha operativa, asignación, OT, línea, PV y artículo se derivan de
su captura F3 de origen (bobbin -> source_capture -> assignment -> work_order_line -> work_order_version -> work_order). NO se usa la
asignación activa, ni resolve_shift, ni lock_active_assignment, ni el turno/fecha actuales: una Bobina sigue siendo evaluable aunque
su asignación esté terminada. Solo captured_at es el instante real del ensayo (reloj de PostgreSQL).

Una captura es UNA transacción:
  lock(capture_id) -> contexto de auditoría -> idempotencia -> Bobina + contexto histórico -> [autorización efectiva, MF-13-01D.2C.1, solo con la compuerta en
  observe/enforce: usuario, perfiles, máquina+sector y concesión, FOR SHARE hasta el COMMIT] -> dispositivo -> versión publicada del
  formulario (area quality, habilitada para la máquina de la Bobina) -> validación de valores -> INSERT capture (draft, bobbin_id)
  -> INSERT capture_detail tipados -> UPDATE draft->submitted (revision 1).

NUNCA toca quality_release: ni liberar, ni rechazar, ni decided_by/decided_at/decision_reason.

POLÍTICA POSITIVA DE LA RUTA POR BOBINA (INT-01A): esta ruta solo acepta (escritura, reintento idempotente, lectura por id, historial y historial filtrado) los formularios de `_allowed_codes()`:
`CENTRAL_BOBBIN_FORM_CODES` (P1-19 y P1-20) más los candidatos por bobina que `ENABLED_BOBBIN_CANDIDATE_FORM_CODES` habilite. Que un formulario de área `quality` esté publicado y vinculado a la máquina de la Bobina
NO basta: los exclusivos de Calidad por máquina (P1-18, P1-22, P1-26, P1-27) y cualquier formulario desconocido se rechazan (422 UNSUPPORTED_FORM) y sus capturas no se leen por esta ruta (404). Los entornos de prueba
amplían la política con patch.object sobre estas constantes; la configuración real no cambia.

FORMULARIOS CANDIDATOS POR BOBINA (DEV-Q2, DEV-Q3 y DEV-CLOSE, VINTO-P1-21 / P1-24 / P1-25 / P1-28; P1-28 es una ficha DOCUMENTAL: no rechaza ni toca quality_release): `BOBBIN_CANDIDATE_FORM_CODES` los conoce y `ENABLED_BOBBIN_CANDIDATE_FORM_CODES` (VACÍA en la configuración real) los habilita; solo los entornos de
prueba lo hacen con patch.object. Un candidato no habilitado se rechaza (422), no se lista y sus capturas no se leen. Todo formulario que NO figure en `_allowed_codes()` se trata igual,
sea candidato deshabilitado, exclusivo de Calidad por máquina o desconocido, aunque esté publicado y vinculado a la máquina de la Bobina (INT-01A); P1-19 y P1-20 siguen siendo los únicos formularios centrales admitidos.
Si el formulario declara un campo con el número de bobina (`BOBBIN_CODE_FIELDS`), debe coincidir con la Bobina de la ruta: un registro contradictorio se rechaza (422).
"""

import re
import uuid
from dataclasses import dataclass, field
from datetime import date, datetime
from decimal import ROUND_HALF_UP, Decimal, localcontext

from app import capture_service as cs
from app.p111_recipe_policy import recipe_codes
from app.bobbins.errors import BobbinNotFoundError
from app.capture_errors import CaptureIdempotencyConflictError, CaptureNotFoundError, CaptureValidationError, FormNotAvailableError, UnsupportedFormDefinitionError, UnsupportedFormError, QualityBobbinFormAlreadySubmittedError
from app.quality.mother_policy import allows_mother_form
from app.quality.form_availability import available_quality_forms
from app.sectors import scoped_sector_codes

REASON = "submit quality capture"
QUALITY_AREA = "quality"
P132_FORM = "VINTO-P1-32"
P132_GROUP = "quimicos"

# POLÍTICA (INT-01A): formularios CENTRALES de Calidad por Bobina permitidos por esta ruta. Los candidatos por Bobina se suman solo si ENABLED_BOBBIN_CANDIDATE_FORM_CODES los habilita.
CENTRAL_BOBBIN_FORM_CODES: frozenset = frozenset({"VINTO-P1-19", "VINTO-P1-20"})
CHEMICAL_BOBBIN_FORM_CODES: frozenset = frozenset({P132_FORM})
# POLÍTICA: formularios candidatos por Bobina (sin homologar). Conocidos aquí; habilitados SOLO si figuran en ENABLED_… (vacío en producción).
BOBBIN_CANDIDATE_FORM_CODES: frozenset = frozenset({"VINTO-P1-21", "VINTO-P1-24", "VINTO-P1-25", "VINTO-P1-28"})
# CLOUD-DEP G.12-C4: los 4 candidatos por bobina habilitados EXCLUSIVAMENTE para QA interno sobre
# MP1/MP3 (ver backend/seed_data/forms/VINTO-P1-{21,24,25,28}.json, ya publicados y vinculados a esas
# máquinas). Ninguno homologado por VINTO; P1-28 sigue siendo documental y ninguno toca quality_release.
ENABLED_BOBBIN_CANDIDATE_FORM_CODES: frozenset = BOBBIN_CANDIDATE_FORM_CODES
# Campo manual que declara el número de bobina: debe ser exactamente el código de la Bobina de la ruta (se compara el texto recortado, sin interpretarlo).
BOBBIN_CODE_FIELDS: dict = {"VINTO-P1-21": "numero_de_bobina", "VINTO-P1-24": "numero_de_bobina", "VINTO-P1-25": "numero_de_bobina", "VINTO-P1-28": "numero_de_bobina"}

# Valor mínimo de campos enteros por formulario (MF-06): «# Cortes» de P1-25 es un entero NO negativo. El tipo `integer` admite negativos; la regla vive aquí y solo se aplica si la versión publicada declara el campo.
MIN_INTEGER_VALUES: dict = {"VINTO-P1-25": {"n_cortes": 0}}

# PROMEDIOS CALCULADOS POR EL BACKEND (MF-07, fuente de verdad): media aritmética simple, dos decimales (mitad hacia arriba). Solo se calculan y guardan si la versión publicada DECLARA el campo calculado (source = calculated);
# las capturas de versiones anteriores no los tienen y nunca se recalculan. El cliente NO puede enviarlos (422). Cada promedio usa SIEMPRE las tres mediciones indicadas (todas obligatorias en su formulario).
MEAN_RULES: dict = {
    "VINTO-P1-24": {  # MD_Ejec 26: resistencia longitudinal húmeda y transversal húmeda (Comando, Medio, Transversal)
        "promedio_longitudinal_humedo": ("resistencia_longitudinal_humeda_centro", "resistencia_longitudinal_humeda_medio", "resistencia_longitudinal_humeda_extremo"),
        "promedio_transversal_humedo": ("resistencia_transversal_humeda_centro", "resistencia_transversal_humeda_medio", "resistencia_transversal_humeda_extremo"),
    },
    "VINTO-P1-25": {  # MD_Ejec 25: resistencia longitudinal (seca) y longitudinal húmeda (Comando, Medio, Transversal)
        "promedio_resistencia_longitudinal_kgf": ("resistencia_longitudinal_centro_kgf", "resistencia_longitudinal_medio_kgf", "resistencia_longitudinal_extremo_kgf"),
        "promedio_resistencia_longitudinal_humeda_kgf": ("resistencia_longitudinal_humeda_centro_kgf", "resistencia_longitudinal_humeda_medio_kgf", "resistencia_longitudinal_humeda_extremo_kgf"),
    },
}
# P1-21 versión 2 (MD_Ejec 21): tabla de posiciones (gramaje_01 … humedad_27). Una posición está COMPLETA con sus tres valores; se exige al menos una completa y ninguna a medias. Los tres promedios usan solo las completas.
PROFILE_FORM = "VINTO-P1-21"
PROFILE_COLUMNS = ("gramaje", "peso_seco", "humedad")
PROFILE_AVERAGE_KEYS = {"gramaje": "promedio_gramaje", "peso_seco": "promedio_peso_seco", "humedad": "promedio_humedad"}
PROFILE_COUNT_KEY = "posiciones_utilizadas"
_POSITION_KEY = re.compile(r"^(gramaje|peso_seco|humedad)_(\d{2})$")
_CENTS = Decimal("0.01")


@dataclass(frozen=True)
class QualityCaptureView:
    id: uuid.UUID
    status: str
    revision: int
    captured_at: datetime
    submitted_at: datetime | None
    operating_date: date
    form_code: str
    form_version_number: int
    form_name: str
    bobbin_id: uuid.UUID
    bobbin_code: str
    machine_code: str
    machine_name: str
    shift_code: str
    shift_name: str
    work_order_id: uuid.UUID
    work_order_number: str
    line_id: uuid.UUID
    line_code: str
    pv_reference: str
    article_code: str
    article_description: str
    values: dict = field(default_factory=dict)  # clave -> valor serializable (decimales como texto exacto)


@dataclass(frozen=True)
class QualityCaptureResult:
    capture: QualityCaptureView
    created: bool
    already_submitted: bool


@dataclass(frozen=True)
class _BobbinContext:
    bobbin_id: uuid.UUID
    machine_id: uuid.UUID
    shift_schedule_id: uuid.UUID
    operating_date: date
    assignment_id: uuid.UUID
    is_mother: bool


# El artículo y la OT/línea/PV salen de la asignación HISTÓRICA de la captura (la misma que la F3 de origen; lo garantiza 0005).
_VIEW_SQL = """SELECT c.id, c.status, c.revision, c.captured_at, c.submitted_at, c.operating_date, f.code, fv.version_number, fv.name,
                      b.id, CASE WHEN b.rewind_mother_capture_id IS NOT NULL THEN
                        (SELECT btrim(d.value_text) FROM vinto_txn.capture_detail d
                         JOIN vinto_config.field_definition fd ON fd.id=d.field_definition_id
                         WHERE d.capture_id=b.rewind_mother_capture_id AND fd.key='etiqueta_numero_de_bobina' LIMIT 1)
                        ELSE b.code END, m.code, m.name, sh.code, sh.name,
                      wo.id, wo.number, l.id, l.line_code, l.pv_reference, ar.code, av.description
               FROM vinto_txn.capture c
               JOIN vinto_config.form_version fv ON fv.id = c.form_version_id
               JOIN vinto_config.form f ON f.id = fv.form_id
               JOIN vinto_txn.bobbin b ON b.id = c.bobbin_id
               JOIN vinto_master.machine m ON m.id = c.machine_id
               JOIN vinto_master.sector s ON s.id = m.sector_id
               JOIN vinto_config.shift_schedule sc ON sc.id = c.shift_schedule_id
               JOIN vinto_config.shift sh ON sh.id = sc.shift_id
               JOIN vinto_txn.assignment a ON a.id = c.assignment_id
               JOIN vinto_txn.work_order_line l ON l.id = a.work_order_line_id
               JOIN vinto_txn.work_order_version v ON v.id = l.work_order_version_id
               JOIN vinto_txn.work_order wo ON wo.id = v.work_order_id
               JOIN vinto_master.article_version av ON av.id = b.article_version_id
               JOIN vinto_master.article ar ON ar.id = av.article_id
               WHERE fv.area = 'quality' AND c.bobbin_id IS NOT NULL AND s.code = ANY(%s) AND f.code = ANY(%s)"""


def _allowed(code) -> bool:
    return isinstance(code, str) and (code in CENTRAL_BOBBIN_FORM_CODES or code in CHEMICAL_BOBBIN_FORM_CODES or (code in BOBBIN_CANDIDATE_FORM_CODES and code in ENABLED_BOBBIN_CANDIDATE_FORM_CODES))


def _allowed_codes() -> list[str]:
    """Formularios que esta ruta admite hoy (política positiva). Todo lo demás: no se acepta, no se lee y no se lista."""
    return sorted(CENTRAL_BOBBIN_FORM_CODES | CHEMICAL_BOBBIN_FORM_CODES | (BOBBIN_CANDIDATE_FORM_CODES & ENABLED_BOBBIN_CANDIDATE_FORM_CODES))


def _to_view(connection, row) -> QualityCaptureView:
    return QualityCaptureView(*row, values=cs._serialize_values(cs._stored_values(connection, row[0])))


def get_quality_capture(connection, capture_id, *, sectors) -> QualityCaptureView:
    capture_id = cs._uuid(capture_id, CaptureNotFoundError)
    row = connection.execute(_VIEW_SQL + " AND c.id = %s", (list(scoped_sector_codes(sectors)), _allowed_codes(), capture_id)).fetchone()
    if row is None:
        raise CaptureNotFoundError()
    return _to_view(connection, row)


def _bobbin_context(connection, bobbin_id, sectors) -> _BobbinContext:
    """Bobina F3 numerada o madre técnica P1-07 del alcance, nunca cría. Contexto de la captura histórica, no de asignación activa."""
    row = connection.execute(
        """SELECT b.id, b.machine_id, c.shift_schedule_id, c.operating_date, c.assignment_id,
                  b.rewind_mother_capture_id IS NOT NULL
           FROM vinto_txn.bobbin b JOIN vinto_txn.capture c ON c.id = b.source_capture_id
           JOIN vinto_master.machine m ON m.id = b.machine_id JOIN vinto_master.sector s ON s.id = m.sector_id
           WHERE b.id = %s AND (b.sequence_number IS NOT NULL OR b.rewind_mother_capture_id IS NOT NULL)
             AND b.rewind_child_position IS NULL AND s.code = ANY(%s)""",
        (bobbin_id, list(scoped_sector_codes(sectors)))).fetchone()
    if row is None or row[4] is None:
        raise BobbinNotFoundError()
    return _BobbinContext(*row)


def _published_mother_form_version(connection, form_code: str, machine_id):
    """La política propia de madres no modifica el catálogo F3 inmutable.
    Solo seis formularios de área quality y máquinas P1-07. Se exige
    autorización MF13 con grant individual en el router antes del INSERT.
    """
    machine = connection.execute(
        "SELECT code FROM vinto_master.machine WHERE id=%s", (machine_id,),
    ).fetchone()
    if machine is None or not allows_mother_form(machine[0], form_code):
        raise FormNotAvailableError()
    latest = connection.execute(
        """SELECT fv.id FROM vinto_config.form f
           JOIN vinto_config.form_version fv ON fv.form_id=f.id
           WHERE f.code=%s AND f.active AND fv.status='published'
             AND fv.area='quality'
           ORDER BY fv.version_number DESC LIMIT 1""",
        (form_code,),
    ).fetchone()
    if latest is None:
        raise FormNotAvailableError()
    return latest[0]


def available_bobbin_forms(connection, *, sectors, user=None) -> list[dict]:
    """Formularios por bobina F3 o madre P1-07, publicados y elegibles en cada máquina; no se confiere acceso automáticamente."""
    from app.authz.policies import Operation
    return available_quality_forms(connection, sectors, BOBBIN_CANDIDATE_FORM_CODES & ENABLED_BOBBIN_CANDIDATE_FORM_CODES, user=user, operation=Operation.QUALITY_BOBBIN_CAPTURE,
                                   extra_codes=CENTRAL_BOBBIN_FORM_CODES | CHEMICAL_BOBBIN_FORM_CODES)


def _check_declared_bobbin(connection, form_code, bobbin_id, clean, fields):
    """Un formulario que declara el número de bobina solo se acepta si coincide con la Bobina seleccionada (sin normalizar más que recortar espacios).
    MF-06: si la versión publicada ya no declara ese campo (P1-24 / P1-25 versión 2), no hay nada que contrastar: la Bobina viene de la ruta."""
    key = BOBBIN_CODE_FIELDS.get(form_code)
    if key is None or key not in {f.key for f in fields}:
        return
    declared = clean.get(key)
    code = connection.execute(
        """SELECT CASE WHEN b.rewind_mother_capture_id IS NULL THEN b.code ELSE
            (SELECT btrim(d.value_text) FROM vinto_txn.capture_detail d
             JOIN vinto_config.field_definition fd ON fd.id=d.field_definition_id
             WHERE d.capture_id=b.rewind_mother_capture_id
               AND fd.key='etiqueta_numero_de_bobina' LIMIT 1) END
           FROM vinto_txn.bobbin b WHERE b.id = %s""", (bobbin_id,)).fetchone()[0]
    if not isinstance(declared, str) or declared.strip() != code:
        raise CaptureValidationError(f"{key} no coincide con la bobina seleccionada")


def mean_two_decimals(values) -> Decimal:
    """Media aritmética simple EXACTA con dos decimales, mitad hacia arriba (alejándose de cero). Sin coma flotante."""
    values = list(values)
    with localcontext() as context:
        context.prec = 100
        mean = (sum(values, Decimal(0)) / len(values)).quantize(_CENTS, rounding=ROUND_HALF_UP)
    return mean if mean != 0 else Decimal("0.00")  # sin «-0.00»


def _profile_positions(manual_fields) -> dict:
    """{posición: {columna: clave}} de las posiciones que la versión publicada declara; vacío si no es una tabla de perfil."""
    positions: dict = {}
    for f in manual_fields:
        match = _POSITION_KEY.match(f.key)
        if match:
            positions.setdefault(int(match.group(2)), {})[match.group(1)] = f.key
    return positions


def _check_profile_rows(form_code, manual_fields, clean) -> None:
    """P1-21 v2: una posición a medias o ninguna posición completa se rechazan (422); un 0 es un valor, no un vacío."""
    if form_code != PROFILE_FORM:
        return
    positions = _profile_positions(manual_fields)
    if not positions:
        return
    complete, problems = 0, []
    for number in sorted(positions):
        given = [positions[number][column] in clean for column in PROFILE_COLUMNS if column in positions[number]]
        if all(given) and len(given) == len(PROFILE_COLUMNS):
            complete += 1
        elif any(given):
            problems.append(f"posición {number}: fila incompleta (se requieren gramaje, peso seco y % humedad, o dejar la fila vacía)")
    if not problems and not complete:
        problems.append("se requiere al menos una posición completa (gramaje, peso seco y % humedad)")
    if problems:
        raise CaptureValidationError("; ".join(problems))


def _calculate(form_code, manual_fields, calculated_fields, clean) -> dict:
    """Valores calculados que la versión publicada declara (promedios y, en P1-21, las posiciones utilizadas). Las capturas de versiones sin esos campos no los reciben."""
    declared = {f.key for f in calculated_fields}
    out: dict = {}
    for key, sources in MEAN_RULES.get(form_code, {}).items():
        if key in declared and all(source in clean for source in sources):
            out[key] = mean_two_decimals(clean[source] for source in sources)
    if form_code == PROFILE_FORM:
        positions = _profile_positions(manual_fields)
        complete = [n for n in sorted(positions) if all(positions[n].get(c) in clean for c in PROFILE_COLUMNS)]
        if complete:
            for column, key in PROFILE_AVERAGE_KEYS.items():
                if key in declared:
                    out[key] = mean_two_decimals(clean[positions[n][column]] for n in complete)
            if PROFILE_COUNT_KEY in declared:
                out[PROFILE_COUNT_KEY] = len(complete)
    return out


def _validate_p132(connection, clean, article_code, *, unit_aware=False):
    """Validate catalog IDs and snapshots, and forbid duplicate rows."""
    rows = clean.get(cs.GROUPS_KEY, {}).get(P132_GROUP, [])
    if not rows:
        raise CaptureValidationError("Se requiere al menos un quimico")
    allowed = recipe_codes().get(article_code)
    if not allowed:
        raise CaptureValidationError("El producto de la OT no tiene receta configurada")
    seen = set()
    for row in rows:
        try:
            chemical_id = uuid.UUID(row["quimico_id"])
        except (KeyError, TypeError, ValueError):
            raise CaptureValidationError("Identificador de quimico invalido") from None
        if chemical_id in seen:
            raise CaptureValidationError("No se permite repetir el mismo quimico")
        seen.add(chemical_id)
        material = connection.execute(
            """SELECT a.code, latest.description, u.code FROM vinto_master.article a
               JOIN LATERAL (
                   SELECT v.description, v.unit_id FROM vinto_master.article_version v
                   WHERE v.article_id=a.id ORDER BY v.version_number DESC LIMIT 1
               ) latest ON true
               JOIN vinto_master.unit u ON u.id=latest.unit_id
               WHERE a.id=%s AND a.active AND a.is_material""",
            (chemical_id,),
        ).fetchone()
        if material is None or material[0] not in allowed or row.get("codigo_de_insumo") != material[0] or row.get("insumo_quimico") != material[1]:
            raise CaptureValidationError("Material no incluido en la receta o datos del maestro desactualizados")
        if unit_aware:
            if row.get("unidad_medida") != material[2]:
                raise CaptureValidationError("La UM del insumo no coincide con el maestro")
            flow = row.get("caudal_ml_min")
            if flow is not None and (flow < 0 or flow.as_tuple().exponent < -3):
                raise CaptureValidationError("Caudal invalido")
            quantity = row.get("consumo_turno_um")
            if quantity is None or quantity < 0 or quantity.as_tuple().exponent < -3:
                raise CaptureValidationError("Consumo turno UM invalido")
        else:
            for key in ("caudal_ml_min", "consumo_turno_kg"):
                value = row.get(key)
                if value is None or value < 0 or value.as_tuple().exponent < -3:
                    raise CaptureValidationError(f"{key}: decimal invalido")



def _prepare_values(connection, form_version_id, form_code, values, *, article_code=None):
    """Campos de la versión (manuales + calculados), valores manuales validados y valores calculados por el backend. Un valor calculado enviado por el cliente es un error 422."""
    if form_code == P132_FORM:
        fields = cs.load_fields(connection, form_version_id, allow_groups=True)
        groups = cs.load_groups(connection, form_version_id)
        if len(groups) != 1 or groups[0].code != P132_GROUP:
            raise UnsupportedFormDefinitionError("P1-32 requiere exactamente el grupo quimicos")
        clean = cs.validate_form_values(fields, groups, values)
        _validate_p132(connection, clean, article_code, unit_aware=any(f.key == "consumo_turno_um" for f in fields))
        return fields, fields, clean
    fields = cs.load_fields(connection, form_version_id, allow_calculated=True)
    manual = [f for f in fields if f.source == "manual"]
    calculated = [f for f in fields if f.source == "calculated"]
    if isinstance(values, dict):
        sent = sorted(f.key for f in calculated if f.key in values)
        if sent:
            raise CaptureValidationError("; ".join(f"{key}: es un campo calculado por el sistema; no se envía" for key in sent))
    clean = cs.validate_values(manual, values)
    _check_profile_rows(form_code, manual, clean)
    return fields, manual, {**clean, **_calculate(form_code, manual, calculated, clean)}


def _check_minimums(form_code, clean):
    below = sorted(k for k, minimum in MIN_INTEGER_VALUES.get(form_code, {}).items() if k in clean and clean[k] < minimum)
    if below:
        raise CaptureValidationError("; ".join(f"{k}: debe ser un entero no negativo" for k in below))


def list_bobbin_quality_captures(connection, bobbin_id, *, form_code=None, sectors) -> list[QualityCaptureView]:
    """Capturas de Calidad enviadas de una Bobina (más recientes primero; orden solo de presentación). Sin paginación. `form_code` opcional filtra por formulario (un candidato no habilitado: 422)."""
    bobbin_id = cs._uuid(bobbin_id, BobbinNotFoundError)
    _bobbin_context(connection, bobbin_id, sectors)
    if form_code is not None and not _allowed(form_code):
        raise UnsupportedFormError()  # un formulario que la política no admite (de máquina, candidato deshabilitado o desconocido) tampoco se consulta por esta ruta
    query, params = _VIEW_SQL + " AND c.bobbin_id = %s AND c.status IN ('submitted','closed')", [list(scoped_sector_codes(sectors)), _allowed_codes(), bobbin_id]
    if form_code is not None:
        query, params = query + " AND f.code = %s", params + [form_code]
    rows = connection.execute(query + " ORDER BY c.captured_at DESC, c.id DESC", params).fetchall()
    return [_to_view(connection, r) for r in rows]


def _context(connection, actor_id, request_id):
    connection.execute("SELECT set_config('vinto.actor_id', %s, true)", (str(actor_id),))
    connection.execute("SELECT set_config('vinto.request_id', %s, true)", (request_id,))
    connection.execute("SELECT set_config('vinto.reason', %s, true)", (REASON,))


def _existing_matches(connection, existing, *, actor_id, bobbin_id, form_code, device_key, values) -> bool:
    """¿El reintento coincide EXACTAMENTE (actor, Bobina, formulario, dispositivo y valores normalizados con la versión guardada)?"""
    capture_id, status, created_by, stored_bobbin, form_version_id, stored_form_code, stored_area, stored_device_key = existing
    if (status not in ("submitted", "closed") or created_by != actor_id or stored_bobbin != bobbin_id or stored_area != QUALITY_AREA
            or stored_form_code != form_code or stored_device_key != device_key):
        return False
    try:
        product_code = None
        if form_code == P132_FORM:
            product = connection.execute(
                """SELECT a.code FROM vinto_txn.capture c
                   JOIN vinto_txn.assignment ass ON ass.id=c.assignment_id
                   JOIN vinto_txn.work_order_line wol ON wol.id=ass.work_order_line_id
                   JOIN vinto_master.article_version av ON av.id=wol.article_version_id
                   JOIN vinto_master.article a ON a.id=av.article_id
                   WHERE c.id=%s""", (capture_id,),
            ).fetchone()
            if product is None:
                return False
            product_code = product[0]
        incoming = _prepare_values(
            connection, form_version_id, form_code, values, article_code=product_code,
        )[2]
    except (CaptureValidationError, UnsupportedFormDefinitionError):
        return False
    return incoming == cs._stored_values(connection, capture_id)


def _insert_capture(connection, *, capture_id, form_version_id, context: _BobbinContext, device_id):
    # captured_at = instante real del ensayo; máquina/turno/fecha operativa/asignación = los de la Bobina (F3 histórica).
    connection.execute(
        """INSERT INTO vinto_txn.capture (id, form_version_id, machine_id, shift_schedule_id, device_id, assignment_id, operating_date, captured_at, status, bobbin_id)
           VALUES (%s,%s,%s,%s,%s,%s,%s,clock_timestamp(),'draft',%s)""",
        (capture_id, form_version_id, context.machine_id, context.shift_schedule_id, device_id, context.assignment_id, context.operating_date, context.bobbin_id))


def submit_quality_capture(connection, *, actor_id, bobbin_id, capture_id, form_code, device_key, values, request_id=None, sectors, gate=None) -> QualityCaptureResult:
    """Crea y envía una captura de Calidad de una Bobina, de forma atómica e idempotente (capture.id = capture_id del cliente).

    `gate` (MF-13-01D.2C.1, app/authz/capture_gate.py): None = comportamiento anterior. La máquina que se autoriza sale de la BOBINA persistida (captura nueva, reconfirmada tras tomar el
    bloqueo del dispositivo) o de la captura persistida (reintento); el formulario ya pasó la política positiva del servidor (`_allowed`). No interviene en ninguna regla de Calidad ni toca quality_release."""
    bobbin_id = cs._uuid(bobbin_id, BobbinNotFoundError)
    capture_id = cs._uuid(capture_id, CaptureValidationError)
    device_key = str(cs._uuid(device_key, CaptureValidationError))
    if not isinstance(form_code, str) or not form_code.strip():
        raise CaptureValidationError("form_code es obligatorio")
    if not _allowed(form_code):
        raise UnsupportedFormError()  # política positiva (INT-01A): un formulario publicado NO se acepta por el solo hecho de existir; vale también para reintentos con un capture_id ya usado
    request_id = request_id or f"quality-capture:{uuid.uuid4()}"
    with connection.transaction():
        cs._lock(connection, f"vinto-capture-id:{capture_id}")  # misma clave que F6/F3: un capture_id es único entre todas las capturas
        _context(connection, actor_id, request_id)
        existing = connection.execute(
            """SELECT c.id, c.status, c.created_by, c.bobbin_id, c.form_version_id, f.code, fv.area, d.external_key
               FROM vinto_txn.capture c JOIN vinto_config.form_version fv ON fv.id = c.form_version_id JOIN vinto_config.form f ON f.id = fv.form_id
               JOIN vinto_master.device d ON d.id = c.device_id WHERE c.id = %s""", (capture_id,)).fetchone()
        if existing is not None:
            if gate is not None:
                gate.check_existing(connection, capture_id, existing[5])  # reintento: se re-autoriza el par PERSISTIDO (existing[5] = código del formulario guardado)
            if _existing_matches(connection, existing, actor_id=actor_id, bobbin_id=bobbin_id, form_code=form_code, device_key=device_key, values=values):
                return QualityCaptureResult(get_quality_capture(connection, capture_id, sectors=sectors), created=False, already_submitted=True)
            raise CaptureIdempotencyConflictError()

        context = _bobbin_context(connection, bobbin_id, sectors)
        authorized_machine = None
        if gate is not None:
            machine_code = connection.execute("SELECT code FROM vinto_master.machine WHERE id = %s", (context.machine_id,)).fetchone()[0]
            authorized_machine = gate.check_new(connection, context.machine_id, machine_code, form_code)  # antes del dispositivo y de cualquier escritura
        device_id = cs._resolve_device(connection, device_key, context.machine_id)
        if gate is not None:  # con los bloqueos ya tomados, la bobina y su máquina definitivas deben ser las autorizadas
            gate.confirm_context(authorized_machine, _bobbin_context(connection, bobbin_id, sectors).machine_id)
        form_version_id = (_published_mother_form_version(connection, form_code, context.machine_id)
                           if context.is_mother else
                           cs.published_form_version(connection, form_code, context.machine_id, area=QUALITY_AREA))
        article_code = None
        if form_code == P132_FORM:
            product = connection.execute(
                """SELECT a.code FROM vinto_txn.assignment ass
                   JOIN vinto_txn.work_order_line line ON line.id=ass.work_order_line_id
                   JOIN vinto_master.article_version av ON av.id=line.article_version_id
                   JOIN vinto_master.article a ON a.id=av.article_id
                   WHERE ass.id=%s""", (context.assignment_id,),
            ).fetchone()
            if product is None:
                raise CaptureValidationError("El producto historico de la OT no esta disponible")
            article_code = product[0]
        fields, manual, clean = _prepare_values(connection, form_version_id, form_code, values, article_code=article_code)
        _check_declared_bobbin(connection, form_code, bobbin_id, clean, manual)
        _check_minimums(form_code, clean)

        # P1-32 consumption is a TOTAL for the machine, product and operational
        # shift/date, not an additive per-bobbin consumption. The original bobbin
        # is retained solely as the historical OT/context evidence.
        # Serialize across DIFFERENT bobbins and capture IDs using a common lock.
        if form_code == P132_FORM:
            cs._lock(connection, f"vinto-p132-turn-once:{context.machine_id}:{context.operating_date}:{context.shift_schedule_id}:{article_code}")
            previous = connection.execute(
                """SELECT previous.id
                   FROM vinto_txn.capture previous
                   JOIN vinto_config.form_version previous_version
                     ON previous_version.id=previous.form_version_id
                   JOIN vinto_config.form previous_form ON previous_form.id=previous_version.form_id
                   JOIN vinto_txn.assignment previous_assignment
                     ON previous_assignment.id=previous.assignment_id
                   JOIN vinto_txn.work_order_line previous_line
                     ON previous_line.id=previous_assignment.work_order_line_id
                   JOIN vinto_master.article_version previous_article_version
                     ON previous_article_version.id=previous_line.article_version_id
                   JOIN vinto_master.article previous_article
                     ON previous_article.id=previous_article_version.article_id
                   WHERE previous_form.code=%s AND previous_version.area='quality'
                     AND previous.machine_id=%s AND previous.operating_date=%s
                     AND previous.shift_schedule_id=%s AND previous_article.code=%s
                     AND previous.status IN ('submitted','closed')
                   LIMIT 1""",
                (P132_FORM, context.machine_id, context.operating_date,
                 context.shift_schedule_id, article_code),
            ).fetchone()
            if previous is not None:
                raise CaptureValidationError(
                    "El consumo del turno para este producto ya fue registrado en otra bobina"
                )

        # Operational rule: a physical bobbin has only ONE submitted capture
        # per Quality form, regardless of the author, device or online/offline
        # transport. Keep all historical rows untouched.
        # Serialize separate capture IDs under the same bobbin/form advisory
        # transaction lock; replays of the SAME capture ID were handled above.
        cs._lock(connection, f"vinto-quality-bobbin-once:{bobbin_id}:{form_code}")
        already = connection.execute(
            """SELECT c.id FROM vinto_txn.capture c
               JOIN vinto_config.form_version fv ON fv.id = c.form_version_id
               JOIN vinto_config.form f ON f.id = fv.form_id
               WHERE c.bobbin_id = %s AND f.code = %s
                 AND fv.area = 'quality'
                 AND c.status IN ('submitted', 'closed')
               LIMIT 1""",
            (bobbin_id, form_code),
        ).fetchone()
        if already is not None:
            raise QualityBobbinFormAlreadySubmittedError()


        _insert_capture(connection, capture_id=capture_id, form_version_id=form_version_id, context=context, device_id=device_id)
        if form_code == P132_FORM:
            cs._insert_details(connection, capture_id, form_version_id, [f for f in fields if f.group_id is None], clean)
            cs._insert_groups(connection, capture_id, form_version_id, fields, cs.load_groups(connection, form_version_id), clean[cs.GROUPS_KEY])
        else:
            cs._insert_details(connection, capture_id, form_version_id, fields, clean)
        connection.execute("UPDATE vinto_txn.capture SET status = 'submitted', submitted_at = clock_timestamp() WHERE id = %s", (capture_id,))
    return QualityCaptureResult(get_quality_capture(connection, capture_id, sectors=sectors), created=True, already_submitted=False)
