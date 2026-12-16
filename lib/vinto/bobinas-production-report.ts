export type BobinasMachine = "MP1" | "MP3";
export type ProductionRow = { article_code: string; product: string; bobbins: number; weight_kg: string; metraje_total: string | null; metraje_incomplete: boolean };
export type MaterialRow = { code: string; material: string; weight_kg: string; source: "VINTO-P1-04" | "VINTO-P1-31" };
export type RecipeMaterialRow = { product_code: string; product: string; code: string; material: string; unit: string; quantity: string; source: "VINTO-P1-32" };
export type ShiftSection = { shift_code: string; shift_name: string; production: ProductionRow[]; fiber: MaterialRow[]; recipe_materials: RecipeMaterialRow[] };
export type BobinasProductionReport = { operating_date: string; machine: BobinasMachine; shifts: ShiftSection[]; chemicals_daily: MaterialRow[]; notes: string[] };

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const string = (value: unknown): value is string => typeof value === "string";
const nonnegative = (value: unknown) => typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value);
const dateString = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value + "T00:00:00Z"));
const prod = (value: unknown): value is ProductionRow => record(value) && string(value.article_code) && string(value.product) && Number.isSafeInteger(value.bobbins) && (value.bobbins as number) >= 0 && nonnegative(value.weight_kg) && (value.metraje_total === null || nonnegative(value.metraje_total)) && typeof value.metraje_incomplete === "boolean";
const material = (value: unknown): value is MaterialRow => record(value) && string(value.code) && string(value.material) && nonnegative(value.weight_kg) && (value.source === "VINTO-P1-04" || value.source === "VINTO-P1-31");
const recipeMaterial = (value: unknown): value is RecipeMaterialRow => record(value) && string(value.product_code) && string(value.product) && string(value.code) && string(value.material) && string(value.unit) && nonnegative(value.quantity) && value.source === "VINTO-P1-32";
const shift = (value: unknown): value is ShiftSection => record(value) && string(value.shift_code) && string(value.shift_name) && Array.isArray(value.production) && value.production.every(prod) && Array.isArray(value.fiber) && value.fiber.every(material) && Array.isArray(value.recipe_materials) && value.recipe_materials.every(recipeMaterial);
export function parseBobinasProductionReport(value: unknown): BobinasProductionReport | null {
    if (!record(value) || !dateString(value.operating_date) || (value.machine !== "MP1" && value.machine !== "MP3")
        || !Array.isArray(value.shifts) || !value.shifts.every(shift) || !Array.isArray(value.chemicals_daily)
        || !value.chemicals_daily.every(material) || !Array.isArray(value.notes) || !value.notes.every(string)) return null;
    return value as BobinasProductionReport;
}
