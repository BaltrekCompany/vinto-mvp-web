// P1-32: strict read-only parser of historical chemical rows. No derived totals or ml/kg conversion.
import type { QualityHistoryMeta } from "./quality-history.ts";

export const P132_CODE = "VINTO-P1-32";
const DECIMAL = /^\d+(?:\.\d{1,3})?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Row = { quimico_id: string; codigo_de_insumo: string; insumo_quimico: string; caudal_ml_min: string; consumo_turno_kg: string };
export type ChemicalCapture = QualityHistoryMeta & { values: { observaciones?: string; _groups: { quimicos: Row[] } } };
const rec = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

export function parseChemicalCapture(raw: unknown): ChemicalCapture | null {
    if (!rec(raw) || !rec(raw.values) || !rec(raw.form) || raw.form.code !== P132_CODE || !rec(raw.bobbin)) return null;
    const groups = raw.values._groups;
    if (!rec(groups) || Object.keys(groups).length !== 1 || !Array.isArray(groups.quimicos) || groups.quimicos.length < 1 || groups.quimicos.length > 20) return null;
    const rows: Row[] = [];
    const seen = new Set<string>();
    for (const value of groups.quimicos) {
        if (!rec(value) || Object.keys(value).length !== 5 ||
            typeof value.quimico_id !== "string" || !UUID.test(value.quimico_id) ||
            typeof value.codigo_de_insumo !== "string" || !value.codigo_de_insumo ||
            typeof value.insumo_quimico !== "string" || !value.insumo_quimico ||
            typeof value.caudal_ml_min !== "string" || !DECIMAL.test(value.caudal_ml_min) ||
            typeof value.consumo_turno_kg !== "string" || !DECIMAL.test(value.consumo_turno_kg) ||
            seen.has(value.quimico_id)) return null;
        seen.add(value.quimico_id);
        rows.push({ quimico_id: value.quimico_id, codigo_de_insumo: value.codigo_de_insumo,
            insumo_quimico: value.insumo_quimico, caudal_ml_min: value.caudal_ml_min, consumo_turno_kg: value.consumo_turno_kg });
    }
    if (raw.values.observaciones !== undefined && typeof raw.values.observaciones !== "string") return null;
    if (Object.keys(raw.values).some(key => key !== "_groups" && key !== "observaciones")) return null;
    const meta = raw as unknown as QualityHistoryMeta;
    return { ...meta, values: { ...(typeof raw.values.observaciones === "string" ? { observaciones: raw.values.observaciones } : {}), _groups: { quimicos: rows } } };
}
