"use client";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ProductionReportExcelButton } from "@/components/vinto/production-report-excel-button";
import { Download, Search } from "lucide-react";
import { getConversionProduction, downloadConversionProduction } from "@/lib/vinto/conversion-production-report-api";
import { isConversionMachine, type ConversionMachine, type ConversionProductionReport } from "@/lib/vinto/conversion-production-report";

const pendingLabels = {
    missing_link: "Pendiente de vinculación", unit_mismatch: "UM distinta del maestro",
    missing_quantity: "Cantidad no disponible", negative_consumption: "Consumo negativo",
    legacy_contract: "Pendiente de vinculación (histórico)",
    missing_product: "Pendiente de vinculación (sin producto)",
} as const;
type Result = { status: "idle" | "loading" } | { status: "error"; message: string } | { status: "ready"; data: ConversionProductionReport };
export function ConversionProductionReportPanel({ machines, onSessionLost }: { machines: { code: string; name: string }[]; onSessionLost: () => void }) {
    const allowed = machines.filter(m => isConversionMachine(m.code));
    const [date, setDate] = useState("");
    const [machine, setMachine] = useState<ConversionMachine | "">("");
    const [result, setResult] = useState<Result>({status:"idle"});
    const [downloading, setDownloading] = useState(false);
    const [downloadError, setDownloadError] = useState(false);
    const pending = useRef<AbortController | null>(null);
    useEffect(() => () => pending.current?.abort(), []);
    const valid = isConversionMachine(machine) && allowed.some(m => m.code === machine) && /^\d{4}-\d{2}-\d{2}$/.test(date);
    function reset() {
        pending.current?.abort();
        setResult({status:"idle"}); setDownloading(false); setDownloadError(false);
    }
    async function search() {
        if (!valid || !isConversionMachine(machine)) return;
        reset();
        const controller = new AbortController(); pending.current = controller;
        setResult({status:"loading"});
        try {
            const response = await getConversionProduction(date, machine, controller.signal);
            if (controller.signal.aborted) return;
            if (response.ok && response.data.machine === machine && response.data.operating_date === date) setResult({status:"ready", data:response.data});
            else {
                if (!response.ok && response.kind === "session") onSessionLost();
                setResult({status:"error", message: !response.ok && response.kind === "forbidden" ? "No tienes autorización para consultar este reporte." : "No se pudo consultar el reporte. Inténtalo nuevamente."});
            }
        } catch { if (!controller.signal.aborted) setResult({status:"error",message:"No se pudo consultar el reporte."}); }
    }
    async function download() {
        if (!valid || !isConversionMachine(machine) || result.status !== "ready" || downloading || result.data.machine !== machine || result.data.operating_date !== date) return;
        pending.current?.abort();
        const controller = new AbortController(); pending.current = controller;
        setDownloading(true); setDownloadError(false);
        try {
            const response = await downloadConversionProduction(date, machine, controller.signal);
            if (controller.signal.aborted) return;
            if (!response.ok) { if (response.kind === "session") onSessionLost(); setDownloadError(true); return; }
            const url = URL.createObjectURL(response.data);
            const anchor = document.createElement("a"); anchor.href = url; anchor.download = `reporte-conversion-${date}-${machine}.pdf`;
            try { document.body.appendChild(anchor); anchor.click(); }
            finally { anchor.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 3000); }
        } catch { if (!controller.signal.aborted) setDownloadError(true); }
        finally { if (!controller.signal.aborted) setDownloading(false); }
    }
    return <section className="space-y-4 rounded-2xl border bg-white p-6" data-testid="conversion-production-report">
        <h2 className="text-xl font-black">Reporte de Conversión</h2>
        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_180px_auto] md:items-end">
            <label className="block text-sm font-semibold">Fecha de producción<input type="date" value={date} onChange={e => { reset(); setDate(e.target.value); }} className="mt-1 block h-10 w-full rounded-md border bg-white px-3"/></label>
            <label className="block text-sm font-semibold">Máquina<select value={machine} onChange={e => { reset(); setMachine(isConversionMachine(e.target.value) ? e.target.value : ""); }} className="mt-1 block h-10 w-full rounded-md border bg-white px-3"><option value="">Seleccionar máquina</option>{allowed.map(m => <option key={m.code} value={m.code}>{m.name}</option>)}</select></label>
            <Button disabled={!valid || result.status === "loading" || downloading} onClick={() => void search()}><Search className="h-4 w-4"/>Buscar</Button>
        </div>
        {allowed.length === 0 && <p role="status">No hay máquinas habilitadas para el reporte de Conversión.</p>}
        {result.status === "loading" && <p role="status">Consultando registros centrales…</p>}
        {result.status === "error" && <p role="alert" className="text-red-700">{result.message}</p>}
        {result.status === "ready" && valid && result.data.machine === machine && result.data.operating_date === date && (result.data.shifts.length === 0 ? <p role="status">No se encontraron registros confirmados para esta fecha y máquina.</p> : <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3"><p className="font-semibold">{date} · {machine} · {result.data.shifts.length} turno(s)</p><div className="flex flex-wrap items-start gap-2"><Button disabled={downloading} onClick={() => void download()}><Download className="h-4 w-4"/>{downloading ? "Generando…" : "Descargar PDF"}</Button><ProductionReportExcelButton kind="conversion" report={result.data} disabled={downloading}/></div></div>
            {result.data.shifts.map(s => <section key={s.shift_code} className="rounded-lg border p-3 space-y-2">
                <h3 className="font-bold">Turno {s.shift_name}</h3>
                {s.products.map(p => <div key={p.article_code ?? "pending-product"} className="space-y-2 border-t pt-3 text-sm">
                    <p className="font-semibold">{p.article_code ? p.article_code + " · " : ""}{p.product}</p>
                    <p className="font-semibold">Producción{p.production.incomplete ? " (parcial)" : ""}</p>
                    <p>{p.production.pallets === null ? "Pallets no disponibles" : p.production.pallets + " pallets"} · {p.production.jabas === null ? "Jabas no disponibles" : p.production.jabas + " jabas"} · {p.production.weight_kg === null ? "Peso no disponible" : p.production.weight_kg + " kg"}</p>
                    <p className="font-semibold">Materia prima e insumos</p>
                    <div className="overflow-x-auto"><table className="min-w-[430px] w-full text-left">
                        <thead><tr className="border-b"><th className="p-1">Código</th><th className="p-1">Producto</th><th className="p-1 text-right">Cantidad total UM</th></tr></thead>
                        <tbody>
                            {p.materials.map(r => <tr key={JSON.stringify([r.code,r.unit])} className="border-b"><td className="p-1">{r.code}</td><td className="p-1">{r.material}</td><td className="p-1 text-right">{r.quantity} {r.unit}</td></tr>)}
                            {p.pending_materials.map(r => <tr key={JSON.stringify([r.code,r.material,r.unit,r.reason])} className="border-b text-amber-900"><td className="p-1">{r.code ?? "Pendiente de vinculación"}</td><td className="p-1">{r.material} · {pendingLabels[r.reason]}</td><td className="p-1 text-right">{r.quantity === null ? "No disponible" : r.quantity + " " + (r.unit ?? "")}</td></tr>)}
                            {p.expertus_material_totals.map(t => <tr key={t.unit} className="font-semibold"><td colSpan={2} className="p-1">Total listo para Expertus · {t.unit}</td><td className="p-1 text-right">{t.quantity} {t.unit}</td></tr>)}
                            {p.expertus_material_totals.length === 0 && <tr><td colSpan={3} className="p-1">Total listo para Expertus: —</td></tr>}
                        </tbody>
                    </table></div>
                    {p.notes.map(n => <p className="text-xs text-slate-600" key={n}>{n}</p>)}
                </div>)}
            </section>)}
            {result.data.notes.map(n => <p key={n} className="text-xs text-slate-600">{n}</p>)}
        </div>)}
        {downloadError && <p role="alert" className="text-red-700">No se pudo descargar el PDF. Inténtalo nuevamente.</p>}
    </section>;
}
