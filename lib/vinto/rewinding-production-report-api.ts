import { requestJson, requestPdf, type ApiResult } from "@/lib/vinto/central-http";
import { parseRewindingProductionReport, type RewindingMachine, type RewindingProductionReport } from "@/lib/vinto/rewinding-production-report";
const query = (date: string, machine: RewindingMachine) => "?date=" + encodeURIComponent(date) + "&machine=" + encodeURIComponent(machine);
export function getRewindingProduction(date: string, machine: RewindingMachine, signal?: AbortSignal): Promise<ApiResult<RewindingProductionReport>> {
    return requestJson("/api/reports/rewinding-production" + query(date, machine), { signal }, parseRewindingProductionReport);
}
export function downloadRewindingProduction(date: string, machine: RewindingMachine, signal?: AbortSignal): Promise<ApiResult<Blob>> {
    return requestPdf("/api/reports/rewinding-production/pdf" + query(date, machine), { signal });
}
