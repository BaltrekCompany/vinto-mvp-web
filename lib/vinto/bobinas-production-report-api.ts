import { requestJson, requestPdf, type ApiResult } from "@/lib/vinto/central-http";
import { parseBobinasProductionReport, type BobinasMachine, type BobinasProductionReport } from "@/lib/vinto/bobinas-production-report";

export function getBobinasProduction(date: string, machine: BobinasMachine, signal?: AbortSignal): Promise<ApiResult<BobinasProductionReport>> {
    return requestJson("/api/reports/bobinas-production?date=" + encodeURIComponent(date) + "&machine=" + encodeURIComponent(machine), { signal }, parseBobinasProductionReport);
}

export function downloadBobinasProduction(date: string, machine: BobinasMachine, signal?: AbortSignal): Promise<ApiResult<Blob>> {
    return requestPdf("/api/reports/bobinas-production/pdf?date=" + encodeURIComponent(date) + "&machine=" + encodeURIComponent(machine), { signal });
}
