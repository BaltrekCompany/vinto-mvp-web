"use client";

import { useState, useRef, useEffect } from "react";
import { ArrowLeft, Download, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ProductionReportExcelButton } from "@/components/vinto/production-report-excel-button";
import { getBobinasProduction, downloadBobinasProduction } from "@/lib/vinto/bobinas-production-report-api";
import type { BobinasMachine, BobinasProductionReport } from "@/lib/vinto/bobinas-production-report";
import type { ApiFailure } from "@/lib/vinto/central-http";

type Result = { status: "idle" } | { status: "loading" } | { status: "error"; error: ApiFailure } | { status: "ready"; data: BobinasProductionReport };

function errorMessage(error: ApiFailure): string {
    if (error.kind === "session") return "Tu sesión venció. Inicia sesión nuevamente.";
    if (error.kind === "forbidden") return "No tienes autorización para consultar reportes de Bobinas.";
    return "No se pudo consultar el reporte. Revisa la conexión e inténtalo nuevamente.";
}

function dateLabel(iso: string): string {
    const [year, month, day] = iso.split("-");
    return [day, month, year].join("/");
}

export function BobinasProductionReportEntry({ onSessionLost }: { onSessionLost: () => void }) {
    const [opened, setOpened] = useState(false);
    const [date, setDate] = useState("");
    const [machine, setMachine] = useState<BobinasMachine>("MP1");
    const [result, setResult] = useState<Result>({ status: "idle" });
    const [downloading, setDownloading] = useState(false);
    const [downloadError, setDownloadError] = useState(false);
    const [selection, setSelection] = useState<{ date: string; machine: BobinasMachine } | null>(null);
    const pending = useRef<AbortController | null>(null);
    useEffect(() => () => pending.current?.abort(), []);

    function open() {
        setResult({ status: "idle" });
        setSelection(null);
        setOpened(true);
    }
    function close() {
        pending.current?.abort();
        setResult({ status: "idle" });
        setSelection(null);
        setOpened(false);
    }
    function changeDate(value: string) {
        pending.current?.abort();
        setDate(value);
        setSelection(null);
        setResult({ status: "idle" });
    }
    function changeMachine(value: BobinasMachine) {
        pending.current?.abort();
        setMachine(value);
        setSelection(null);
        setResult({ status: "idle" });
    }
    async function search() {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
        pending.current?.abort();
        const controller = new AbortController();
        pending.current = controller;
        setResult({ status: "loading" });
        setSelection(null);
        setDownloadError(false);
        try {
            const response = await getBobinasProduction(date, machine, controller.signal);
            if (controller.signal.aborted) return;
            if (response.ok) {
                setResult({ status: "ready", data: response.data });
                setSelection({ date, machine });
            } else {
                setResult({ status: "error", error: response });
                if (response.kind === "session") onSessionLost();
            }
        } catch {
            if (!controller.signal.aborted) setResult({ status: "error", error: { ok: false, kind: "unavailable", status: 0 } });
        }
    }

    async function download() {
        if (!selection || result.status !== "ready" || downloading) return;
        setDownloading(true);
        setDownloadError(false);
        try {
            const response = await downloadBobinasProduction(selection.date, selection.machine);
            if (!response.ok) {
                if (response.kind === "session") onSessionLost();
                setDownloadError(true);
                return;
            }
            const url = URL.createObjectURL(response.data);
            try {
                const anchor = document.createElement("a");
                anchor.href = url;
                anchor.download = "reporte-bobinas-" + selection.date + "-" + selection.machine + ".pdf";
                document.body.appendChild(anchor);
                anchor.click();
                anchor.remove();
            } finally {
                // Defer revocation to avoid interrupting the browser's download.
                window.setTimeout(() => URL.revokeObjectURL(url), 3000);
            }
        } catch {
            setDownloadError(true);
        } finally {
            setDownloading(false);
        }
    }

    if (!opened) return <div className="rounded-lg border p-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
            <div><p className="font-semibold">Producción de Bobinas</p>
                <p className="mt-1 text-xs font-normal text-slate-600">Producción, fibra y químicos · fecha operativa · MP1 / MP3</p></div>
            <Button size="sm" onClick={open}>Abrir reporte</Button>
        </div>
    </div>;

    const hasData = result.status === "ready" && (result.data.shifts.some(shift => shift.production.length || shift.fiber.length || shift.recipe_materials.length) || result.data.chemicals_daily.length > 0);
    return <div className="space-y-4 rounded-xl border bg-slate-50 p-4" data-testid="bobinas-production-report">
        <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-lg font-black">Producción de Bobinas</h3>
            <Button variant="ghost" size="sm" onClick={close}><ArrowLeft className="h-4 w-4"/>Volver</Button>
        </div>
        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_180px_auto] md:items-end">
            <label className="block text-sm font-semibold">Fecha de producción
                <input aria-label="Fecha de producción" type="date" value={date} onChange={event => changeDate(event.target.value)}
                    className="mt-1 block h-10 w-full rounded-md border bg-white px-3 text-slate-950"/>
            </label>
            <label className="block text-sm font-semibold">Máquina
                <select aria-label="Máquina" value={machine} onChange={event => changeMachine(event.target.value as BobinasMachine)}
                    className="mt-1 block h-10 w-full rounded-md border bg-white px-3 text-slate-950">
                    <option value="MP1">MP1</option><option value="MP3">MP3</option>
                </select>
            </label>
            <Button disabled={!date || result.status === "loading"} onClick={() => void search()}>
                <Search className="h-4 w-4"/>Buscar
            </Button>
        </div>
        {result.status === "loading" && <p role="status" className="rounded-lg border bg-white p-3">Consultando registros centrales…</p>}
        {result.status === "error" && <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-red-800">{errorMessage(result.error)}</p>}
        {result.status === "ready" && !hasData && <p role="status" className="rounded-lg border bg-white p-3">No se encontraron registros para la fecha y máquina seleccionadas.</p>}
        {hasData && result.status === "ready" && selection && <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="font-semibold">Fecha: {dateLabel(selection.date)} · {selection.machine} · {result.data.shifts.length} turno(s) con registros</p>
                <div className="flex flex-wrap items-start gap-2"><Button onClick={() => void download()} disabled={downloading}><Download className="h-4 w-4"/>{downloading ? "Generando…" : "Descargar PDF"}</Button><ProductionReportExcelButton kind="bobinas" report={result.data} disabled={downloading}/></div>
            </div>
            {result.data.shifts.map(shift => <section key={shift.shift_code} className="rounded-lg border bg-white p-3">
                <h4 className="font-bold">Turno {shift.shift_name}</h4>
                {shift.production.length > 0 && <p className="mt-1 text-sm">Producción: {shift.production.map(p => p.article_code + " · " + p.product + " (" + p.bobbins + " bobinas)").join("; ")}</p>}
                {shift.fiber.length > 0 && <p className="mt-1 text-sm">Fibra: {shift.fiber.map(f => f.material + " (" + f.weight_kg + " kg)").join("; ")}</p>}
                {shift.recipe_materials.length > 0 && <div className="mt-2 space-y-1 text-sm">
                    <p className="font-semibold">Consumo registrado P1-32 · Cantidad total UM</p>
                    {shift.recipe_materials.map((r, i) => <p key={r.product_code + ":" + r.code + ":" + r.unit + ":" + i}>{r.product_code} · {r.code} · {r.material}: {r.quantity} {r.unit}</p>)}
                </div>}
            </section>)}
            {result.data.chemicals_daily.length > 0 && <section className="rounded-lg border bg-white p-3">
                <h4 className="font-bold">Químicos · consumo diario por máquina</h4>
                <p className="text-sm">Sin atribución individual a turno o producto.</p>
                {result.data.chemicals_daily.map((item, index) => <p key={item.code + "-" + index} className="text-sm">{item.code} · {item.material}: {item.weight_kg} kg</p>)}
            </section>}
            {result.data.notes.map(note => <p key={note} className="text-xs text-slate-600">{note}</p>)}
        </div>}
        {downloadError && <p role="alert" className="text-sm text-red-700">No se pudo descargar el PDF. Inténtalo nuevamente.</p>}
    </div>;
}
