"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Plus, Send } from "lucide-react";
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
const CODE = /^[A-Z0-9][A-Z0-9._-]{0,47}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
type Chemical = { id: string; code: string; name: string };
type Row = { flow: string; usage: string };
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
const submitChemicalCapture = (bobbinId: string, payload: Payload) => requestJson(
    `/api/quality/bobbins/${encodeURIComponent(bobbinId)}/captures`,
    { method: "POST", body: payload, signal: AbortSignal.timeout(20000) }, parseSubmission);

export function QualityChemicalCapture({ item, online, back, onSubmitted, onSessionLost, pending, setPending }: Props) {
    const [catalog, setCatalog] = useState<Chemical[]>([]);
    const [loaded, setLoaded] = useState(false);
    const [values, setValues] = useState<Record<string, Row>>({});
    const [notes, setNotes] = useState("");
    const [newCode, setNewCode] = useState("");
    const [newName, setNewName] = useState("");
    const [notice, setNotice] = useState("");
    const [busy, setBusy] = useState(false);
    const sending = useRef(false);
    const sessionLostRef = useRef(onSessionLost);
    useEffect(() => { sessionLostRef.current = onSessionLost; }, [onSessionLost]);
    const machineCode = item.bobbin.machine.code;
    const bobbinId = item.bobbin.id;
    const locked = busy || pending !== null;
    const activeCount = catalog.filter(x => values[x.id] && (values[x.id].flow.trim() !== "" || values[x.id].usage.trim() !== "")).length;

    useEffect(() => {
        let cancelled = false;
        if (!online) return;
        void requestJson(`/api/quality/chemicals?machine_code=${encodeURIComponent(machineCode)}`,
            { signal: AbortSignal.timeout(10000) }, parseCatalog)
            .then(result => {
                if (cancelled) return;
                if (result.ok) {
                    setCatalog(result.data);
                    setLoaded(true);
                    setNotice(result.data.length === 0 ? "No hay químicos en el catálogo todavía. Registra código y nombre para empezar." : "");
                } else if (result.status === 401) sessionLostRef.current();
                else if (result.status === 403) setNotice("Tu usuario no tiene la concesión de Calidad P1-32 para esta máquina. Solicita autorización a Administración.");
                else setNotice("No fue posible cargar el catálogo de químicos. Verifica la conexión o consulta el error del servidor.");
            }).catch(() => { if (!cancelled) setNotice("Error de conexión al consultar los químicos. Intenta abrir de nuevo el formulario."); });
        return () => { cancelled = true; };
    }, [machineCode, online]);

    const update = (id: string, field: keyof Row, value: string) =>
        setValues(before => ({ ...before, [id]: { flow: before[id]?.flow ?? "", usage: before[id]?.usage ?? "", [field]: value } }));

    async function addChemical() {
        if (!online) return setNotice("Para agregar un nuevo químico, conéctate y utiliza el modo online.");
        const code = newCode.trim().toUpperCase();
        const name = newName.trim().replace(/\s+/g, " ");
        if (!CODE.test(code) || name.length < 2 || name.length > 180) return setNotice("Ingresa código (máximo 48 caracteres, letras, números, punto, guion o guion bajo) y nombre válido.");
        if (!loaded || locked) return;
        const live = beginSessionOperation();
        setBusy(true); setNotice("");
        try {
            const result = await requestJson("/api/quality/chemicals",
                { method: "POST", body: { machine_code: machineCode, code, name }, signal: AbortSignal.timeout(15000) }, parseCreated);
            if (!live()) return;
            if (!result.ok) {
                if (result.status === 401) onSessionLost();
                else if (result.status === 403) setNotice("No tienes permiso para registrar químicos en P1-32 de esta máquina.");
                else if (result.status === 409) setNotice("Este código ya está registrado con otro nombre o está inactivo. Verifica el código en el maestro.");
                else setNotice("No se confirmó el alta. No vuelvas a crear el código hasta verificar el catálogo.");
                return;
            }
            setCatalog(before => [...before.filter(x => x.id !== result.data.id), result.data].sort((a, b) => a.code.localeCompare(b.code, "es")));
            setNewName(""); setNewCode("");
            setNotice(`Químico ${result.data.code} registrado y disponible para posteriores capturas.`);
        } catch { if (live()) setNotice("El alta no pudo confirmarse. Verifica el catálogo antes de reintentar."); }
        finally { setBusy(false); }
    }

    function payload(): Payload | null {
        if (!loaded) return null;
        const selected = catalog.filter(x => values[x.id] && (values[x.id].flow.trim() !== "" || values[x.id].usage.trim() !== ""));
        if (selected.length < 1 || selected.length > 20) return null;
        const detail: Payload["values"]["_groups"]["quimicos"] = [];
        for (const chemical of selected) {
            const row = values[chemical.id];
            const flow = row.flow.trim().replace(",", "."), usage = row.usage.trim().replace(",", ".");
            if (!DECIMAL.test(flow) || !DECIMAL.test(usage)) return null;
            detail.push({ quimico_id: chemical.id, codigo_de_insumo: chemical.code, insumo_quimico: chemical.name, caudal_ml_min: flow, consumo_turno_kg: usage });
        }
        if (notes.length > 10000) return null;
        return { capture_id: crypto.randomUUID(), form_code: FORM_CODE, device_key: getDeviceKey(), values: { ...(notes.trim() ? { observaciones: notes.trim() } : {}), _groups: { quimicos: detail } } };
    }

    async function send() {
        const live = beginSessionOperation();
        if (sending.current || !online) return setNotice("Este formulario requiere conexión y autorización vigente. La captura offline P1-32 aún no está habilitada.");
        const current = pending ?? (() => { const p = payload(); return p ? { bobbinId, payload: p } : null; })();
        if (!current) return setNotice("Completa caudal y consumo en una o más filas (máximo 20 químicos por registro). Usa valores no negativos con hasta tres decimales.");
        if (current.bobbinId !== bobbinId) return setNotice("El envío pendiente pertenece a otra bobina y no puede redirigirse.");
        if (!pending) setPending(current);
        sending.current = true; setBusy(true); setNotice("");
        try {
            const result = await submitChemicalCapture(current.bobbinId, current.payload);
            if (!live()) return;
            if (result.ok && result.data.id === current.payload.capture_id && result.data.bobbinId === current.bobbinId) {
                setPending(null); onSubmitted(); return;
            }
            if (!result.ok && result.status === 401) { setPending(null); onSessionLost(); return; }
            if (!result.ok && [403,404,409,422].includes(result.status)) {
                setPending(null);
                setNotice("El servidor rechazó esta captura. Revisa el historial y las concesiones antes de volver a enviarla.");
                return;
            }
            setNotice("No se pudo confirmar el resultado. El envío conserva su identificador; reintenta sin cambiar datos.");
        } catch {
            if (live()) setNotice("Resultado incierto. Reintenta el mismo envío para evitar duplicados.");
        } finally { sending.current = false; setBusy(false); }
    }

    return <main className="min-h-screen bg-[#f1f4f3] px-3 py-5 text-slate-950">
        <section className="mx-auto max-w-5xl overflow-hidden rounded-xl border border-slate-300 bg-white shadow-sm">
            <div className="bg-[#123f32] px-5 py-5 text-white">
                <Button variant="ghost" className="mb-2 text-white hover:text-white hover:bg-white/15" onClick={back}><ArrowLeft className="mr-2 h-4 w-4"/>Volver</Button>
                <p className="text-xs font-medium text-emerald-100">2. Químicos · preparación de pasta</p>
                <h1 className="mt-2 text-2xl font-extrabold">Consumo de químicos</h1>
            </div>
            <div className="grid gap-3 border-b border-emerald-900/20 bg-[#e7f7ef] px-5 py-4 text-sm sm:grid-cols-3 lg:grid-cols-6">
                {[
                    ["OT", item.production.work_order.number],
                    ["Línea / PV", `${item.production.line.line_code} / ${item.production.line.pv_reference}`],
                    ["Producto", item.production.line.article.description],
                    ["Gramaje", item.bobbin.grammage_g_m2 === null ? "Sin gramaje" : `${item.bobbin.grammage_g_m2} g/m²`],
                    ["Máquina", machineCode],
                    ["Turno / fecha", `${item.production.shift.name} · ${item.production.operating_date}`],
                ].map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-[11px] font-semibold text-emerald-900/80">{label}</dt><dd className="break-words text-xs font-semibold">{value}</dd></div>)}
            </div>
            <div className="px-5 pb-5 pt-4">
                <p className="text-xs text-slate-500">Bobina {item.bobbin.code}. Los valores se conservan para esta bobina y su OT histórica; no se convierten de ml/min a kg ni se suman entre bobinas.</p>
                {pending && <p role="status" className="mt-3 rounded-lg border border-amber-300 p-3 text-sm">Envío pendiente de confirmación. No se pueden editar los valores hasta verificar el resultado.</p>}
                {!online && <p role="alert" className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm">Para agregar un nuevo químico, conéctate y utiliza el modo online. P1-32 todavía no está preparado para capturar sin Internet.</p>}
                <h2 className="mb-3 mt-5 font-semibold text-[#123f32]">Químicos e insumos fijos</h2>
                <div className="max-h-[420px] overflow-auto rounded-lg border border-slate-300">
                    <table className="w-full min-w-[650px] border-collapse text-left text-sm">
                        <thead className="sticky top-0 z-10 bg-[#123f32] text-white"><tr>
                            <th className="p-3">Código</th><th className="p-3">Químico / insumo</th>
                            <th className="p-3">Caudal (ml/min)</th><th className="p-3">Consumo turno (kg)</th>
                        </tr></thead>
                        <tbody>
                            {catalog.map(c => <tr key={c.id} className="border-b border-slate-200 last:border-0">
                                <td className="p-3 font-semibold">{c.code}</td>
                                <td className="p-3">{c.name}</td>
                                <td className="p-2"><Input aria-label={`Caudal de ${c.name}`} inputMode="decimal" className="bg-white" value={values[c.id]?.flow ?? ""} disabled={!online || locked || !loaded} onChange={e => update(c.id, "flow", e.target.value)}/></td>
                                <td className="p-2"><Input aria-label={`Consumo de ${c.name}`} inputMode="decimal" className="bg-white" value={values[c.id]?.usage ?? ""} disabled={!online || locked || !loaded} onChange={e => update(c.id, "usage", e.target.value)}/></td>
                            </tr>)}
                        </tbody>
                    </table>
                    {loaded && catalog.length === 0 && <p className="p-5 text-sm text-slate-600">El catálogo aún no tiene químicos. Registra el primer código y nombre abajo para que aparezca en esta tabla.</p>}
                    {!loaded && <p className="p-5 text-sm text-slate-600">Los químicos no están disponibles hasta que el servidor confirme el catálogo autorizado.</p>}
                </div>
                <p className="mt-2 text-xs text-slate-600">Completa ambos valores únicamente para los químicos utilizados. Filas sin datos no se enviarán. Seleccionados: {activeCount}/20.</p>
                <div className="mt-5 rounded-lg border border-slate-300 p-4">
                    <h2 className="font-semibold text-[#123f32]">Agregar nuevo químico (solo online)</h2>
                    <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_2fr_auto]">
                        <div><Label htmlFor="p132-chemical-code">Código</Label><Input id="p132-chemical-code" className="mt-1" placeholder="Ej. 9423" value={newCode} maxLength={48} disabled={!online || locked || !loaded} onChange={e => setNewCode(e.target.value)}/></div>
                        <div><Label htmlFor="p132-chemical-name">Químico / insumo</Label><Input id="p132-chemical-name" className="mt-1" placeholder="Nombre del químico" value={newName} maxLength={180} disabled={!online || locked || !loaded} onChange={e => setNewName(e.target.value)}/></div>
                        <Button className="self-end bg-[#126647] hover:bg-[#0e5038]" disabled={!online || locked || !loaded} onClick={addChemical}><Plus className="mr-2 h-4 w-4"/>Añadir químico</Button>
                    </div>
                </div>
                <div className="mt-5"><Label htmlFor="p132-notes">Observaciones</Label><Textarea id="p132-notes" className="mt-2" value={notes} disabled={locked || !online} onChange={e => setNotes(e.target.value)}/></div>
                {notice && <p role="alert" className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm">{notice}</p>}
                <div className="mt-5 flex justify-end border-t border-slate-200 pt-4"><Button className="bg-[#126647] hover:bg-[#0e5038]" disabled={!online || busy || (!loaded && !pending)} onClick={send}><Send className="mr-2 h-4 w-4"/>{pending ? "Reintentar mismo envío" : "Enviar registro trazable"}</Button></div>
            </div>
        </section>
    </main>;
}
