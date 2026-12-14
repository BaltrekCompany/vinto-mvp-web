"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Plus, Send, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { requestJson } from "@/lib/vinto/central-http";
import { getDeviceKey } from "@/lib/vinto/device";
import type { QualityBobbinInboxItem } from "@/lib/vinto/quality-bobbins";
import { beginSessionOperation } from "@/lib/vinto/session-epoch";

const FORM_CODE = "VINTO-P1-32";
const DECIMAL = /^\d+(?:\.\d{1,3})?$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
type Chemical = { id: string; code: string; name: string };
type Row = { key: string; chemicalId: string; flow: string; usage: string };
type Payload = { capture_id: string; form_code: typeof FORM_CODE; device_key: string; values: { observaciones?: string; _groups: { quimicos: { quimico_id: string; codigo_de_insumo: string; insumo_quimico: string; caudal_ml_min: string; consumo_turno_kg: string }[] } } };
type Pending = { bobbinId: string; payload: Payload };
type Props = { item: QualityBobbinInboxItem; online: boolean; back: () => void; onSubmitted: () => void; onSessionLost: () => void; pending: Pending | null; setPending: (v: Pending | null) => void };
const record = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const parseChemical = (v: unknown): Chemical | null => record(v) && typeof v.id === "string" && UUID.test(v.id) && typeof v.code === "string" && typeof v.name === "string" ? { id: v.id, code: v.code, name: v.name } : null;
const parseCatalog = (v: unknown): Chemical[] | null => {
    if (!record(v) || !Array.isArray(v.items)) return null;
    const rows = v.items.map(parseChemical);
    return rows.every(Boolean) ? rows as Chemical[] : null;
};
const parseCreated = (v: unknown): Chemical | null => parseChemical(v);
const parseSubmission = (v: unknown): { id: string; bobbinId: string } | null => {
    if (!record(v) || typeof v.created !== "boolean" || typeof v.already_submitted !== "boolean" || !record(v.capture)) return null;
    const c = v.capture;
    return typeof c.id === "string" && record(c.bobbin) && typeof c.bobbin.id === "string" && record(c.form) && c.form.code === FORM_CODE
        ? { id: c.id, bobbinId: c.bobbin.id } : null;
};
const emptyRow = (): Row => ({ key: crypto.randomUUID(), chemicalId: "", flow: "", usage: "" });

