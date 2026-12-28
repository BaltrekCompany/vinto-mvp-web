"use client";

import { useState } from "react";
import { ConversionOfflinePreparation } from "@/components/vinto/foff-conversion-preparation";
import { RebobinadoOfflinePreparation } from "@/components/vinto/foff-rebobinado-preparation";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { BobbinasProgramming } from "@/components/vinto/bobinas-programming";
import { ConversionProductionReportPanel } from "@/components/vinto/conversion-production-report";
import { RewindingProductionReportPanel } from "@/components/vinto/rewinding-production-report";
import { RewindingExportHistory } from "@/components/vinto/rewinding-export-history";
import { RewindingExportWorkspace } from "@/components/vinto/rewinding-export-workspace";
import { RewindingWorkOrderClassificationPanel } from "@/components/vinto/rewinding-work-order-classification";
import { LineSelector } from "@/components/vinto/line-selector";
import { P110History, P111History, P129History } from "@/components/vinto/central-form-history";
import { CandidateHistory } from "@/components/vinto/candidate-history";
import { CentralStatus } from "@/components/vinto/central-status";
import { ContextBanner, type ExecState } from "@/components/vinto/context-banner";
import { Panel } from "@/components/vinto/panels";
import { CONVERSION_DISABLED_MESSAGE, CONVERSION_DISABLED_TITLE, DISABLED_MESSAGE, DISABLED_TITLE, articlesOf, offeredForms, screenFor, sectorView, type FormScreen, type SectorAvailability } from "@/lib/vinto/availability";
import { listCapturesOf } from "@/lib/vinto/captures-api";
import { ASSIGNMENT_LABELS, CONTEXT_MESSAGES, WORK_ORDER_LABELS, contextFromActive, failureMessage, type CaptureContext } from "@/lib/vinto/orders";
import { contextFromSelection, selectionKey, validSelection, type Selection } from "@/lib/vinto/active-lines";
import { operationBlockedMessage, selectedContextAllowed } from "@/lib/vinto/machine-execution";
import { getLineExecutionCapability } from "@/lib/vinto/line-execution-api";
import { capabilitiesOf } from "@/lib/vinto/work-order-capabilities";
import { CONVERSION_CANDIDATES, CONVERSION_CANDIDATE_SCREENS } from "@/lib/vinto/conversion-candidates";
import { REBOBINADO_CANDIDATES, REBOBINADO_CANDIDATE_SCREENS } from "@/lib/vinto/rebobinado-candidates";
import { candidateHistoryKey } from "@/lib/vinto/resource-view";
import { P1_10_CODE, parseP110List } from "@/lib/vinto/p1-10";
import { P1_11_CODE, parseP111List } from "@/lib/vinto/p1-11";
import { P1_29_CODE, parseP129List } from "@/lib/vinto/p1-29";
import { onlyEligible } from "@/lib/vinto/eligibility";
import { useMachineExecution, useOperationSelection, useAssignments, useAvailability, useResource, useWorkOrders, useWorkOrderCapabilities } from "@/lib/vinto/use-central";

// Shell CENTRAL por sector (M4-A Rebobinado, M6-A Conversión): Jefatura crea/publica OT, Supervisión activa asignaciones, Operación abre los formularios que el backend publica para la máquina y Seguimiento
// muestra los registros centrales, TODO contra las APIs centrales. La disponibilidad (sector operativo, concesión, máquinas y formularios vinculados) la verifica el backend (GET /api/production/machines);
// sin ella la navegación se muestra como no habilitada. Nunca usa OT, asignaciones ni registros de localStorage o de demostración como respaldo, y no escribe nada en el navegador. Los formularios
// siguen siendo CANDIDATOS. Lo único que cambia entre sectores es la configuración de SECTORS: ni el motor ni las reglas de acceso se duplican.

export type SectorModule = "programacion" | "ejecucion" | "seguimiento";
export type RebobinadoModule = SectorModule;
export type CentralSector = "REBOBINADO" | "CONVERSION";

