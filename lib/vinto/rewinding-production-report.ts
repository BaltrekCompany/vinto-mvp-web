export const REWINDING_REPORT_MACHINES = ["BELOIT", "COPASA", "OVER"] as const;
export type RewindingMachine = typeof REWINDING_REPORT_MACHINES[number];
export const isRewindingMachine = (v: unknown): v is RewindingMachine => REWINDING_REPORT_MACHINES.some(m => m === v);
type ProductionTotals = { bobbins: number; weight_kg: string; metraje_total: string | null; metraje_incomplete: boolean };
type PendingMaterial = { code: null; material: string; unit: "KG"; quantity: string | null; status: "pending_link"; expertus_eligible: false };
type Product = { article_code: string; product: string; production: ProductionTotals; pending_materials: PendingMaterial[]; expertus_material_totals: Record<string, never>; notes: string[] };
type Shift = { shift_code: string; shift_name: string; products: Product[] };
export type RewindingProductionReport = { operating_date: string; machine: RewindingMachine; shifts: Shift[]; notes: string[] };
const record = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): v is string => typeof v === "string";
const decimal = (v: unknown) => str(v) && /^\d+(?:\.\d+)?$/.test(v);
const nullableDecimal = (v: unknown) => v === null || decimal(v);
const notes = (v: unknown) => Array.isArray(v) && v.every(str);
const production = (v: unknown) => record(v) && Number.isSafeInteger(v.bobbins) && (v.bobbins as number) >= 0 && decimal(v.weight_kg) && nullableDecimal(v.metraje_total) && v.metraje_incomplete === (v.metraje_total === null);
const pending = (v: unknown) => record(v) && v.code === null && str(v.material) && v.unit === "KG" && nullableDecimal(v.quantity) && v.status === "pending_link" && v.expertus_eligible === false;
const product = (v: unknown) => record(v) && str(v.article_code) && str(v.product) && production(v.production) && Array.isArray(v.pending_materials) && v.pending_materials.every(pending) && record(v.expertus_material_totals) && Object.keys(v.expertus_material_totals).length === 0 && notes(v.notes);
const shift = (v: unknown) => record(v) && str(v.shift_code) && str(v.shift_name) && Array.isArray(v.products) && v.products.every(product);
export function parseRewindingProductionReport(v: unknown): RewindingProductionReport | null {
    if (!record(v) || !str(v.operating_date) || !/^\d{4}-\d{2}-\d{2}$/.test(v.operating_date) || !isRewindingMachine(v.machine) || !Array.isArray(v.shifts) || !v.shifts.every(shift) || !notes(v.notes)) return null;
    return v as RewindingProductionReport;
}
