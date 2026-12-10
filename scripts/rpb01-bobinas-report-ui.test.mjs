import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync("app/page.tsx", "utf8");
const entry = readFileSync("components/vinto/tubetes-report.tsx", "utf8");
const card = readFileSync("components/vinto/bobinas-production-report.tsx", "utf8");
const api = readFileSync("lib/vinto/bobinas-production-report-api.ts", "utf8");

test("Seguimiento Bobinas uses one full-width Reports panel without discontinued panels", () => {
    const tracking = page.slice(page.indexOf("function Tracking("), page.indexOf("INT-02A · FUENTE LEGACY"));
    assert.ok(tracking.includes("TubetesReportPanel"));
    assert.ok(!tracking.includes('title="Genealogía y calidad"'));
    assert.ok(!tracking.includes('title="Otros reportes"'));
    assert.ok(!tracking.includes('lg:grid-cols-2'));
});

test("Production report is reachable from same Reportes panel as Tubetes", () => {
    assert.match(entry, /<TubetesReportEntry onSessionLost=/);
    assert.match(entry, /<BobinasProductionReportEntry onSessionLost=/);
    assert.match(entry, /import \{ BobinasProductionReportEntry \}/);
    assert.match(card, /Producción de Bobinas/);
    assert.match(card, /Abrir reporte/);
    assert.match(card, /Descargar PDF/);
});

test("Filter has only date and machine, not a shift selector", () => {
    assert.match(card, /type="date"/);
    assert.match(card, /aria-label="Máquina"/);
    assert.match(card, /Buscar/);
    assert.doesNotMatch(card, /aria-label="Turno"/);
    assert.match(api, /bobinas-production\?date=/);
    assert.match(api, /bobinas-production\/pdf\?date=/);
});