// `attr` conserva el atributo de datos propio de cada frente (data-rebobinado ya lo usan las pruebas E2E de M4-A).
const SECTORS: Record<CentralSector, { label: string; attr: "data-rebobinado" | "data-conversion"; disabledTitle: string; disabledMessage: string }> = {
    REBOBINADO: { label: "Rebobinado", attr: "data-rebobinado", disabledTitle: DISABLED_TITLE, disabledMessage: DISABLED_MESSAGE },
    CONVERSION: { label: "Conversión", attr: "data-conversion", disabledTitle: CONVERSION_DISABLED_TITLE, disabledMessage: CONVERSION_DISABLED_MESSAGE },
};
const tag = (sector: CentralSector, value: string) => ({ [SECTORS[sector].attr]: value });

export type SectorCentralProps = {
    module: SectorModule;
    canManageOrders: boolean;
    canManageAssignments: boolean;
    canCapture: boolean;
    canReadOrders: boolean;
    canReadAssignments: boolean;
    canCreateRewindingExport?: boolean;
    canReadOwnRewindingExport?: boolean;
    canReadSectorRewindingExport?: boolean;
    canReadProductionReports?: boolean;
    canAnnulRewindingExport?: boolean;
    canClassifyRewindingWorkOrders?: boolean;
    onOpenForm: (screen: FormScreen, context: CaptureContext) => void;
    refreshKey: number; // cambia tras un envío para refrescar el historial
    scope: string; // sessionScope(user): las claves de disponibilidad, OT, asignaciones e historiales incluyen a la cuenta (otra cuenta en el mismo navegador nunca ve la vista anterior)
    onSessionLost: () => void;
};
type Props = SectorCentralProps & { code: CentralSector };
type Inner = Props & { sector: SectorAvailability };

export function SectorCentral(props: Props) {
    const { module, canManageOrders, onSessionLost, code, scope } = props;
    const config = SECTORS[code];
    const availability = useAvailability(canManageOrders && module === "programacion", true, onSessionLost, scope); // la programación pide además los artículos de cada máquina
    if (availability.view.status !== "ready") return <CentralStatus state={availability.view} onRetry={availability.refresh} title={`No se pudo consultar la disponibilidad de ${config.label}`}/>;
    // MF-13-02: Ejecución solo muestra lo que el backend marca elegible (perfil + sector + máquina + formulario + concesión); Programación y Seguimiento se rigen por permiso y alcance de sector.
    const view = sectorView(module === "ejecucion" ? onlyEligible(availability.view.data) : availability.view.data, code);
    if (view.kind === "disabled") return <div role="status" {...tag(code, "disabled")}><Panel title={config.disabledTitle} note={config.disabledMessage}><p className="text-sm text-slate-700">Habilitar {config.label} requiere datos maestros aprobados y un cambio de configuración revisado en el backend; no se puede activar desde esta pantalla.</p></Panel></div>;
    if (module === "programacion") return <Programming {...props} sector={view.sector}/>;
    if (module === "ejecucion") return <Execution {...props} sector={view.sector}/>;
    return <Tracking {...props} sector={view.sector}/>;
}

