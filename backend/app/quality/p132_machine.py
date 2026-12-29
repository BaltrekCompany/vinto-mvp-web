"""P1-32 machine capture: production assignment supplies product and shift, never a bobbin."""
import base64
import hashlib
import json
import uuid
from datetime import datetime, timedelta, timezone

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from fastapi import HTTPException

from app import capture_service as cs
from app.assignments import service as assignments, execution_read
from app.authz.engine import authorize
from app.authz.policies import Operation
from app.config import settings
from app.quality import capture_service as quality
from app.quality.offline_capture_scope import _canonical
from app.sectors import scoped_sector_codes

FORM = "VINTO-P1-32"
DOMAIN = b"VINTO-P132-MACHINE-CONTEXT-V1\x00"


def grant(connection, user, machine_code, *, lock=False):
    if machine_code not in ("MP1", "MP3"):
        raise HTTPException(403, "Máquina no autorizada para P1-32")
    decision = authorize(connection, user, Operation.QUALITY_MACHINE_CAPTURE, machine_code, FORM, lock=lock)
    if not decision.allowed or decision.grant_id is None or decision.effective_version != 2:
        raise HTTPException(403, "Formulario P1-32 v2 no autorizado")
    return decision


def active_context(connection, user, machine_code):
    """One currently producing line, or explicit conflict; never pick an arbitrary OT."""
    active = assignments.get_active_lines(connection, machine_code=machine_code,
        sectors=user.sectors, machine_codes=[machine_code])
    candidates = [item.assignment for item in active.items if item.stale is False]
    state = execution_read.read_machine_execution(connection, machine_code=machine_code,
        sectors=user.sectors, machine_codes=[machine_code])
    if state["line_execution"]:
        started = {r["assignment_id"] for r in state["assignments"] if r["status"] == "in_production"}
        candidates = [a for a in candidates if a.id in started]
    if len(candidates) != 1:
        raise HTTPException(409, "P1-32 requiere una única línea vigente en producción para la máquina")
    a = candidates[0]
    return {"assignment_id":str(a.id), "machine_code":machine_code,
            "product_code":a.line.article_code, "product_name":a.line.article_description,
            "work_order":a.work_order_number, "line":a.line.line_code,
            "pv":a.line.pv_reference, "shift":a.shift_name,
            "operating_date":a.operating_date.isoformat()}


def recipe_items(connection, product_code):
    from app.quality.chemical_catalog import RECIPE_MATERIALS_SQL
    from app.p111_recipe_policy import recipe_codes
    allowed = recipe_codes().get(product_code)
    if not allowed:
        raise HTTPException(409, "El producto de la OT no tiene receta configurada")
    rows = connection.execute(RECIPE_MATERIALS_SQL, (list(allowed),)).fetchall()
    if missing := allowed - {r[1] for r in rows}:
        raise HTTPException(409, f"La receta tiene {len(missing)} materiales no disponibles en el maestro")
    return [{"id":str(r[0]),"code":r[1],"name":r[2],"unit":r[3]} for r in rows]


def context_and_recipe(connection, user, machine_code):
    context = active_context(connection, user, machine_code)
    return {"context":context, "items":recipe_items(connection, context["product_code"])}


def _key():
    secret = settings.offline_quality_signing_seed_hex
    if secret is None:
        raise HTTPException(503, "Configuración offline no disponible")
    try:
        return Ed25519PrivateKey.from_private_bytes(bytes.fromhex(secret.get_secret_value()))
    except ValueError as exc:
        raise HTTPException(503, "Configuración offline no válida") from exc


def ticket(user, device, snapshot, decision, data):
    now = datetime.now(timezone.utc)
    payload = {"user":str(user.user_id), "device":str(device), "snapshot":str(snapshot),
               "grant":str(decision.grant_id), "version":decision.effective_version,
               "expires":int((now+timedelta(hours=12)).timestamp()), "context":data["context"],
               "items":data["items"]}
    raw = _canonical(payload)
    sign = _key().sign(DOMAIN+raw)
    return base64.urlsafe_b64encode(raw).decode()+"."+base64.urlsafe_b64encode(sign).decode()


def read_ticket(token, *, user, device, snapshot, machine, version, context_version):
    if not isinstance(token,str) or len(token)>131072 or hashlib.sha256(token.encode()).hexdigest()!=context_version:
        raise HTTPException(422, "Contexto P1-32 inválido")
    try:
        raw, sig = map(base64.urlsafe_b64decode, token.split("."))
        _key().public_key().verify(sig, DOMAIN+raw)
        data = json.loads(raw)
        if (data["user"],data["device"],data["snapshot"],data["version"],data["context"]["machine_code"]) != (
            str(user.user_id),str(device),str(snapshot),version,machine):
            raise ValueError("scope")
    except (ValueError,TypeError,KeyError,InvalidSignature) as exc:
        raise HTTPException(403,"Autorización de receta P1-32 no válida") from exc
    return data


