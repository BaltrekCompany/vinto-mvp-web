/** RPROD-03A — units are snapshots of the authorized recipe/master, never guessed. */
export type ConsumptionMaterial = { code: string; name: string; unit?: string };
export type UnitMap = Readonly<Record<string, string>>;
export const BALANCE_KEYS = ["saldo_inicial", "ingreso", "saldo_final"] as const;
export const balanceKey = (key: string, version: number) => key + (version >= 5 ? "_um" : "_kg");
export const unitOf = (units: UnitMap, code: string): string =>
    Object.hasOwn(units, code) ? units[code] : "";

export function materialSelection(cells: Readonly<Record<string, string>>, field: string, code: string, units: UnitMap, version: number): Record<string, string> {
    if (version < 5) return { ...cells, [field]: code };
    const unit = unitOf(units, code);
    // A changed material must not silently relabel balances entered before selection.
    const cleared = cells[field] === code && cells.unidad_medida === unit ? {} :
        Object.fromEntries(BALANCE_KEYS.map(k => [balanceKey(k, version), ""]));
    return { ...cells, ...cleared, [field]: code, unidad_medida: unit };
}

export function consumptionDisplay(row: Readonly<Record<string, string | undefined>>, version: number): string {
    const unit = version >= 5 ? row.unidad_medida : "kg";
    if (!unit) return "—";
    const amounts = BALANCE_KEYS.map(key => {
        const raw = (row[balanceKey(key,version)] ?? "").trim().replace(",", ".");
        return raw === "" ? 0 : /^-?\d+(\.\d+)?$/.test(raw) ? Number(raw) : NaN;
    });
    const result = amounts[0] + amounts[1] - amounts[2];
    return Number.isFinite(result) ? result.toFixed(2) + " " + unit : "—";
}

export function readUnitMap(raw: unknown): UnitMap {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    return Object.fromEntries(Object.entries(raw).filter((entry): entry is [string, string] =>
        typeof entry[1] === "string" && entry[1].trim() !== ""));
}

export function unitsFor(materials: readonly ConsumptionMaterial[]): UnitMap {
    return Object.fromEntries(materials.filter(m => !!m.unit).map(m => [m.code,m.unit!]));
}

export function hasMatchingUnit(row: Readonly<Record<string,unknown>>, field: string, units: UnitMap): boolean {
    const raw = row[field];
    const code = typeof raw==="string"?raw.trim():"";
    const unit = unitOf(units,code);
    return !!unit && row.unidad_medida === unit;
}