function Programming({ code, sector, canManageOrders, canManageAssignments, canReadOrders, scope, onSessionLost, canClassifyRewindingWorkOrders = false }: Inner) {
    const workOrders = useWorkOrders(canReadOrders, onSessionLost, scope);
    const machines = sector.machines.map(m => m.code);
    // Keep the same server-authoritative multi-machine gate used by Bobinas:
    // no UI override, and a failed/invalid/unauthorized capability stays OFF.
    // Multi-product orders on one machine remain available with the gate OFF.
    const multiMachineResource = useWorkOrderCapabilities(
        canManageOrders || canManageAssignments, onSessionLost, scope);
    const multiMachine = capabilitiesOf(multiMachineResource.view);
    const catalog = (machine: string) =>
        articlesOf(sector.machines.find(m => m.code === machine))
            .map(a => ({ code: a.code, name: a.description }));
    const creation = canManageOrders
        ? { machines: sector.machines.map(m => ({ code: m.code, name: m.name })), catalog }
        : undefined;
    // E1-08: exact same Supervisión execution controls for Rebobinado and
    // Conversión. The capability is authoritative and absent on older servers.
    const capability = useResource<boolean>(
        "line-execution-sector-capability:" + scope, canManageAssignments,
        signal => getLineExecutionCapability(signal), onSessionLost, true);
    const executionEnabled = canManageAssignments && capability.view.status === "ready" &&
        capability.view.data === true && !capability.view.refreshing;
    return <div {...tag(code, "programacion")}><BobbinasProgramming machines={machines} sectorLabel={SECTORS[code].label}
        creation={creation} catalog={catalog} capabilities={multiMachine.capabilities}
        capabilityStatus={multiMachine.status} onCapabilitiesStale={multiMachineResource.refresh}
        workOrders={workOrders.view} onChanged={workOrders.refresh} onSessionLost={onSessionLost} scope={scope} executionEnabled={executionEnabled}
        canManageOrders={canManageOrders} canManageAssignments={canManageAssignments}/>
        {code === "REBOBINADO" && canClassifyRewindingWorkOrders
            ? <RewindingWorkOrderClassificationPanel scope={scope} onSessionLost={onSessionLost}/>
            : null}
    </div>;
}

