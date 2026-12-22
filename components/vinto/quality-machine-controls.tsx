"use client";

import { requestJson } from "@/lib/vinto/central-http";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CandidateHistory } from "@/components/vinto/candidate-history";
import { CentralStatus } from "@/components/vinto/central-status";
import { Panel } from "@/components/vinto/panels";
import { getQualityMachineForms } from "@/lib/vinto/candidate-form-api";
import type { CandidateCapture } from "@/lib/vinto/candidate-form";
import { qualityMachines, qualityScreensFor, type QualityCandidateScreen } from "@/lib/vinto/quality-offers";
import { QUALITY_CANDIDATES } from "@/lib/vinto/quality-candidates";
import { candidateHistoryKey } from "@/lib/vinto/resource-view";
import { onlyEligible } from "@/lib/vinto/eligibility";
import { useResource } from "@/lib/vinto/use-central";

// Controles de Calidad POR MÁQUINA (DEV-Q1 y DEV-Q2, candidatos P1-18, P1-22, P1-26 y P1-27): sin bobina, asignación ni OT. La disponibilidad (qué formularios publica el backend para cada máquina) viene de
// GET /api/quality/machine-forms; con la política real el backend no publica ninguno y este panel no ofrece nada. Los recursos llevan el identificador de sesión en la clave (nunca se ve la vista de otra
// cuenta). Nunca se usa localStorage ni listas estáticas; un control registrado no libera, aprueba ni rechaza ninguna bobina.
type Props = {
    scope: string; // sessionScope(user)
    canCapture: boolean; // quality.capture
    mode: "execution" | "tracking"; // Ejecución: tarjetas + historial; Seguimiento: solo historial
    refreshKey: number; // cambia tras un envío para recargar el historial
    onOpenChemicals?: (machine: string) => void;
    onOpen: (screen: QualityCandidateScreen, machine: { code: string; name: string }) => void;
    onSessionLost: () => void;
};

