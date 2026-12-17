"use client";

import { ArrowLeft, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { labelFor, type CandidateCapture, type FieldSpec } from "@/lib/vinto/candidate-form";
import { POSITIONS, POSITION_LABELS, computeHumidity, formatHumidity, type QualityCapture } from "@/lib/vinto/quality-captures";
import { grammageLabel, qualityStatusLabel, type QualityBobbinInboxItem } from "@/lib/vinto/quality-bobbins";
import { PHYSICAL_GROUPS, PHYSICAL_LABELS, PHYSICAL_SERIES, PHYSICAL_UNITS, SERIES_LABELS, averageLabel, physicalAverages, seriesKeys, type PhysicalCapture } from "@/lib/vinto/quality-physical";
import {
    HISTORY_FAILURE_MESSAGES, HISTORY_MESSAGES, PLANT_TIME_ZONE, captureStatusLabel, formatPlantInstant, historyForBobbin,
    type QualityHistoryEntry, type QualityHistoryLoad, type QualityHistoryMeta,
} from "@/lib/vinto/quality-history";
import { P121_CALCULATED_FIELDS, P121_COLUMNS, P121_FIELDS, P121_LEGACY_FIELDS, P121_POSITION_NUMBERS, P1_21_CODE, p121Key } from "@/lib/vinto/p1-21";
import { P124_CALCULATED_FIELDS, P124_FIELDS, P124_LEGACY_FIELDS, P1_24_CODE } from "@/lib/vinto/p1-24";
import { P125_CALCULATED_FIELDS, P125_FIELDS, P125_LEGACY_FIELDS, P1_25_CODE } from "@/lib/vinto/p1-25";
import { P128_FIELDS, P128_OFFICIAL_STATUS_NOTE, P1_28_CODE } from "@/lib/vinto/p1-28";
import type { Resource } from "@/lib/vinto/use-central";

// Historial de controles de Calidad de UNA Bobina (GET /api/quality/bobbins/{id}/captures, PostgreSQL). SOLO lectura: no envía, no edita,
// no libera ni rechaza y no escribe en el navegador. El encabezado sale del item del inbox (Bobina seleccionada); los controles, en el orden
// del backend. La humedad de P1-19 (computeHumidity de Q2) y los promedios de P1-20 (physicalAverages de Q3.2-B) se calculan SOLO para
// mostrarlos. P1-21/P1-24/P1-25/P1-28 (INT-02B) reutilizan los FieldSpec de sus propias definiciones candidatas (candidate-form.ts): los
// valores manuales se muestran tal como se guardaron, sin calcular ni inventar nada; P1-28 es DOCUMENTAL y nunca cambia quality_release.
// Nunca se muestran datos demo ni locales.

type Props = {
    item: QualityBobbinInboxItem; // Bobina seleccionada en el inbox
    resource: Resource<QualityHistoryLoad>;
    refresh: () => void;
    back: () => void;
};

function Fact({ label, value }: { label: string; value: string }) {
    return <div className="min-w-0"><dt className="text-xs font-semibold text-emerald-800">{label}</dt><dd className="mt-1 break-words font-bold">{value}</dd></div>;
}

function Meta({ label, value }: { label: string; value: string }) {
    return <div className="min-w-0"><dt className="text-xs font-semibold text-slate-600">{label}</dt><dd className="mt-0.5 break-words text-sm font-semibold">{value}</dd></div>;
}

function HumidityDetail({ capture }: { capture: QualityCapture }) {
    const values = capture.values;
    const humidity = computeHumidity(values); // misma fórmula y redondeo por posición que Q2; no se guarda
    const notes = values.observaciones;
    return <div className="mt-4">
        <div className="max-w-full overflow-x-auto"><table className="w-full min-w-[480px] text-left text-sm">
            <caption className="sr-only">Pesos registrados y humedad calculada del control {capture.id}</caption>
            <thead><tr className="border-b text-xs uppercase text-slate-600"><th scope="col" className="px-2 py-2">Posición</th><th scope="col" className="px-2 py-2">Peso húmedo</th><th scope="col" className="px-2 py-2">Peso seco</th><th scope="col" className="px-2 py-2">Humedad (%)</th></tr></thead>
            <tbody>{POSITIONS.map(p => <tr key={p} className="border-b">
                <th scope="row" className="px-2 py-2 font-semibold">{POSITION_LABELS[p]}</th>
                <td className="px-2 py-2 tabular-nums">{values[`peso_humedo_${p}`]} kg</td><td className="px-2 py-2 tabular-nums">{values[`peso_seco_${p}`]} kg</td>
                <td className="px-2 py-2 font-bold tabular-nums">{formatHumidity(humidity[p])} %</td></tr>)}
                <tr><th scope="row" className="px-2 py-2 font-black" colSpan={3}>Promedio humedad</th><td className="px-2 py-2 font-black tabular-nums">{formatHumidity(humidity.promedio)} %</td></tr></tbody>
        </table></div>
        <p className="mt-2 text-xs text-slate-600">Humedad (%) = ((Peso húmedo − Peso seco) / Peso húmedo) × 100. Calculada solo para mostrarla; no se guarda ni decide la liberación.</p>
        {notes !== undefined && notes !== "" && <div className="mt-3"><p className="text-xs font-semibold text-slate-600">Observaciones</p><p className="mt-1 whitespace-pre-wrap break-words text-sm">{notes}</p></div>}
    </div>;
}

const withUnit = (value: string, unit: string | undefined): string => (unit ? `${value} ${unit}` : value);

// P1-20: las once mediciones tal como llegan (texto exacto), agrupadas como en la captura, y los promedios con physicalAverages/averageLabel
// de Q3.2-B (misma aritmética decimal y representación; solo visuales). Unidades visuales provisionales de PHYSICAL_UNITS.
function PhysicalDetail({ capture }: { capture: PhysicalCapture }) {
    const values = capture.values;
    const averages = physicalAverages(values);
    const notes = values.observaciones;
    return <div className="mt-4 space-y-4">
        {PHYSICAL_GROUPS.map(group => <section key={group.title} aria-label={group.title}><h4 className="text-xs font-black uppercase text-slate-600">{group.title}</h4>
            <dl className="mt-1 grid gap-3 sm:grid-cols-3">{group.keys.map(key => <Meta key={key} label={PHYSICAL_LABELS[key]} value={withUnit(values[key], PHYSICAL_UNITS[key])}/>)}</dl></section>)}
        <section aria-label="Promedios"><h4 className="text-xs font-black uppercase text-slate-600">Promedios (solo visualización)</h4>
            <dl className="mt-1 grid gap-3 sm:grid-cols-3">{PHYSICAL_SERIES.map(series => {
                const view = averages[series];
                return <Meta key={series} label={`Promedio ${SERIES_LABELS[series].toLowerCase()}`} value={withUnit(averageLabel(view), view.kind === "incomplete" ? undefined : PHYSICAL_UNITS[seriesKeys(series)[0]])}/>;
            })}</dl>
            <p className="mt-2 text-xs text-slate-600">Media aritmética de Comando, Medio y Extremo; «≈» indica un valor aproximado con dos decimales más que las mediciones. Promedios, unidades y su presentación son provisionales y solo informativos: no se guardan ni constituyen una decisión de liberación.</p></section>
        {notes !== undefined && notes !== "" && <div><p className="text-xs font-semibold text-slate-600">Observaciones</p><p className="mt-1 whitespace-pre-wrap break-words text-sm">{notes}</p></div>}
    </div>;
}

function EntryCard({ entry, index, total }: { entry: QualityHistoryEntry; index: number; total: number }) {
    const meta: QualityHistoryMeta = entry.meta;
    const headingId = `quality-control-${meta.id}`;
    return <li aria-labelledby={headingId} className="rounded-xl border bg-white p-4 md:p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
            <h3 id={headingId} className="min-w-0 break-words font-black"><span className="sr-only">Control {index + 1} de {total}: </span>{meta.form.code} · {meta.form.name}</h3>
            <div className="flex flex-wrap gap-1.5"><span className="rounded-full border px-2 py-0.5 text-xs font-semibold">Versión {meta.form.version_number}</span><span className="rounded-full border border-slate-300 bg-slate-50 px-2 py-0.5 text-xs font-semibold">{captureStatusLabel(meta.status)}</span></div>
        </div>
        <dl className="mt-3 grid gap-3 sm:grid-cols-2">
            <Meta label="Ensayo (hora de planta)" value={formatPlantInstant(meta.captured_at)}/>
            <Meta label="Envío (hora de planta)" value={meta.submitted_at === null ? HISTORY_MESSAGES.noSubmitted : formatPlantInstant(meta.submitted_at)}/>
        </dl>
        {entry.kind === "humidity" && <HumidityDetail capture={entry.capture}/>}
        {entry.kind === "physical" && <PhysicalDetail capture={entry.capture}/>}
        {entry.kind === "candidate" && <CandidateDetail capture={entry.capture}/>}
        {entry.kind === "chemical" && <div className="mt-4 space-y-3">
            <div className="max-w-full overflow-x-auto"><table className="w-full min-w-[550px] text-left text-sm">
                <caption className="sr-only">Materiales e insumos asociados a esta bobina</caption>
                <thead><tr className="border-b text-xs uppercase text-slate-600"><th className="px-2 py-2">Código</th><th className="px-2 py-2">Insumo</th><th className="px-2 py-2">Caudal (ml/min)</th><th className="px-2 py-2">UM</th><th className="px-2 py-2">Consumo turno UM</th></tr></thead>
                <tbody>{entry.capture.values._groups.quimicos.map(row =>
                    <tr key={row.quimico_id} className="border-b"><td className="px-2 py-2">{row.codigo_de_insumo}</td><td className="px-2 py-2">{row.insumo_quimico}</td>
                        <td className="px-2 py-2 tabular-nums">{row.caudal_ml_min ?? "—"}</td>
                        <td className="px-2 py-2">{row.unidad_medida ?? "KG"}</td>
                        <td className="px-2 py-2 tabular-nums">{row.consumo_turno_um ?? row.consumo_turno_kg}</td></tr>)}</tbody>
            </table></div>
            <p className="text-xs text-slate-600">Datos históricos del turno declarados para esta bobina; no se suman entre bobinas ni se convierten de ml/min a kg.</p>
            {entry.capture.values.observaciones && <p className="whitespace-pre-wrap break-words text-sm">Observaciones: {entry.capture.values.observaciones}</p>}
        </div>}
        {entry.kind === "unsupported" && <p className="mt-3 rounded-lg border bg-slate-50 p-3 text-sm text-slate-700">{HISTORY_MESSAGES.unsupported}</p>}
        {entry.kind === "invalid" && <p role="alert" className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">{HISTORY_MESSAGES.invalidEntry}</p>}
        <p className="mt-3 break-all text-xs text-slate-500">ID de captura: {meta.id}</p>
    </li>;
}

// Campos manuales declarados de cada candidato por bobina (candidate-form.ts), en el MISMO orden y con la MISMA etiqueta/unidad que su
// captura; el código de bobina ya se muestra en el encabezado y no se repite aquí. P1-28 es DOCUMENTAL: su nota de estado oficial se
// agrega aparte y nunca sustituye al estado oficial de Calidad mostrado en el encabezado.
const CANDIDATE_FIELDS: Readonly<Record<string, readonly FieldSpec[]>> = { [P1_21_CODE]: P121_FIELDS, [P1_24_CODE]: P124_FIELDS, [P1_25_CODE]: P125_FIELDS, [P1_28_CODE]: P128_FIELDS };
// Campos retirados por versiones nuevas (MF-06): se muestran solo si la captura antigua los trae, marcados como «versión anterior». El número de bobina ya figura en el encabezado y no se repite.
const CANDIDATE_LEGACY_FIELDS: Readonly<Record<string, readonly FieldSpec[]>> = { [P1_21_CODE]: P121_LEGACY_FIELDS, [P1_24_CODE]: P124_LEGACY_FIELDS, [P1_25_CODE]: P125_LEGACY_FIELDS };
// Calculados por el backend (MF-07): se muestran solo si la captura los trae (las anteriores no se recalculan ni se inventan).
const CANDIDATE_CALCULATED_FIELDS: Readonly<Record<string, readonly FieldSpec[]>> = { [P1_21_CODE]: P121_CALCULATED_FIELDS, [P1_24_CODE]: P124_CALCULATED_FIELDS, [P1_25_CODE]: P125_CALCULATED_FIELDS };

// P1-21 versión 2: tabla de las posiciones con valores (las filas vacías no se listan) y, debajo, los promedios guardados con cuántas posiciones usaron.
function ProfileTable({ values }: { values: Readonly<Record<string, string>> }) {
    const rows = P121_POSITION_NUMBERS.filter(n => P121_COLUMNS.some(c => values[p121Key(c.prefix, n)] !== undefined));
    if (rows.length === 0) return null;
    return <div className="max-w-full overflow-x-auto"><table className="w-full min-w-[420px] text-left text-sm" data-section="profile-history">
        <caption className="sr-only">Posiciones registradas</caption>
        <thead><tr className="border-b text-xs uppercase text-slate-600"><th scope="col" className="px-2 py-2">Posición</th>{P121_COLUMNS.map(c => <th key={c.prefix} scope="col" className="px-2 py-2">{c.label}{c.suffix && !c.label.includes(c.suffix) ? ` (${c.suffix})` : ""}</th>)}</tr></thead>
        <tbody>{rows.map(n => <tr key={n} className="border-b"><th scope="row" className="px-2 py-1 font-semibold tabular-nums">{n}</th>{P121_COLUMNS.map(c => <td key={c.prefix} className="px-2 py-1 tabular-nums">{values[p121Key(c.prefix, n)] ?? "—"}</td>)}</tr>)}</tbody>
    </table></div>;
}
const CANDIDATE_OFFICIAL_NOTE: Readonly<Record<string, string>> = { [P1_28_CODE]: P128_OFFICIAL_STATUS_NOTE };

function CandidateDetail({ capture }: { capture: CandidateCapture }) {
    const version = capture.form.version_number;
    const isProfile = capture.form.code === P1_21_CODE;
    // Un campo posterior a la versión de la captura no existía entonces (no se lista); en P1-21 las posiciones van en la tabla. Las etiquetas son las de la versión de la captura (`renamedAt`).
    const fields = (CANDIDATE_FIELDS[capture.form.code] ?? []).filter(f => !isProfile && f.key !== "observaciones" && !(f.sinceVersion !== undefined && version < f.sinceVersion && capture.values[f.key] === undefined));
    const calculated = (CANDIDATE_CALCULATED_FIELDS[capture.form.code] ?? []).filter(f => capture.values[f.key] !== undefined && !(isProfile && f.key === "posiciones_utilizadas"));
    const used = capture.values.posiciones_utilizadas;
    const legacy = (CANDIDATE_LEGACY_FIELDS[capture.form.code] ?? []).filter(f => f.key !== "numero_de_bobina" && capture.values[f.key] !== undefined);
    const officialNote = CANDIDATE_OFFICIAL_NOTE[capture.form.code];
    const notes = capture.values.observaciones;
    return <div className="mt-4 space-y-4">
        <dl className="grid gap-3 sm:grid-cols-2 md:grid-cols-3">{fields.map(f => {
            const raw = capture.values[f.key];
            return <Meta key={f.key} label={labelFor(f, version)} value={raw === undefined ? "—" : withUnit(raw, f.suffix)}/>;
        })}{legacy.map(f => <Meta key={f.key} label={`${f.label} (versión anterior)`} value={withUnit(capture.values[f.key], f.suffix)}/>)}</dl>
        {isProfile && <ProfileTable values={capture.values}/>}
        {calculated.length > 0 && <section aria-label="Promedios calculados"><h4 className="text-xs font-black uppercase text-slate-600">Promedios calculados por el sistema</h4>
            <dl className="mt-1 grid gap-3 sm:grid-cols-2 md:grid-cols-3">{calculated.map(f => <Meta key={f.key} label={f.label} value={withUnit(capture.values[f.key], f.suffix)}/>)}
                {isProfile && used !== undefined && <Meta label="Posiciones utilizadas en los promedios" value={`${used} de ${P121_POSITION_NUMBERS.length}`}/>}</dl></section>}
        {officialNote !== undefined && <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">{officialNote}</p>}
        {notes !== undefined && notes !== "" && <div><p className="text-xs font-semibold text-slate-600">Observaciones</p><p className="mt-1 whitespace-pre-wrap break-words text-sm">{notes}</p></div>}
    </div>;
}

function Body({ view, refresh }: { view: Resource<QualityHistoryLoad>; refresh: () => void }) {
    if (view.status === "idle" || view.status === "loading") return <p role="status" className="p-6 text-sm font-semibold text-slate-700">Cargando historial de controles…</p>;
    // "error" del recurso: 401 (el padre ya vuelve al Login) o un fallo inesperado del cliente; el resto llega clasificado en data.
    const failure = view.status === "error" ? (view.kind === "session" ? "session" : "unavailable") : view.data.ok ? null : view.data.failure;
    if (failure !== null) return <div role="alert" className="m-6 rounded-xl border border-amber-300 bg-amber-50 p-5"><p className="font-black text-amber-950">No se pudo cargar el historial de controles</p><p className="mt-1 text-sm text-amber-950">{HISTORY_FAILURE_MESSAGES[failure]}</p>
        <Button className="mt-4 bg-[#146b4f]" disabled={view.refreshing} onClick={refresh}>{view.refreshing ? "Reintentando…" : "Reintentar"}</Button></div>;
    if (view.status !== "ready" || !view.data.ok) return null;
    const entries = view.data.history.entries;
    if (entries.length === 0) return <p className="p-6 text-sm text-slate-700">{HISTORY_MESSAGES.empty}</p>;
    return <ol className="space-y-4 p-4 md:p-6">{entries.map((e, i) => <EntryCard key={e.meta.id} entry={e} index={i} total={entries.length}/>)}</ol>;
}

export function QualityBobbinHistory({ item, resource, refresh, back }: Props) {
    const { bobbin, production, quality } = item;
    const view = historyForBobbin(resource, bobbin.id); // un resultado tardío de otra Bobina nunca se presenta
    const count = view.status === "ready" && view.data.ok ? view.data.history.entries.length : null;
    const refreshing = (view.status === "ready" || view.status === "error") && view.refreshing;
    return <main className="min-h-screen bg-[#f3f6f4] text-slate-950">
        <header className="border-b bg-white p-4"><Button variant="ghost" onClick={back}><ArrowLeft className="mr-2 h-4 w-4"/>Volver al inbox</Button></header>
        <section className="mx-auto max-w-6xl p-4 md:p-8"><div className="overflow-hidden rounded-2xl border bg-white shadow-sm">
            <div className="bg-[#123f32] p-6 text-white"><p className="text-emerald-200">Calidad · Solo lectura</p><h1 className="mt-2 text-2xl font-black">Historial de controles · {bobbin.mother_quality ? "Bobina madre" : "Bobina"} {bobbin.code}</h1></div>
            <dl className="grid gap-3 border-b bg-emerald-50 p-5 sm:grid-cols-2 md:grid-cols-4">
                <Fact label={bobbin.mother_quality ? "Bobina madre" : "Bobina"} value={bobbin.code}/><Fact label="Máquina" value={bobbin.machine.code}/><Fact label="OT" value={production.work_order.number}/><Fact label="Línea / PV" value={`${production.line.line_code} / ${production.line.pv_reference}`}/>
                <Fact label="Artículo" value={`${production.line.article.code} · ${production.line.article.description}`}/><Fact label="Fecha operativa" value={production.operating_date}/><Fact label="Turno" value={production.shift.name}/><Fact label={bobbin.mother_quality ? "Liberación / rechazo de madre" : "Estado de Calidad (inbox)"} value={bobbin.mother_quality ? "No aplica: decisiones individuales por cría" : qualityStatusLabel(quality.status)}/>
                <Fact label="Gramaje nominal de Producción" value={grammageLabel(bobbin.grammage_g_m2)}/>
            </dl>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b p-5">
                <div><h2 className="font-black">Controles registrados{count !== null && `: ${count}`}</h2><p className="mt-1 text-sm text-slate-700">Del más reciente al más antiguo. Horas de ensayo y envío en hora de planta ({PLANT_TIME_ZONE}).</p></div>
                <Button variant="outline" size="sm" disabled={view.status !== "ready" || refreshing} onClick={refresh}><RefreshCw className="mr-2 h-4 w-4"/>{refreshing ? "Actualizando…" : "Actualizar"}</Button>
            </div>
            <div aria-live="polite" aria-busy={view.status === "loading" || refreshing}><Body view={view} refresh={refresh}/></div>
        </div></section></main>;
}
