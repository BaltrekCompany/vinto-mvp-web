"use client";

// RECOVERY RELEASE (P132_FIX_03): P1-32 capture is suspended. No catalogue request and no
// write happen here; history stays available in the bobbin history view.
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { QualityBobbinInboxItem } from "@/lib/vinto/quality-bobbins";

type Props = { item: QualityBobbinInboxItem; online: boolean; back: () => void; onSubmitted: () => void; onSessionLost: () => void; pending: unknown; setPending: (v: null) => void };

export function QualityChemicalCapture({ item, back }: Props) {
    return <main className="min-h-screen bg-[#f3f6f4] p-4 text-slate-950">
        <section className="mx-auto max-w-5xl rounded-2xl border bg-white p-5 shadow-sm">
            <Button variant="ghost" onClick={back}><ArrowLeft className="mr-2 h-4 w-4"/>Volver</Button>
            <h1 className="mt-3 text-2xl font-black">P1-32 · Suspendido temporalmente</h1>
            <p className="mt-2 text-sm">Bobina {item.bobbin.code} · {item.bobbin.machine.code} · OT {item.production.work_order.number}.</p>
            <p role="alert" className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm">El registro de consumo P1-32 está suspendido. No se guarda nada desde esta pantalla. Los registros existentes se conservan y se consultan en el historial de la bobina.</p>
        </section>
    </main>;
}
