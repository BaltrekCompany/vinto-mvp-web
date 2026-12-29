import { requestJson, requestPdf, type ApiResult } from "@/lib/vinto/central-http";
import { parseConversionProductionReport, type ConversionMachine, type ConversionProductionReport } from "@/lib/vinto/conversion-production-report";
const query = (date: string, machine: ConversionMachine) => "?date=" + encodeURIComponent(date) + "&machine=" + encodeURIComponent(machine);
export function getConversionProduction(date: string, machine: ConversionMachine, signal?: AbortSignal): Promise<ApiResult<ConversionProductionReport>> {
    return requestJson("/api/reports/conversion-production" + query(date, machine), { signal }, parseConversionProductionReport);
}
export function downloadConversionProduction(date: string, machine: ConversionMachine, signal?: AbortSignal): Promise<ApiResult<Blob>> {
    return requestPdf("/api/reports/conversion-production/pdf" + query(date, machine), { signal });
}
