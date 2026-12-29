import { parseBobinasProductionReport } from "./bobinas-production-report.ts";
import { parseRewindingProductionReport } from "./rewinding-production-report.ts";
import { parseConversionProductionReport } from "./conversion-production-report.ts";
import { zipStored } from "./tubetes-excel.ts";

export type ProductionReportKind = "bobinas" | "rewinding" | "conversion";
type Cell = string | null | { number: string };
type Sheet = { name: string; headers: string[]; rows: Cell[][]; widths: number[] };
const encoder = new TextEncoder();
const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const packageRel = "http://schemas.openxmlformats.org/package/2006/relationships";
const prefix = ["Fecha", "Máquina", "Turno", "Código producto", "Producto"];
const widths = [15, 17, 20, 20, 40];

function escape(value: string) {
    // Escape Excel's own _xHHHH_ syntax as well as XML metacharacters.
    return value.replace(/_x[0-9a-f]{4}_/gi, m => "_x005F_" + m.slice(1))
        .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, "\uFFFD")
        .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}
function numeric(value: string | number | null): Cell {
    if (value === null) return null;
    const raw = String(value);
    if (!/^-?\d+(?:\.\d+)?$/.test(raw)) throw new Error("Cantidad inválida");
    // Excel stores at most 15 significant digits; preserve higher precision
    // verbatim as text rather than silently rounding it.
    const significant = raw.replace(/[-.]/g, "").replace(/^0+/, "").replace(/0+$/, "");
    if (significant.length > 15 || !Number.isFinite(Number(raw)) || Math.abs(Number(raw)) > 9.99999999999999e307 ||
        (Number(raw) === 0 && /[1-9]/.test(raw)) ||
        (Number(raw) !== 0 && Math.abs(Number(raw)) < 1e-307)) return raw;
    return { number: raw };
}
function col(index: number) {
    let result = "";
    for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) result = String.fromCharCode(65 + (n - 1) % 26) + result;
    return result;
}
function cell(value: Cell, reference: string, header: boolean) {
    if (value === null) return "";
    if (typeof value === "object") return '<c r="' + reference + '"><v>' + value.number + "</v></c>";
    if (value.length > 32767) throw new Error("Texto fuera del límite de Excel");
    return '<c r="' + reference + '"' + (header ? ' s="1"' : "") + ' t="inlineStr"><is><t xml:space="preserve">' + escape(value) + "</t></is></c>";
}
function worksheet(sheet: Sheet) {
    if (sheet.rows.length >= 1048576) throw new Error("Reporte demasiado grande para Excel");
    const range = "A1:" + col(sheet.headers.length - 1) + (sheet.rows.length + 1);
    const cells = [sheet.headers, ...sheet.rows].map((row, i) => {
        if (row.length !== sheet.headers.length) throw new Error("Columnas del reporte inválidas");
        return '<row r="' + (i + 1) + '">' + row.map((v, j) => cell(v, col(j) + (i + 1), i === 0)).join("") + "</row>";
    }).join("");
    return xml + '<worksheet xmlns="' + main + '"><dimension ref="' + range + '"/>'
        + '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>'
        + '<selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews>'
        + '<sheetFormatPr defaultRowHeight="18"/><cols>'
        + sheet.widths.map((w, i) => '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>').join("")
        + "</cols><sheetData>" + cells + "</sheetData>"
        + (sheet.rows.length ? '<autoFilter ref="' + range + '"/>' : "") + "</worksheet>";
}
function workbook(sheets: Sheet[]) {
    const sheetPath = (i: number) => "worksheets/sheet" + (i + 1) + ".xml";
    const relationship = (id: number, type: string, target: string) => '<Relationship Id="rId' + id + '" Type="' + rel + "/" + type + '" Target="' + target + '"/>';
    const override = (name: string, type: string) => '<Override PartName="/xl/' + name + '" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.' + type + '+xml"/>';
    const styles = xml + '<styleSheet xmlns="' + main + '">'
        + '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font></fonts>'
        + '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF104638"/><bgColor indexed="64"/></patternFill></fill></fills>'
        + '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
        + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
        + '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs>'
        + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
    const entries: [string, string][] = [
        ["[Content_Types].xml", xml + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
            + override("workbook.xml", "sheet.main") + override("styles.xml", "styles")
            + sheets.map((_, i) => override(sheetPath(i), "worksheet")).join("") + "</Types>"],
        ["_rels/.rels", xml + '<Relationships xmlns="' + packageRel + '">' + relationship(1, "officeDocument", "xl/workbook.xml") + "</Relationships>"],
        ["xl/workbook.xml", xml + '<workbook xmlns="' + main + '" xmlns:r="' + rel + '"><bookViews><workbookView/></bookViews><sheets>'
            + sheets.map((s, i) => '<sheet name="' + escape(s.name) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join("") + "</sheets></workbook>"],
        ["xl/_rels/workbook.xml.rels", xml + '<Relationships xmlns="' + packageRel + '">' + sheets.map((_, i) => relationship(i + 1, "worksheet", sheetPath(i))).join("") + relationship(sheets.length + 1, "styles", "styles.xml") + "</Relationships>"],
        ["xl/styles.xml", styles],
        ...sheets.map((s, i): [string, string] => ["xl/" + sheetPath(i), worksheet(s)]),
    ];
    return zipStored(entries.map(([name, data]) => ({ name, data: encoder.encode(data) })));
}

const pendingLabels = {
    missing_link: "Pendiente de vinculación", unit_mismatch: "UM distinta del maestro",
    missing_quantity: "Cantidad no disponible", negative_consumption: "Consumo negativo",
    legacy_contract: "Pendiente de vinculación (histórico)", missing_product: "Pendiente de vinculación (sin producto)",
} as const;

export function buildProductionReportExcel(kind: ProductionReportKind, value: unknown) {
    const report = kind === "bobinas" ? parseBobinasProductionReport(value)
        : kind === "rewinding" ? parseRewindingProductionReport(value) : parseConversionProductionReport(value);
    if (!report) throw new Error("Datos del reporte inválidos");
    const dateMachine = [report.operating_date, report.machine];
    const context = (shift: string, code: string | null, product: string | null): Cell[] => [...dateMachine, shift, code, product];
    const production: Sheet = { name: "Producción", headers: [...prefix, ...(kind === "conversion" ? ["Pallets", "Jabas", "Peso total (KG)", "Estado"] : ["Bobinas", "Peso total (KG)", "Metraje total (m)", "Estado metraje"])], widths: [...widths, 15, 20, 23, 26], rows: [] };
    const materials: Sheet = { name: "Materia prima e insumos", headers: [...prefix, "Código material", "Material", "UM", "Cantidad total UM", "Estado", "Origen"], widths: [...widths, 20, 42, 12, 22, 45, 25], rows: [] };
    const totals: Sheet = { name: "Totales Expertus", headers: [...prefix, "UM", "Cantidad total UM", "Estado"], widths: [...widths, 12, 22, 31], rows: [] };
    const notes: Sheet = { name: "Notas", headers: [...prefix, "Nota"], widths: [...widths, 90], rows: [] };
    notes.rows.push([...context("Reporte", null, null), "Exportación de la consulta mostrada; no recalcula ni agrega consumos. Celdas vacías: dato no disponible o no aplicable. Las cantidades de precisión superior a Excel se conservan como texto."]);
    report.notes.forEach(n => notes.rows.push([...context("Reporte", null, null), n]));

    if (kind === "bobinas") {
        const r = parseBobinasProductionReport(value)!;
        for (const s of r.shifts) {
            for (const p of s.production) production.rows.push([...context(s.shift_name, p.article_code, p.product), numeric(p.bobbins), numeric(p.weight_kg), numeric(p.metraje_total), p.metraje_incomplete ? "No disponible / incompleto" : "Disponible"]);
            for (const m of s.fiber) materials.rows.push([...context(s.shift_name, null, null), m.code, m.material, "KG", numeric(m.weight_kg), "Consumo de fibra por turno", m.source]);
            for (const m of s.recipe_materials) materials.rows.push([...context(s.shift_name, m.product_code, m.product), m.code, m.material, m.unit, numeric(m.quantity), "Consumo por producto", m.source]);
        }
        for (const m of r.chemicals_daily) materials.rows.push([...context("Diario (sin turno)", null, null), m.code, m.material, "KG", numeric(m.weight_kg), "Sin atribución a turno o producto", m.source]);
        return { bytes: workbook([production, materials, notes]), filename: "reporte-bobinas-" + r.operating_date + "-" + r.machine + ".xlsx" };
    }
    if (kind === "rewinding") {
        const r = parseRewindingProductionReport(value)!;
        for (const s of r.shifts) for (const p of s.products) {
            const ctx = context(s.shift_name, p.article_code, p.product);
            production.rows.push([...ctx, numeric(p.production.bobbins), numeric(p.production.weight_kg), numeric(p.production.metraje_total), p.production.metraje_incomplete ? "No disponible / incompleto" : "Disponible"]);
            p.pending_materials.forEach(m => materials.rows.push([...ctx, m.code, m.material, m.unit, numeric(m.quantity), "Pendiente de vinculación — excluido de Expertus", "Bobina madre"]));
            totals.rows.push([...ctx, null, null, "Sin material vinculado"]);
            p.notes.forEach(n => notes.rows.push([...ctx, n]));
        }
        return { bytes: workbook([production, materials, totals, notes]), filename: "reporte-rebobinado-" + r.operating_date + "-" + r.machine + ".xlsx" };
    }
    const r = parseConversionProductionReport(value)!;
    for (const s of r.shifts) for (const p of s.products) {
        const ctx = context(s.shift_name, p.article_code, p.product);
        production.rows.push([...ctx, numeric(p.production.pallets), numeric(p.production.jabas), numeric(p.production.weight_kg), p.production.incomplete ? "Incompleto" : p.production.pallets === null ? "No disponible" : "Disponible"]);
        p.materials.forEach(m => materials.rows.push([...ctx, m.code, m.material, m.unit, numeric(m.quantity), "Listo para Expertus", null]));
        p.pending_materials.forEach(m => materials.rows.push([...ctx, m.code, m.material, m.unit, numeric(m.quantity), pendingLabels[m.reason] + " — excluido de Expertus", null]));
        p.expertus_material_totals.forEach(t => totals.rows.push([...ctx, t.unit, numeric(t.quantity), "Listo para Expertus"]));
        if (!p.expertus_material_totals.length) totals.rows.push([...ctx, null, null, "Sin total listo para Expertus"]);
        p.notes.forEach(n => notes.rows.push([...ctx, n]));
    }
    return { bytes: workbook([production, materials, totals, notes]), filename: "reporte-conversion-" + r.operating_date + "-" + r.machine + ".xlsx" };
}