function Execution({ code, sector, canCapture, canReadAssignments, onOpenForm, scope, onSessionLost, canCreateRewindingExport = false, canReadOwnRewindingExport = false }: Inner) {
    const [machineCode, setMachineCode] = useState(sector.machines[0]?.code ?? "");
    const [lineChoice, setLineChoice] = useState<Selection | null>(null);
    const machine = sector.machines.find(m => m.code === machineCode) ?? sector.machines[0];
    // E1-08: same selection and independently verified execution as Bobinas.
    // Both calls use the effective MF13 grants for THIS sector and THIS machine.
    const active = useOperationSelection(machine.code, canReadAssignments, onSessionLost, scope);
    const execution = useMachineExecution(machine.code, canReadAssignments && canCapture, onSessionLost, scope);
    const refresh = () => { active.refresh(); execution.refresh(); };
    const view = active.view;
    const snapshot = execution.view.status === "ready" && !execution.view.refreshing ? execution.view.data : null;
    const verified = snapshot !== null;
    const key = selectionKey(scope, machine.code);
    const selectedId = view.status === "ready" && view.data.kind === "multiple"
        ? validSelection(lineChoice, key, view.data.lines) : null;
    let state: ExecState;
    if (!canReadAssignments) state = { kind: "error", message: "Acceso no permitido.", retry: refresh };
    else if (view.status === "ready" && !view.refreshing)
        state = { kind: "check", check: view.data.kind === "single"
            ? contextFromActive(view.data.active) : contextFromSelection(view.data.lines, selectedId) };
    else if (view.status === "error")
        state = { kind: "error", message: view.kind === "forbidden" ? "Acceso no permitido." : failureMessage(view.kind), retry: refresh };
    else state = { kind: "loading" };

    if (canCapture) {
        if (!verified) {
            state = execution.view.status === "error"
                ? { kind: "error", message: "No se pudo validar la ejecución con el servidor. Actualiza antes de capturar.", retry: refresh }
                : { kind: "loading" };
        } else if (state.kind === "check" && state.check.ok && view.status === "ready") {
            const assignmentId = state.check.context.assignmentId;
            if (!selectedContextAllowed(snapshot, view.data, assignmentId))
                state = { kind: "error", message: operationBlockedMessage(snapshot, assignmentId), retry: refresh };
        }
    }

    const select = (screen: FormScreen | null, formVersion?: number) => {
        if (!canCapture) return void toast.error("Tu perfil no tiene permiso para capturar en este frente");
        if (!screen) return void toast.error("Este formulario aún no tiene pantalla central");
        if (state.kind !== "check") return void toast.error("La ejecución necesita validación de Supervisión. Actualiza los estados.");
        if (!state.check.ok) return void toast.error(CONTEXT_MESSAGES[state.check.reason]);
        if (screen === "p111" || screen === "p113") onOpenForm(screen, { ...state.check.context, formVersion });
        else onOpenForm(screen, state.check.context);
    };
    const forms = offeredForms(code, machine);
    const multiple = view.status === "ready" && view.data.kind === "multiple";
    return <div {...tag(code, "ejecucion")}><Panel title="Punto de captura"
        note="La máquina y sus formularios los publica el backend; Supervisión habilita e inicia una sola línea para producir.">
        <div className="flex flex-wrap gap-2">{sector.machines.map(m =>
            <Button key={m.code} size="sm" variant={machine.code === m.code ? "default" : "outline"}
                className={machine.code === m.code ? "bg-[#146b4f]" : ""} onClick={() => setMachineCode(m.code)}>{m.code}</Button>)}</div>
    </Panel>
        {view.status === "ready" && view.data.kind === "multiple" && <LineSelector machine={machine.code} lines={view.data.lines}
            selectedId={selectedId} onChoose={id => setLineChoice({ key, assignmentId: id })}
            onRefresh={refresh} refreshing={!verified || view.refreshing}
            execution={snapshot} verified={verified}/>}
        {(!multiple || selectedId !== null) && <ContextBanner state={state} machine={machine.code}/>}
        {snapshot?.line_execution === true && <p role="status" className="mt-2 rounded-xl border border-sky-200 bg-sky-50 p-3 text-sm text-sky-900">
            Control de ejecución activo: solo se captura la línea iniciada por Supervisión.
        </p>}
        {!canCapture && <div className="mt-4 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
            Tu perfil puede consultar este frente, pero no capturar en él.
        </div>}
        {code === "CONVERSION" && canCapture && view.status === "ready" && state.kind === "check" && state.check.ok &&
         snapshot !== null && !snapshot.line_execution && view.data.kind === "multiple" && selectedContextAllowed(snapshot,view.data,state.check.context.assignmentId) &&
         <ConversionOfflinePreparation key={scope+":"+machine.code+":"+state.check.context.assignmentId}
           assignmentId={state.check.context.assignmentId} machineCode={machine.code}
           offers={forms.filter(x=>x.form.eligible===true&&x.screen!==null)
             .map(x=>({code:x.form.code,name:x.form.name,version:x.form.version_number}))}/>}
        {code === "REBOBINADO" && canCapture && view.status === "ready" && state.kind === "check" && state.check.ok &&
         snapshot !== null && !snapshot.line_execution && view.data.kind === "multiple" && selectedContextAllowed(snapshot,view.data,state.check.context.assignmentId) &&
         <RebobinadoOfflinePreparation key={scope+":"+machine.code+":"+state.check.context.assignmentId}
           assignmentId={state.check.context.assignmentId} machineCode={machine.code}
           offers={forms.filter(x=>x.form.eligible===true)
             .map(x=>({code:x.form.code,name:x.form.name,version:x.form.version_number}))}/>}
        <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-3">{forms.length === 0
            ? <p className="rounded-2xl border bg-white p-5 text-sm text-slate-700 md:col-span-2 xl:col-span-3">
                El backend no publica formularios centrales para esta máquina.</p>
            : forms.map(({ form, screen }) => <button key={form.code} data-form={form.code}
                disabled={screen === null || (canCapture && state.kind !== "check")}
                onClick={() => select(screen, form.version_number)}
                className="rounded-2xl border bg-white p-5 text-left shadow-sm hover:border-emerald-400 disabled:opacity-60">
                <Badge variant="outline" className="border-amber-300 text-amber-900">Ficha candidata</Badge>
                <h3 className="mt-4 font-black">{form.name.replace(/^Formulario sintético /, "")}</h3>
                <p className="mt-2 text-sm text-slate-700">{form.code} · v{form.version_number}</p>
                <p className="mt-4 border-t pt-3 text-xs font-semibold text-emerald-800">
                    {screen ? "Abrir captura central" : "Sin pantalla central"}</p>
            </button>)}</div>
        {code === "REBOBINADO" && (canCreateRewindingExport || canReadOwnRewindingExport)
            ? <RewindingExportWorkspace scope={scope} canCreate={canCreateRewindingExport} canReadOwn={canReadOwnRewindingExport} onSessionLost={onSessionLost}/>
            : null}
    </div>;
}