export function QualityMachineControls({ scope, canCapture, mode, refreshKey, onOpenChemicals, onOpen, onSessionLost }: Props) {
    const forms = useResource(`quality-machine-forms:${scope}`, canCapture, signal => getQualityMachineForms(signal), onSessionLost, true);
    const [chosen, setChosen] = useState<string | null>(null);
    const eligible = forms.view.status === "ready" ? onlyEligible(forms.view.data) : null; // MF-13-02: solo lo que el backend marca elegible; lo demás no se muestra
    const machines = eligible ? qualityMachines(eligible) : [];
    const machine = machines.find(m => m.code === chosen) ?? machines[0];
    const offered = eligible && machine ? qualityScreensFor(eligible, machine.code) : [];
    const code = machine?.code ?? "";
    const chemicalOffered = machine?.forms.some(f => f.code === "VINTO-P1-32") === true;
    const history = {
        p118: useResource<CandidateCapture[]>(candidateHistoryKey(`p118-${code}`, scope, refreshKey), canCapture && offered.includes("p118"), signal => QUALITY_CANDIDATES.p118.machineApi.list(code, signal), onSessionLost),
        p127: useResource<CandidateCapture[]>(candidateHistoryKey(`p127-${code}`, scope, refreshKey), canCapture && offered.includes("p127"), signal => QUALITY_CANDIDATES.p127.machineApi.list(code, signal), onSessionLost),
        p122: useResource<CandidateCapture[]>(candidateHistoryKey(`p122-${code}`, scope, refreshKey), canCapture && offered.includes("p122"), signal => QUALITY_CANDIDATES.p122.machineApi.list(code, signal), onSessionLost),
        p126: useResource<CandidateCapture[]>(candidateHistoryKey(`p126-${code}`, scope, refreshKey), canCapture && offered.includes("p126"), signal => QUALITY_CANDIDATES.p126.machineApi.list(code, signal), onSessionLost),
    };
    const chemicalHistory=useResource(candidateHistoryKey(`p132-${code}`,scope,refreshKey),canCapture&&chemicalOffered,signal=>requestJson(`/api/quality/chemicals/machines/${encodeURIComponent(code)}/captures`,{signal},parseHistory),onSessionLost);
    if (!canCapture) return null;
    if (forms.view.status === "error") return <div className="mt-5" data-section="quality-machine-controls"><CentralStatus state={forms.view} onRetry={forms.refresh} title="No se pudo consultar los controles por máquina"/></div>;
    if (!machine || (offered.length === 0 && !chemicalOffered)) return null; // el backend no publica controles por máquina para esta sesión: no se muestra nada
    return <div className="mt-5 space-y-5" data-section="quality-machine-controls">
        <Panel title="Controles de Calidad por máquina (candidatos)" note="El backend publica estos controles para la máquina. Son controles sin bobina; P1-32 utiliza la OT vigente para identificar producto y turno. No liberan ni rechazan bobinas.">
            <div className="flex flex-wrap gap-2">{machines.map(m => <Button key={m.code} size="sm" variant={machine.code === m.code ? "default" : "outline"} className={machine.code === m.code ? "bg-[#146b4f]" : ""} onClick={() => setChosen(m.code)}>{m.code}</Button>)}</div>
            {mode === "execution" && <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-3">{offered.map(screen => { const c = QUALITY_CANDIDATES[screen];
                return <button key={screen} data-form={c.code} onClick={() => onOpen(screen, { code: machine.code, name: machine.name })} className="rounded-2xl border bg-white p-5 text-left shadow-sm hover:border-emerald-400">
                    <Badge variant="outline" className="border-amber-300 text-amber-900">Control candidato</Badge><h3 className="mt-4 font-black">{c.title}</h3><p className="mt-2 text-sm text-slate-700">{c.code} · {machine.code}</p>
                    <p className="mt-4 border-t pt-3 text-xs font-semibold text-emerald-800">Abrir captura central</p></button>; })}{chemicalOffered && <button data-form="VINTO-P1-32" onClick={() => onOpenChemicals?.(code)} className="rounded-2xl border bg-white p-5 text-left shadow-sm hover:border-emerald-400"><Badge variant="outline" className="border-amber-300 text-amber-900">Control por máquina</Badge><h3 className="mt-4 font-black">Consumo de químicos</h3><p className="mt-2 text-sm">VINTO-P1-32 · {code}</p><p className="mt-4 border-t pt-3 text-xs font-semibold text-emerald-800">Abrir captura central</p></button>}</div>}
        </Panel>
        {chemicalOffered&&<Panel title="Historial · Consumo de químicos" note="Registros por máquina, incluidos los históricos asociados a una bobina.">
            {chemicalHistory.view.status==="ready"?<div className="space-y-3">{chemicalHistory.view.data.length===0?<p className="text-sm">Sin registros.</p>:chemicalHistory.view.data.map(r=><details key={r.id} className="rounded-lg border p-3"><summary className="cursor-pointer font-semibold">{r.operating_date} · {r.shift} · Producto {r.product_code}{r.historical_bobbin?" · Histórico bobina":""}</summary><ul className="mt-2 text-sm">{r.rows.map((item,i)=><li key={i}>{item}</li>)}</ul></details>)}</div>:<CentralStatus state={chemicalHistory.view} onRetry={chemicalHistory.refresh} title="Historial de químicos"/>}
        </Panel>}
        {offered.map(screen => <CandidateHistory key={screen} candidate={QUALITY_CANDIDATES[screen]} resource={history[screen].view} refresh={history[screen].refresh}/>)}
    </div>;
}

function parseHistory(raw:unknown){
 if(!Array.isArray(raw))return null;
 const out:{id:string;operating_date:string;shift:string;product_code:string;historical_bobbin:boolean;rows:string[]}[]=[];
 for(const item of raw){
  if(!item||typeof item!=="object"||typeof item.id!=="string"||typeof item.operating_date!=="string"||
   typeof item.shift!=="string"||typeof item.product_code!=="string"||typeof item.historical_bobbin!=="boolean"||!Array.isArray(item.values?._groups?.quimicos))return null;
  const rows:string[]=item.values._groups.quimicos.map((r:Record<string,unknown>)=>String(r.codigo_de_insumo)+" · "+String(r.insumo_quimico)+" — "+String(r.consumo_turno_um??r.consumo_turno_kg)+" "+String(r.unidad_medida??"KG"));
  out.push({...item,rows});
 }
 return out;
}
