"use client";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ProductionReportExcelButton } from "@/components/vinto/production-report-excel-button";
import { Download, Search } from "lucide-react";
import { getRewindingProduction, downloadRewindingProduction } from "@/lib/vinto/rewinding-production-report-api";
import { isRewindingMachine, type RewindingMachine, type RewindingProductionReport } from "@/lib/vinto/rewinding-production-report";

type Result = { status: "idle" | "loading" } | { status: "error"; message: string } | { status: "ready"; data: RewindingProductionReport };
export function RewindingProductionReportPanel({ machines, onSessionLost }: { machines: { code: string; name: string }[]; onSessionLost: () => void }) {
    const allowed = machines.filter(m => isRewindingMachine(m.code));
    const [date, setDate] = useState("");
    const [machine, setMachine] = useState<RewindingMachine | "">("");
    const [result, setResult] = useState<Result>({status:"idle"});
    const [downloading, setDownloading] = useState(false);
    const [downloadError, setDownloadError] = useState(false);
    const pending = useRef<AbortController | null>(null);
    useEffect(() => () => pending.current?.abort(), []);
    const valid = isRewindingMachine(machine) && allowed.some(m => m.code === machine) && /^\d{4}-\d{2}-\d{2}$/.test(date);
    function reset() {
        pending.current?.abort();
        setResult({status:"idle"}); setDownloading(false); setDownloadError(false);
    }
    async function search() {
        if (!valid || !isRewindingMachine(machine)) return;
        reset();
        const controller = new AbortController(); pending.current = controller;
        setResult({status:"loading"});
        try {
            const response = await getRewindingProduction(date, machine, controller.signal);
            if (controller.signal.aborted) return;
            if (response.ok && response.data.machine === machine && response.data.operating_date === date) setResult({status:"ready", data:response.data});
            else {
                if (!response.ok && response.kind === "session") onSessionLost();
                setResult({status:"error", message: !response.ok && response.kind === "forbidden" ? "No tienes autorización para consultar este reporte." : "No se pudo consultar el reporte. Inténtalo nuevamente."});
            }
        } catch { if (!controller.signal.aborted) setResult({status:"error",message:"No se pudo consultar el reporte."}); }
    }
    async function download() {
        if (!valid || !isRewindingMachine(machine) || result.status !== "ready" || downloading || result.data.machine !== machine || result.data.operating_date !== date) return;
        pending.current?.abort();
        const controller = new AbortController(); pending.current = controller;
        setDownloading(true); setDownloadError(false);
        try {
            const response = await downloadRewindingProduction(date, machine, controller.signal);
            if (controller.signal.aborted) return;
            if (!response.ok) { if (response.kind === "session") onSessionLost(); setDownloadError(true); return; }
            const url = URL.createObjectURL(response.data);
            const anchor = document.createElement("a"); anchor.href = url; anchor.download = `reporte-rebobinado-${date}-${machine}.pdf`;
            try { document.body.appendChild(anchor); anchor.click(); }
            finally { anchor.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 3000); }
        } catch { if (!controller.signal.aborted) setDownloadError(true); }
        finally { if (!controller.signal.aborted) setDownloading(false); }
    }
    return <section className="space-y-4 rounded-2xl border bg-white p-6" data-testid="rewinding-production-report">
        <h2 className="text-xl font-black">Reporte de Rebobinado</h2>
        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_180px_auto] md:items-end">
            <label className="block text-sm font-semibold">Fecha de producción<input type="date" value={date} onChange={e => { reset(); setDate(e.target.value); }} className="mt-1 block h-10 w-full rounded-md border bg-white px-3"/></label>
            <label className="block text-sm font-semibold">Máquina<select value={machine} onChange={e => { reset(); setMachine(isRewindingMachine(e.target.value) ? e.target.value : ""); }} className="mt-1 block h-10 w-full rounded-md border bg-white px-3"><option value="">Seleccionar máquina</option>{allowed.map(m => <option key={m.code} value={m.code}>{m.name}</option>)}</select></label>
            <Button disabled={!valid || result.status === "loading" || downloading} onClick={() => void search()}><Search className="h-4 w-4"/>Buscar</Button>
        </div>
        {allowed.length === 0 && <p role="status">No hay máquinas habilitadas con registro de producción de bobinas rebobinadas.</p>}
        {result.status === "loading" && <p role="status">Consultando registros centrales…</p>}
        {result.status === "error" && <p role="alert" className="text-red-700">{result.message}</p>}
        {result.status === "ready" && valid && result.data.machine === machine && result.data.operating_date === date && (result.data.shifts.length === 0 ? <p role="status">No se encontraron registros confirmados para esta fecha y máquina.</p> : <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3"><p className="font-semibold">{date} · {machine} · {result.data.shifts.length} turno(s)</p><div className="flex flex-wrap items-start gap-2"><Button disabled={downloading} onClick={() => void download()}><Download className="h-4 w-4"/>{downloading ? "Generando…" : "Descargar PDF"}</Button><ProductionReportExcelButton kind="rewinding" report={result.data} disabled={downloading}/></div></div>
            {result.data.shifts.map(s => <section key={s.shift_code} className="rounded-lg border p-3 space-y-2"><h3 className="font-bold">Turno {s.shift_name}</h3>{s.products.map(p => <div key={p.article_code} className="space-y-1 border-t pt-2 text-sm"><p className="font-semibold">{p.article_code} · {p.product}</p><p>{p.production.bobbins} bobinas crías · {p.production.weight_kg} kg · {p.production.metraje_total === null ? "Metraje no disponible" : p.production.metraje_total + " m"}</p>{p.pending_materials.map(r => <p key={r.material}>{r.material}: {r.quantity === null ? "No disponible" : r.quantity + " " + r.unit} · Pendiente de vinculación</p>)}<p>Total listo para Expertus: —</p>{p.notes.map(n => <p className="text-xs text-slate-600" key={n}>{n}</p>)}</div>)}</section>)}
            {result.data.notes.map(n => <p key={n} className="text-xs text-slate-600">{n}</p>)}
        </div>)}
        {downloadError && <p role="alert" className="text-red-700">No se pudo descargar el PDF. Inténtalo nuevamente.</p>}
    </section>;
}