function Tracking({ code, sector, canReadOrders, canReadAssignments, canCapture, refreshKey, scope, onSessionLost,
    canReadSectorRewindingExport, canAnnulRewindingExport, canReadProductionReports }: Inner) {
    const label = SECTORS[code].label;
    const workOrders = useWorkOrders(canReadOrders, onSessionLost, scope);
    const assignments = useAssignments(canReadAssignments, onSessionLost, scope);
    const machines = new Set(sector.machines.map(m => m.code));
    const offered = new Set(sector.machines.flatMap(m => m.forms.map(f => f.code)).filter(formCode => screenFor(code, formCode) !== null)); // solo los historiales de formularios con pantalla en ESTE sector
    // Un historial por formulario que el backend publica en ESTE sector: los demás no se consultan (el recurso queda deshabilitado).
    const p110 = useResource(candidateHistoryKey("p110", scope, refreshKey), canCapture && offered.has(P1_10_CODE), signal => listCapturesOf(parseP110List, signal, 50, P1_10_CODE), onSessionLost);
    const p111 = useResource(candidateHistoryKey("p111", scope, refreshKey), canCapture && offered.has(P1_11_CODE), signal => listCapturesOf(parseP111List, signal, 50, P1_11_CODE), onSessionLost);
    const p129 = useResource(candidateHistoryKey("p129", scope, refreshKey), canCapture && offered.has(P1_29_CODE), signal => listCapturesOf(parseP129List, signal, 50, P1_29_CODE), onSessionLost);
    // DEV-R2: historiales de las fichas candidatas de Rebobinado (P1-30 / P1-07); clave con la sesión (sin `scope` no se consultan).
    // G.12-C4-FINAL25: historiales de las fichas candidatas de Conversión (P1-12 / P1-13 / P1-16), mismo patrón genérico.
    const candidateHistory = {
        p130: useResource(candidateHistoryKey("reb-p130", scope, refreshKey), canCapture && offered.has(REBOBINADO_CANDIDATES.p130.code), signal => REBOBINADO_CANDIDATES.p130.api.list(signal), onSessionLost),
        p107: useResource(candidateHistoryKey("reb-p107", scope, refreshKey), canCapture && offered.has(REBOBINADO_CANDIDATES.p107.code), signal => REBOBINADO_CANDIDATES.p107.api.list(signal), onSessionLost),
        p112: useResource(candidateHistoryKey("conv-p112", scope, refreshKey), canCapture && offered.has(CONVERSION_CANDIDATES.p112.code), signal => CONVERSION_CANDIDATES.p112.api.list(signal), onSessionLost),
        p113: useResource(candidateHistoryKey("conv-p113", scope, refreshKey), canCapture && offered.has(CONVERSION_CANDIDATES.p113.code), signal => CONVERSION_CANDIDATES.p113.api.list(signal), onSessionLost),
        p116: useResource(candidateHistoryKey("conv-p116", scope, refreshKey), canCapture && offered.has(CONVERSION_CANDIDATES.p116.code), signal => CONVERSION_CANDIDATES.p116.api.list(signal), onSessionLost),
    };
    const refresh = () => { candidateHistory.p130.refresh(); candidateHistory.p107.refresh(); candidateHistory.p112.refresh(); candidateHistory.p113.refresh(); candidateHistory.p116.refresh(); workOrders.refresh(); assignments.refresh(); p110.refresh(); p111.refresh(); p129.refresh(); };
    const exportHistory = code === "REBOBINADO" && canReadSectorRewindingExport
        ? <RewindingExportHistory scope={scope} canAnnul={canAnnulRewindingExport} onSessionLost={onSessionLost}/>
        : null;
    const productionReport = code === "REBOBINADO" && canReadProductionReports
        ? <RewindingProductionReportPanel key={scope} machines={sector.machines} onSessionLost={onSessionLost}/>
        : code === "CONVERSION" && canReadProductionReports
        ? <ConversionProductionReportPanel key={scope} machines={sector.machines} onSessionLost={onSessionLost}/> : null;
    if (workOrders.view.status !== "ready" || assignments.view.status !== "ready") return <div className="space-y-5" {...tag(code, "seguimiento")}>
        {exportHistory}
        {productionReport}
        <CentralStatus state={workOrders.view.status !== "ready" ? workOrders.view : assignments.view} onRetry={refresh}/>
    </div>;
    const orders = workOrders.view.data.filter(o => machines.has(o.machine.code)), asg = assignments.view.data.filter(a => machines.has(a.machine.code));
    return <div className="space-y-5" {...tag(code, "seguimiento")}>
        {exportHistory}
        {productionReport}
        <Panel title={`Órdenes de trabajo de ${label}`} note="Datos centrales (PostgreSQL); sin OT locales ni de demostración.">
            {orders.length === 0 ? <p className="text-sm text-slate-600">Sin OT de {label}.</p>
                : <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-left text-sm"><thead><tr className="border-b text-xs uppercase text-slate-600"><th className="px-2 py-2">OT</th><th className="px-2 py-2">Máquina</th><th className="px-2 py-2">Estado</th><th className="px-2 py-2">Líneas</th></tr></thead>
                    <tbody>{orders.map(o => <tr key={o.id} className="border-b last:border-0"><td className="px-2 py-2">{o.number}</td><td className="px-2 py-2">{o.machine.code}</td><td className="px-2 py-2">{WORK_ORDER_LABELS[o.status]}</td><td className="px-2 py-2">{o.baseline.lines.length}</td></tr>)}</tbody></table></div>}
        </Panel>
        <Panel title={`Asignaciones de ${label}`} note="Máquina, turno y fecha operativa los resuelve el backend.">
            {asg.length === 0 ? <p className="text-sm text-slate-600">Sin asignaciones.</p>
                : <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-left text-sm"><thead><tr className="border-b text-xs uppercase text-slate-600"><th className="px-2 py-2">OT / línea</th><th className="px-2 py-2">Máquina</th><th className="px-2 py-2">Turno</th><th className="px-2 py-2">Fecha operativa</th><th className="px-2 py-2">Estado</th></tr></thead>
                    <tbody>{asg.map(a => <tr key={a.id} className="border-b last:border-0"><td className="px-2 py-2">{a.work_order.number} · {a.line.line_code}</td><td className="px-2 py-2">{a.machine.code}</td><td className="px-2 py-2">{a.shift.name}</td><td className="px-2 py-2">{a.operating_date}</td><td className="px-2 py-2">{ASSIGNMENT_LABELS[a.status]}</td></tr>)}</tbody></table></div>}
        </Panel>
        {canCapture && offered.has(P1_10_CODE) && <P110History resource={p110.view} refresh={p110.refresh}/>}
        {canCapture && offered.has(P1_11_CODE) && <P111History resource={p111.view} refresh={p111.refresh}/>}
        {canCapture && offered.has(P1_29_CODE) && <P129History resource={p129.view} refresh={p129.refresh}/>}
        {canCapture && REBOBINADO_CANDIDATE_SCREENS.filter(screen => offered.has(REBOBINADO_CANDIDATES[screen].code)).map(screen => <CandidateHistory key={screen} candidate={REBOBINADO_CANDIDATES[screen]} resource={candidateHistory[screen].view} refresh={candidateHistory[screen].refresh}/>)}
        {canCapture && CONVERSION_CANDIDATE_SCREENS.filter(screen => offered.has(CONVERSION_CANDIDATES[screen].code)).map(screen => <CandidateHistory key={screen} candidate={CONVERSION_CANDIDATES[screen]} resource={candidateHistory[screen].view} refresh={candidateHistory[screen].refresh}/>)}
    </div>;
}
