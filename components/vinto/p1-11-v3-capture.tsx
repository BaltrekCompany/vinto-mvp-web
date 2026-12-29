"use client";

import { useRef, useState } from "react";
import { toast } from "sonner";
import { CaptureNotice, CaptureShell, ContextStrip, SubmitBar, contextItems } from "@/components/vinto/capture-kit";
import { SUBMIT_MESSAGES, submitAttemptOf, submitMessage, type SubmitDepsOf } from "@/lib/vinto/capture-core";
import { P111RecipeRows } from "@/components/vinto/p111-recipe-rows";
import { materialSelection } from "@/lib/vinto/conversion-material-units";
import { useConversionMaterials } from "@/lib/vinto/use-conversion-materials";
import { setCell, type RowError } from "@/lib/vinto/capture-groups";
import { getDeviceKey } from "@/lib/vinto/device";
import { getP111, submitP111 } from "@/lib/vinto/p1-11-api";
import type { P111Capture, P111Submission } from "@/lib/vinto/p1-11";
import { createP111V3Attempt, emptyP111V3Draft, type P111V3Attempt, type P111V3Draft, type P111V3Payload } from "@/lib/vinto/p1-11-v3";
import type { CaptureContext } from "@/lib/vinto/orders";
import { beginSessionOperation } from "@/lib/vinto/session-epoch";

type Props = {
    context: CaptureContext;
    online: boolean;
    attempt: P111V3Attempt | null;
    setAttempt: (attempt: P111V3Attempt | null) => void;
    back: () => void;
    onSubmitted?: (capture: P111Capture) => void;
    onAssignmentChanged: () => void;
    onSessionLost: () => void;
    user?: { display_name: string } | null;
    api?: SubmitDepsOf<P111V3Payload, P111Submission, P111Capture>;
};
type ReadBack = "reading" | "ok" | "mismatch" | "error";
const REAL_API: SubmitDepsOf<P111V3Payload, P111Submission, P111Capture> = {
    post: submitP111, get: id => getP111(id),
};
export function P111RecipeCaptureForm({ context, online, attempt, setAttempt, back, onSubmitted,
    onAssignmentChanged, onSessionLost, user, api = REAL_API }: Props) {
    const {version,materials,units,loading,error,missing,refresh}=useConversionMaterials(context,"VINTO-P1-11",online);
    const [draft, setDraft] = useState<P111V3Draft>(() => attempt ? structuredClone(attempt.draft) as P111V3Draft : emptyP111V3Draft(undefined,version));
    const [errors, setErrors] = useState<RowError[]>([]);
    const [sending, setSending] = useState(false);
    const [notice, setNotice] = useState<string | null>(attempt ? SUBMIT_MESSAGES.uncertain : null);
    const [saved, setSaved] = useState<{ capture: P111Capture; message: string; readBack: ReadBack } | null>(null);
    const busy = useRef(false);
    const locked = sending || attempt !== null || saved !== null;
    const rows = draft.groups.bobinas ?? [];
    const updateCell = (rowKey: string, key: string, value: string) =>
        setDraft(old => ({ ...old, groups: { ...old.groups,
            bobinas: key==="tipo_material" && version>=5 ?
                (old.groups.bobinas??[]).map(row=>row.rowKey===rowKey?{...row,cells:materialSelection(row.cells,key,value,units,version)}:row) :
                setCell(old.groups.bobinas ?? [], rowKey, key, value) } }));
    const displayContext = contextItems(context).map(item =>
        item.label === "Producto" ? { ...item, value: context.productCode + " · " + context.productName } : item);

    async function send() {
        const live = beginSessionOperation();
        if (busy.current || saved) return;
        if (!online) { setNotice(SUBMIT_MESSAGES.offline); return; }
        let current = attempt;
        if (!current) {
            const created = createP111V3Attempt(draft, context.assignmentId, getDeviceKey(), context.productCode, undefined, version, units);
            if (!created.ok) {
                setErrors(created.errors);
                setNotice([SUBMIT_MESSAGES.invalid, ...created.errors.filter(e => !e.group).map(e => e.message)].join(" "));
                return;
            }
            setErrors([]);
            current = created.attempt;
            setAttempt(current);
        }
        busy.current = true; setSending(true); setNotice(null);
        try {
            const outcome = await submitAttemptOf(current, api);
            if (!live()) return;
            if (outcome.kind === "submitted") {
                setAttempt(null);
                const message = submitMessage(outcome);
                toast.success(message);
                setSaved({ capture: outcome.capture, message, readBack: "reading" });
                onSubmitted?.(outcome.capture);
                const checked = await api.get(outcome.capture.id);
                if (!live()) return;
                setSaved(old => old && { ...old, readBack: !checked.ok ? "error"
                    : JSON.stringify(checked.data.values) === JSON.stringify(outcome.capture.values) ? "ok" : "mismatch" });
                return;
            }
            if (outcome.kind === "session") { setAttempt(null); onSessionLost(); return; }
            if (outcome.kind === "rejected") {
                setAttempt(null);
                if (outcome.reason === "stale" || outcome.reason === "not_active" || outcome.reason === "line_not_producing") {
                    toast.error(outcome.message); onAssignmentChanged(); return;
                }
                setNotice(outcome.message); return;
            }
            setNotice(outcome.message); // intento y payload quedan congelados
        } finally {
            busy.current = false; setSending(false);
        }
    }

    return <CaptureShell kicker="1. Consumo de bobinas" title="Consumo de bobinas" onBack={back} wide>
        <ContextStrip items={displayContext}/>
        {user && <p className="border-b bg-slate-50 px-5 py-2 text-xs text-slate-600">
            Operador autenticado: {user.display_name}. El usuario se registra mediante la sesión del servidor.
        </p>}
        <section className="border-b px-5 py-6" data-p111-v3="consumo-bobinas">
            {version>=5&&(loading||error||missing.length>0)&&<p role="status" className="mb-3 text-sm text-amber-800">{loading?"Consultando unidades del maestro…":error?"No se pudo consultar el maestro.":("Materiales sin UM disponible: "+missing.join(", "))} {error&&<button type="button" onClick={refresh} className="underline">Reintentar</button>}</p>}
            <P111RecipeRows rows={rows} version={version} materials={materials} productCode={context.productCode} locked={locked} errors={errors} updateCell={updateCell}/>
            <label className="mt-5 block max-w-2xl text-sm font-semibold text-slate-900">Observaciones (opcional)
                <textarea value={draft.observaciones} disabled={locked} onChange={e => setDraft(old => ({ ...old, observaciones: e.target.value }))}
                    className="mt-2 min-h-16 w-full rounded-lg border border-slate-300 bg-white p-3 text-sm font-normal text-slate-950"/>
            </label>
        </section>
        <CaptureNotice text={notice}/>
        {saved && <div role="status" className="border-b border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-950">
            <p className="font-black">{saved.message}</p>
            <p>Captura {saved.capture.id} · {saved.capture.values._groups.bobinas.length} material(es) registrado(s).</p>
            <p data-readback={saved.readBack}>{saved.readBack === "reading" ? "Verificando captura..." :
                saved.readBack === "ok" ? "Registro verificado mediante lectura posterior." :
                saved.readBack === "mismatch" ? "La lectura posterior no coincide. Revisar." : "Lectura posterior no disponible."}</p>
        </div>}
        {!saved && <SubmitBar onSend={send} sending={sending} retry={attempt !== null}/>}
    </CaptureShell>;
}