export function QualityChemicalCapture({ item, online, back, onSubmitted, onSessionLost, pending, setPending }: Props) {
    const [catalog, setCatalog] = useState<Chemical[]>([]);
    const [loaded, setLoaded] = useState(false);
    const [rows, setRows] = useState<Row[]>([emptyRow()]);
    const [notes, setNotes] = useState("");
    const [newName, setNewName] = useState("");
    const [notice, setNotice] = useState("");
    const [busy, setBusy] = useState(false);
    const sending = useRef(false);
    const sessionLostRef = useRef(onSessionLost);
    sessionLostRef.current = onSessionLost;
    const machineCode = item.bobbin.machine.code;
    const bobbinId = item.bobbin.id;
    const locked = busy || pending !== null;

    useEffect(() => {
        let cancelled = false;
        if (!online) { setLoaded(false); setNotice("Sin conexión: la preparación firmada de P1-32 para captura offline todavía no está habilitada."); return; }
        setLoaded(false);
        const signal = AbortSignal.timeout(10000);
        void requestJson(`/api/quality/chemicals?machine_code=${encodeURIComponent(machineCode)}`, { signal }, parseCatalog)
            .then(result => {
                if (cancelled) return;
                if (result.ok) { setCatalog(result.data); setLoaded(true); setNotice(""); }
                else if (result.status === 401) sessionLostRef.current();
                else setNotice("No se pudo consultar el catálogo autorizado de químicos.");
            }).catch(() => { if (!cancelled) setNotice("No se pudo consultar el catálogo de químicos."); });
        return () => { cancelled = true; };
    }, [machineCode, online]);

    const update = (key: string, field: keyof Row, value: string) => setRows(before => before.map(r => r.key === key ? { ...r, [field]: value } : r));
    async function addChemical() {
        if (!online) return setNotice("Para agregar un nuevo químico, conéctate y utiliza el modo online.");
        if (!loaded || locked || newName.trim().length < 2) return setNotice("Escribe el nombre del químico.");
        const live = beginSessionOperation();
        setBusy(true); setNotice("");
        try {
            const result = await requestJson("/api/quality/chemicals", { method: "POST", body: { machine_code: machineCode, name: newName.trim() }, signal: AbortSignal.timeout(15000) }, parseCreated);
            if (!live()) return;
            if (!result.ok) { if (result.status === 401) onSessionLost(); else setNotice(result.status === 403 ? "Administración no autorizó este formulario." : "No se confirmó el alta del químico. Vuelve a cargar el catálogo antes de intentarlo otra vez."); return; }
            setCatalog(before => [...before.filter(x => x.id !== result.data.id), result.data].sort((a,b) => a.code.localeCompare(b.code)));
            setNewName(""); setNotice(`Químico ${result.data.code} disponible para capturas posteriores.`);
        } finally { setBusy(false); }
    }

    function payload(): Payload | null {
        if (!loaded || rows.length < 1 || rows.length > 20) return null;
        const seen = new Set<string>();
        const detail: Payload["values"]["_groups"]["quimicos"] = [];
        for (const row of rows) {
            const chemical = catalog.find(c => c.id === row.chemicalId);
            const flow = row.flow.trim().replace(",", "."), usage = row.usage.trim().replace(",", ".");
            if (!chemical || seen.has(chemical.id) || !DECIMAL.test(flow) || !DECIMAL.test(usage)) return null;
            seen.add(chemical.id);
            detail.push({ quimico_id: chemical.id, codigo_de_insumo: chemical.code, insumo_quimico: chemical.name, caudal_ml_min: flow, consumo_turno_kg: usage });
        }
        if (notes.length > 10000) return null;
        return { capture_id: crypto.randomUUID(), form_code: FORM_CODE, device_key: getDeviceKey(), values: { ...(notes.trim() ? { observaciones: notes.trim() } : {}), _groups: { quimicos: detail } } };
    }

    async function send() {
        if (sending.current || !online) return setNotice("Este formulario requiere conexión y autorización vigente. La captura offline P1-32 aún no está habilitada.");
        const current = pending ?? (() => { const p = payload(); return p ? { bobbinId, payload: p } : null; })();
        if (!current) return setNotice("Completa todas las filas: selecciona químicos distintos y escribe números no negativos con máximo tres decimales.");
        if (current.bobbinId !== bobbinId) return setNotice("El envío pendiente pertenece a otra bobina y no puede redirigirse.");
        const live = beginSessionOperation();
        if (!pending) setPending(current);
        sending.current = true; setBusy(true); setNotice("");
        try {
            const result = await requestJson(`/api/quality/bobbins/${encodeURIComponent(current.bobbinId)}/captures`,
                { method: "POST", body: current.payload, signal: AbortSignal.timeout(20000) }, parseSubmission);
            if (!live()) return;
            if (result.ok && result.data.id === current.payload.capture_id && result.data.bobbinId === current.bobbinId) {
                setPending(null); onSubmitted(); return;
            }
            if (!result.ok && result.status === 401) { setPending(null); onSessionLost(); return; }
            if (!result.ok && [403,404,409,422].includes(result.status)) {
                setPending(null);
                setNotice("El servidor rechazó la captura o ya existe un registro. Actualiza el historial y verifica permisos, formulario y valores.");
                return;
            }
            setNotice("No se pudo confirmar el resultado. El identificador y los datos del envío se conservaron; reintenta sin modificarlos.");
        } catch {
            if (live()) setNotice("Resultado incierto. Reintenta el mismo envío para evitar duplicados.");
        } finally { sending.current = false; setBusy(false); }
    }

    return <main className="min-h-screen bg-[#f3f6f4] p-4 text-slate-950">
        <section className="mx-auto max-w-5xl rounded-2xl border bg-white p-5 shadow-sm">
            <Button variant="ghost" onClick={back}><ArrowLeft className="mr-2 h-4 w-4"/>Volver</Button>
            <h1 className="mt-3 text-2xl font-black">P1-32 · Consumo de químicos (Calidad)</h1>
            <p className="mt-2 text-sm">Bobina {item.bobbin.code} · {machineCode} · OT {item.production.work_order.number}. El registro pertenece a esta bobina y no a la OT actualmente abierta.</p>
            <p className="mt-1 text-xs text-slate-600">El consumo de turno se registra como dato declarado en kg. No se convierte desde ml/min ni se suma automáticamente entre bobinas.</p>
            {pending && <p role="status" className="mt-3 rounded-lg border border-amber-300 p-3 text-sm">Envío pendiente de confirmación: campos bloqueados para evitar duplicaciones.</p>}
            {!online && <p role="alert" className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3">Para agregar un nuevo químico, conéctate y utiliza el modo online. La captura P1-32 sin conexión requiere preparación firmada y no está habilitada todavía.</p>}
            <div className="mt-5 space-y-3">
                {rows.map((row,index) => <div className="grid gap-3 rounded-lg border p-3 md:grid-cols-[2fr_1fr_1fr_auto]" key={row.key}>
                    <div><Label>Químico / insumo {index+1}</Label><select aria-label={`Químico ${index+1}`} className="mt-2 w-full rounded-md border p-2" disabled={locked || !loaded || !online} value={row.chemicalId} onChange={e => update(row.key,"chemicalId",e.target.value)}>
                        <option value="">Seleccionar químico</option>{catalog.map(c => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
                    </select></div>
                    <div><Label>Caudal (ml/min)</Label><Input className="mt-2" inputMode="decimal" value={row.flow} disabled={locked || !online} onChange={e => update(row.key,"flow",e.target.value)}/></div>
                    <div><Label>Consumo turno (kg)</Label><Input className="mt-2" inputMode="decimal" value={row.usage} disabled={locked || !online} onChange={e => update(row.key,"usage",e.target.value)}/></div>
                    <Button variant="outline" size="icon" aria-label={`Quitar químico ${index+1}`} disabled={locked || rows.length===1} onClick={()=>setRows(before=>before.filter(r=>r.key!==row.key))}><Trash2 className="h-4 w-4"/></Button>
                </div>)}
                <Button variant="outline" disabled={locked || !online || rows.length>=20} onClick={()=>setRows(before=>[...before,emptyRow()])}><Plus className="mr-2 h-4 w-4"/>Añadir fila</Button>
            </div>
            <div className="mt-5 rounded-lg border p-4"><h2 className="font-semibold">Catálogo reutilizable (solo online)</h2>
                <div className="mt-2 flex flex-wrap gap-2"><Input className="min-w-[200px] flex-1" placeholder="Nombre de nuevo químico" value={newName} disabled={locked || !online} onChange={e=>setNewName(e.target.value)}/>
                    <Button variant="outline" disabled={locked || !online || !loaded} onClick={addChemical}>Agregar nuevo químico</Button></div>
            </div>
            <div className="mt-5"><Label>Observaciones</Label><Textarea className="mt-2" value={notes} disabled={locked || !online} onChange={e=>setNotes(e.target.value)}/></div>
            {notice && <p role="alert" className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm">{notice}</p>}
            <div className="mt-5 flex justify-end"><Button className="bg-[#146b4f]" disabled={!online || busy || (!loaded && !pending)} onClick={send}><Send className="mr-2 h-4 w-4"/>{pending ? "Reintentar mismo envío" : "Guardar consumo de químicos"}</Button></div>
        </section>
    </main>;
}
