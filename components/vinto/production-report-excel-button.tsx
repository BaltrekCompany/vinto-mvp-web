"use client";
import { useState } from "react";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { buildProductionReportExcel, type ProductionReportKind } from "@/lib/vinto/production-report-excel";

export function ProductionReportExcelButton({ kind, report, disabled }: { kind: ProductionReportKind; report: unknown; disabled: boolean }) {
    const [error, setError] = useState(false);
    function downloadExcel() {
        setError(false);
        try {
            const { bytes, filename } = buildProductionReportExcel(kind, report);
            const buffer = new ArrayBuffer(bytes.byteLength);
            new Uint8Array(buffer).set(bytes);
            const url = URL.createObjectURL(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
            const anchor = document.createElement("a");
            anchor.href = url;
            anchor.download = filename;
            try { document.body.appendChild(anchor); anchor.click(); }
            finally { anchor.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 3000); }
        } catch { setError(true); }
    }
    return <div className="space-y-1">
        <Button type="button" variant="outline" onClick={downloadExcel} disabled={disabled}><Download className="h-4 w-4"/>Descargar Excel</Button>
        {error && <p role="alert" className="text-sm text-red-700">No se pudo descargar el Excel. Inténtalo nuevamente.</p>}
    </div>;
}