def offline_values(signed, raw):
    """Convert editable strings to the same validated grouped payload as online."""
    if not isinstance(raw,dict) or set(raw)!={"rows","notes"} or not isinstance(raw["notes"],str) or not isinstance(raw["rows"],dict):
        raise HTTPException(422,"Mediciones P1-32 inválidas")
    items={item["id"]:item for item in signed["items"]}
    selected=[]
    for key,row in raw["rows"].items():
        if key not in items or not isinstance(row,dict) or set(row)!={"flow","usage"} or not all(isinstance(v,str) for v in row.values()):
            raise HTTPException(422,"Material P1-32 inválido")
        item=items[key]
        flow,usage=(row[k].strip().replace(",",".") for k in ("flow","usage"))
        if not flow and not usage: continue
        import re
        if len(usage)>40 or len(flow)>40 or not re.fullmatch(r"\d+(?:\.\d{1,3})?",usage) or (flow and not re.fullmatch(r"\d+(?:\.\d{1,3})?",flow)):
            raise HTTPException(422,"Consumo P1-32 inválido")
        selected.append({"quimico_id":key,"codigo_de_insumo":item["code"],"insumo_quimico":item["name"],
                         "unidad_medida":item["unit"],"consumo_turno_um":usage,**({"caudal_ml_min":flow} if flow else {})})
    notes=raw["notes"].strip()
    if not 1<=len(selected)<=40 or len(notes)>10000:
        raise HTTPException(422,"Consumo P1-32 incompleto")
    return {"_groups":{"quimicos":selected},**({"observaciones":notes} if notes else {})}


def _context_data(connection, assignment_id, machine_code, sectors):
    row = connection.execute("""
      SELECT a.machine_id,a.shift_schedule_id,a.operating_date,ar.code
      FROM vinto_txn.assignment a
      JOIN vinto_master.machine m ON m.id=a.machine_id
      JOIN vinto_master.sector s ON s.id=m.sector_id
      JOIN vinto_txn.work_order_line l ON l.id=a.work_order_line_id
      JOIN vinto_master.article_version av ON av.id=l.article_version_id
      JOIN vinto_master.article ar ON ar.id=av.article_id
      WHERE a.id=%s AND m.code=%s AND s.code=ANY(%s)
    """,(assignment_id,machine_code,list(scoped_sector_codes(sectors)))).fetchone()
    if not row:
        raise HTTPException(409,"Asignación P1-32 no disponible")
    return row


def _capture(connection, capture_id, machine_code, user):
    return connection.execute("""
      SELECT c.id,c.status,c.assignment_id,c.bobbin_id,c.created_by,c.form_version_id,
             fv.version_number,f.code,d.external_key
      FROM vinto_txn.capture c JOIN vinto_config.form_version fv ON fv.id=c.form_version_id
      JOIN vinto_config.form f ON f.id=fv.form_id JOIN vinto_master.device d ON d.id=c.device_id
      JOIN vinto_master.machine m ON m.id=c.machine_id
      WHERE c.id=%s AND m.code=%s AND c.created_by=%s AND fv.area='quality'
    """,(capture_id,machine_code,user.user_id)).fetchone()


def _view(connection, row):
    return {"id":str(row[0]),"assignment_id":str(row[2]),"form":{"code":FORM,"version_number":row[6]},
            "values":cs._serialize_values(cs._stored_values(connection,row[0]))}


