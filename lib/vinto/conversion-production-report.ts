export const CONVERSION_REPORT_MACHINES = ["GAMBINI", "SINCRO_II", "SINCRO_III", "OMET_I", "OMET_II", "8_2", "8_5", "8002", "SERV_4", "WALLY", "PANUELERA"] as const;
export type ConversionMachine = typeof CONVERSION_REPORT_MACHINES[number];
export const isConversionMachine = (v: unknown): v is ConversionMachine => CONVERSION_REPORT_MACHINES.some(m => m === v);
type Totals = { pallets: number | null; jabas: number | null; weight_kg: string | null; incomplete: boolean };
type Material = { code: string; material: string; unit: string; quantity: string };
const reasons = ["missing_link", "unit_mismatch", "missing_quantity", "negative_consumption", "legacy_contract", "missing_product"] as const;
type Pending = { code: string | null; material: string; unit: string | null; quantity: string | null; reason: typeof reasons[number]; expertus_eligible: false };
type UnitTotal = { unit: string; quantity: string };
type Product = { article_code: string | null; product: string; production: Totals; materials: Material[]; pending_materials: Pending[]; expertus_material_totals: UnitTotal[]; notes: string[] };
type Shift = { shift_code: string; shift_name: string; products: Product[] };
export type ConversionProductionReport = { operating_date: string; machine: ConversionMachine; shifts: Shift[]; notes: string[] };

const record = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const decimal = (v: unknown) => str(v) && /^\d+(?:\.\d+)?$/.test(v);
const signed = (v: unknown) => str(v) && /^-?\d+(?:\.\d+)?$/.test(v);
const count = (v: unknown) => Number.isSafeInteger(v) && (v as number) >= 0;
const notes = (v: unknown) => Array.isArray(v) && v.every(str);
const production = (v: unknown) => record(v) && typeof v.incomplete === "boolean" &&
    ((v.pallets === null && v.jabas === null && v.weight_kg === null) ||
    (count(v.pallets) && count(v.jabas) && decimal(v.weight_kg)));
const material = (v: unknown) => record(v) && str(v.code) && str(v.material) && str(v.unit) && decimal(v.quantity);
const pending = (v: unknown) => record(v) && (v.code === null || str(v.code)) && str(v.material) &&
    (v.unit === null || str(v.unit)) && (v.quantity === null || signed(v.quantity)) &&
    reasons.some(r => r === v.reason) && v.expertus_eligible === false;
const total = (v: unknown) => record(v) && str(v.unit) && decimal(v.quantity);
const product = (v: unknown) => record(v) && (str(v.article_code) || v.article_code === null) && str(v.product) && production(v.production) &&
    Array.isArray(v.materials) && v.materials.every(material) && Array.isArray(v.pending_materials) && v.pending_materials.every(pending) &&
    Array.isArray(v.expertus_material_totals) && v.expertus_material_totals.every(total) && (v.article_code !== null || (v.materials.length === 0 && v.expertus_material_totals.length === 0)) && notes(v.notes);
const shift = (v: unknown) => record(v) && str(v.shift_code) && str(v.shift_name) && Array.isArray(v.products) && v.products.every(product);

export function parseConversionProductionReport(v: unknown): ConversionProductionReport | null {
    if (!record(v) || !str(v.operating_date) || !/^\d{4}-\d{2}-\d{2}$/.test(v.operating_date) || !isConversionMachine(v.machine) ||
        !Array.isArray(v.shifts) || !v.shifts.every(shift) || !notes(v.notes)) return null;
    return v as ConversionProductionReport;
}
