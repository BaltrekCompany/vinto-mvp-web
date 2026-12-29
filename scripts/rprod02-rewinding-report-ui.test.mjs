import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read = name => readFileSync(new URL('../'+name,import.meta.url),'utf8');
test('report is between export history and OT, gated by report.read', () => {
    const sector = read('components/vinto/sector-central.tsx');
    assert.match(sector,/code === "REBOBINADO" && canReadProductionReports/);
    assert.match(sector,/\{exportHistory\}\s*\{productionReport\}\s*<Panel title=\{`Órdenes de trabajo/);
    assert.match(read('app/page.tsx'),/<RebobinadoCentral module=\{activeModule\} canReadProductionReports=\{hasPermission\(user, "report.read"\)\}/);
});
test('report only filters date and machine and downloads PDF and Excel; pending materials are explicit', () => {
    const panel = read('components/vinto/rewinding-production-report.tsx');
    assert.match(panel,/type="date"/); assert.match(panel,/Máquina/);
    assert.match(panel,/Descargar PDF/); assert.match(panel,/Pendiente de vinculación/);
    assert.match(panel,/controller\.signal\.aborted/);
    assert.match(panel,/ProductionReportExcelButton/);
    const api = read('lib/vinto/rewinding-production-report-api.ts');
    assert.match(api,/\/api\/reports\/rewinding-production\/pdf/);
});