def submit(connection, user, machine_code, *, capture_id, assignment_id, device_key, values, signed=None):
    capture_id=cs._uuid(capture_id,quality.CaptureValidationError)
    assignment_id=cs._uuid(assignment_id,quality.CaptureValidationError)
    device_key=str(cs._uuid(device_key,quality.CaptureValidationError))
    with connection.transaction():
        cs._lock(connection,f"vinto-capture-id:{capture_id}")
        decision=grant(connection,user,machine_code,lock=True)
        if signed and signed["grant"]!=str(decision.grant_id):
            raise HTTPException(403,"La concesión utilizada en la preparación ya no está vigente")
        quality._context(connection,user.user_id,str(uuid.uuid4()))
        existing=_capture(connection,capture_id,machine_code,user)
        if existing:
            if (existing[1] not in ("submitted","closed") or existing[2]!=assignment_id or existing[3] is not None
                or existing[7]!=FORM or existing[8]!=device_key):
                raise quality.CaptureIdempotencyConflictError()
            product=_context_data(connection,assignment_id,machine_code,user.sectors)[3]
            clean=quality._prepare_values(connection,existing[5],FORM,values,article_code=product)[2]
            if clean!=cs._stored_values(connection,capture_id):
                raise quality.CaptureIdempotencyConflictError()
            return {"created":False,"already_submitted":True,"capture":_view(connection,existing)}
        if connection.execute("SELECT 1 FROM vinto_txn.capture WHERE id=%s",(capture_id,)).fetchone():
            raise quality.CaptureIdempotencyConflictError()
        # New submissions are always tied to the original, still-valid assignment.
        _context_data(connection,assignment_id,machine_code,user.sectors)
        ctx=cs.lock_active_assignment(connection,assignment_id,user.sectors)
        current=active_context(connection,user,machine_code)
        if current["assignment_id"]!=str(assignment_id) or (signed and (
            signed["context"]!=current or signed["expires"]<int(datetime.now(timezone.utc).timestamp()))):
            raise HTTPException(409,"El contexto de producción cambió; conservar captura para revisión")
        machine_id,schedule,date,product=_context_data(connection,assignment_id,machine_code,user.sectors)
        if (ctx.machine_id,ctx.shift_schedule_id,ctx.operating_date)!=(machine_id,schedule,date):
            raise HTTPException(409,"Contexto de máquina no coincide")
        version=cs.published_form_version(connection,FORM,machine_id,area="quality")
        fields,_,clean=quality._prepare_values(connection,version,FORM,values,article_code=product)
        if signed and signed["items"]!=recipe_items(connection,product):
            raise HTTPException(409,"La receta cambió; conservar captura para revisión")
        # One total per machine/product/shift/date, including pre-FIX03 bobbin history.
        cs._lock(connection,f"vinto-p132-turn-once:{machine_id}:{date}:{schedule}:{product}")
        existing_total=connection.execute("""
          SELECT c.id FROM vinto_txn.capture c
          JOIN vinto_config.form_version fv ON fv.id=c.form_version_id
          JOIN vinto_config.form f ON f.id=fv.form_id
          JOIN vinto_txn.assignment a ON a.id=c.assignment_id
          JOIN vinto_txn.work_order_line l ON l.id=a.work_order_line_id
          JOIN vinto_master.article_version av ON av.id=l.article_version_id
          JOIN vinto_master.article ar ON ar.id=av.article_id
          WHERE f.code=%s AND fv.area='quality' AND c.machine_id=%s
          AND c.operating_date=%s AND c.shift_schedule_id=%s AND ar.code=%s
          AND c.status IN ('submitted','closed') LIMIT 1
        """,(FORM,machine_id,date,schedule,product)).fetchone()
        if existing_total:
            raise HTTPException(409,"El consumo del turno para este producto ya fue registrado")
        device=cs._resolve_device(connection,device_key,machine_id)
        connection.execute("""
          INSERT INTO vinto_txn.capture(id,form_version_id,machine_id,shift_schedule_id,device_id,
          assignment_id,operating_date,captured_at,status,bobbin_id)
          VALUES(%s,%s,%s,%s,%s,%s,%s,clock_timestamp(),'draft',NULL)
        """,(capture_id,version,machine_id,schedule,device,assignment_id,date))
        cs._insert_details(connection,capture_id,version,[f for f in fields if f.group_id is None],clean)
        cs._insert_groups(connection,capture_id,version,fields,cs.load_groups(connection,version),clean[cs.GROUPS_KEY])
        connection.execute("UPDATE vinto_txn.capture SET status='submitted',submitted_at=clock_timestamp() WHERE id=%s",(capture_id,))
        return {"created":True,"already_submitted":False,"capture":_view(connection,_capture(connection,capture_id,machine_code,user))}


def history(connection,user,machine_code):
    grant(connection,user,machine_code)
    rows=connection.execute("""
       SELECT c.id,c.status,c.assignment_id,c.bobbin_id,c.created_by,c.form_version_id,
              fv.version_number,f.code,d.external_key,c.operating_date,sh.name,ar.code
       FROM vinto_txn.capture c JOIN vinto_config.form_version fv ON fv.id=c.form_version_id
       JOIN vinto_config.form f ON f.id=fv.form_id JOIN vinto_master.device d ON d.id=c.device_id
       JOIN vinto_master.machine m ON m.id=c.machine_id
       JOIN vinto_config.shift_schedule sch ON sch.id=c.shift_schedule_id
       JOIN vinto_config.shift sh ON sh.id=sch.shift_id
       JOIN vinto_txn.assignment a ON a.id=c.assignment_id JOIN vinto_txn.work_order_line l ON l.id=a.work_order_line_id
       JOIN vinto_master.article_version av ON av.id=l.article_version_id JOIN vinto_master.article ar ON ar.id=av.article_id
       WHERE f.code=%s AND fv.area='quality' AND m.code=%s AND c.status IN ('submitted','closed')
       ORDER BY c.captured_at DESC,c.id DESC LIMIT 100
    """,(FORM,machine_code)).fetchall()
    return [{**_view(connection,r),"operating_date":r[9].isoformat(),"shift":r[10],"product_code":r[11],
             "historical_bobbin":r[3] is not None} for r in rows]
