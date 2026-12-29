import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { buildProductionReportExcel } from "../lib/vinto/production-report-excel.ts";

const common = { operating_date: "2026-12-17", notes: ["Nota & control"] };
const shift = { shift_code: "MANANA", shift_name: "Mañana" };
const production = { bobbins: 2, weight_kg: "21.125", metraje_total: null, metraje_incomplete: true };
const bobinas = { ...common, machine: "MP1", shifts: [{ ...shift,
    production: [{ article_code: "00123", product: "=SUM(1+1)", ...production }],
    fiber: [{ code: "001", material: "Fibra & pulpa", weight_kg: "10.125", source: "VINTO-P1-04" }],
    recipe_materials: [{ product_code: "00123", product: "=SUM(1+1)", code: "002", material: "Caja", unit: "UN", quantity: "3", source: "VINTO-P1-32" }]
}], chemicals_daily: [{ code: "003", material: "Químico", weight_kg: "7.5", source: "VINTO-P1-31" }] };
const rewinding = { ...common, machine: "COPASA", shifts: [{ ...shift, products: [{
    article_code: "00123", product: "Bobina cría", production,
    pending_materials: [{ code: null, material: "Madre", quantity: "23.5", unit: "KG", status: "pending_link", expertus_eligible: false }],
    expertus_material_totals: {}, notes: ["Metraje no disponible"]
}]}] };
const conversion = { ...common, machine: "PANUELERA", shifts: [{ ...shift, products: [{
    article_code: "00123", product: "Papel", production: { pallets: 0, jabas: 0, weight_kg: "0", incomplete: false },
    materials: [{ code: "01", material: "Fibra", unit: "KG", quantity: "2.125" }, { code: "02", material: "Caja", unit: "UN", quantity: "3" }],
    pending_materials: [{ code: "03", material: "Pegamento", unit: "L", quantity: "-2", reason: "negative_consumption", expertus_eligible: false }],
    expertus_material_totals: [{ unit: "KG", quantity: "2.125" }, { unit: "UN", quantity: "3" }], notes: []
}, {
    article_code: null, product: "Pendiente", production: { pallets: null, jabas: null, weight_kg: null, incomplete: false },
    materials: [], pending_materials: [{ code: null, material: "Sin vínculo", unit: null, quantity: null, reason: "missing_product", expertus_eligible: false }],
    expertus_material_totals: [], notes: []
}]}] };

// Validate the real ZIP and all XML parts, not merely a file extension.
const verify = String.raw`
import io, json, sys, zipfile, xml.etree.ElementTree as E
z=zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read()))
assert z.testzip() is None
ns={'s':'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
for name in z.namelist():
    E.fromstring(z.read(name))
wb=E.fromstring(z.read('xl/workbook.xml'))
out={}
for i, sheet in enumerate(wb.findall('s:sheets/s:sheet',ns),1):
    ws=E.fromstring(z.read(f'xl/worksheets/sheet{i}.xml'))
    assert not ws.findall('.//s:f',ns)
    assert ws.find('s:sheetViews/s:sheetView/s:pane',ns).attrib['state']=='frozen'
    rows=[]
    for row in ws.findall('s:sheetData/s:row',ns):
        cells={}
        for c in row:
            key=c.attrib['r'].rstrip('0123456789')
            if c.attrib.get('t')=='inlineStr':
                cells[key]=c.find('s:is/s:t',ns).text or ''
            else:
                cells[key]={'n':c.find('s:v',ns).text}
        rows.append(cells)
    out[sheet.attrib['name']]=rows
print(json.dumps(out,ensure_ascii=False))
`;
function exportRows(kind, fixture) {
    const { bytes, filename } = buildProductionReportExcel(kind, fixture);
    assert.match(filename, /\.xlsx$/);
    assert.ok(filename.includes(fixture.operating_date) && filename.includes(fixture.machine));
    const result = spawnSync("python3", ["-c", verify], { input: bytes, encoding: "utf-8" });
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
}
test("Bobinas: exact data, codes as text, no formula and daily chemicals not assigned to a shift", () => {
    const wb = exportRows("bobinas", bobinas);
    const row = wb["Producción"][1];
    assert.equal(row.D, "00123"); assert.equal(row.E, "=SUM(1+1)");
    assert.deepEqual(row.F, { n: "2" }); assert.deepEqual(row.G, { n: "21.125" });
    assert.equal(row.H, undefined);
    assert.deepEqual(wb["Materia prima e insumos"].slice(1).map(r => [r.C, r.F, r.H, r.I]), [
        ["Mañana", "001", "KG", { n: "10.125" }], ["Mañana", "002", "UN", { n: "3" }],
        ["Diario (sin turno)", "003", "KG", { n: "7.5" }]
    ]);
    assert.equal(wb["Materia prima e insumos"][3].D, undefined);
});
test("Rebobinado: pending mother in KG only, absent code and no fake Expertus total", () => {
    const wb = exportRows("rewinding", rewinding);
    const row = wb["Materia prima e insumos"][1];
    assert.equal(row.F, undefined); assert.equal(row.H, "KG");
    assert.deepEqual(row.I, { n: "23.5" }); assert.match(row.J, /excluido de Expertus/);
    assert.equal(wb["Totales Expertus"][1].G, undefined);
    assert.equal(wb["Producción"][1].H, undefined);
});
test("Conversión: preserves separate units, real zero, missing values and exact approved totals", () => {
    const wb = exportRows("conversion", conversion);
    assert.deepEqual(wb["Producción"][1].F, { n: "0" });
    assert.equal(wb["Producción"][2].F, undefined);
    assert.deepEqual(wb["Totales Expertus"].slice(1).map(r => [r.F, r.G]), [
        ["KG", { n: "2.125" }], ["UN", { n: "3" }], [undefined, undefined]
    ]);
    assert.deepEqual(wb["Materia prima e insumos"][3].I, { n: "-2" });
    assert.match(wb["Materia prima e insumos"][3].J, /excluido/);
    assert.equal(wb["Materia prima e insumos"][4].I, undefined);
});
test("High precision is not rounded, invalid contract rejected", () => {
    const r = structuredClone(bobinas);
    r.shifts[0].production[0].weight_kg = "123456789012345.678";
    assert.equal(exportRows("bobinas", r)["Producción"][1].G, "123456789012345.678");
    assert.throws(() => buildProductionReportExcel("bobinas", {}));
});
test("All three screens reuse their existing ready-report data and PDF download", () => {
    for (const kind of ["bobinas", "rewinding", "conversion"]) {
        const panel = readFileSync(new URL("../components/vinto/" + kind + "-production-report.tsx", import.meta.url), "utf-8");
        assert.ok(panel.includes('kind="' + kind + '" report={result.data} disabled={downloading}'));
        assert.match(panel, /Descargar PDF/);
    }
    const button = readFileSync(new URL("../components/vinto/production-report-excel-button.tsx", import.meta.url), "utf-8");
    assert.match(button, /Descargar Excel/);
    assert.doesNotMatch(button, /fetch\(|localStorage|indexedDB/);
});
