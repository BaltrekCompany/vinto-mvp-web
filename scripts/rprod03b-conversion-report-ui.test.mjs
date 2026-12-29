import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {parseConversionProductionReport,isConversionMachine,CONVERSION_REPORT_MACHINES} from "../lib/vinto/conversion-production-report.ts";
const read = name => readFileSync(new URL("../"+name, import.meta.url),"utf8");
test("real navigation mounts Conversion report before OT only with report.read; shared role/sector UI", () => {
    const sector=read("components/vinto/sector-central.tsx"), page=read("app/page.tsx");
    assert.match(sector,/import \{ ConversionProductionReportPanel \} from "@\/components\/vinto\/conversion-production-report"/);
    assert.match(sector,/code === "CONVERSION" && canReadProductionReports\s*\? <ConversionProductionReportPanel key=\{scope\} machines=\{sector.machines\}/);
    assert.match(sector,/\{exportHistory\}\s*\{productionReport\}\s*<Panel title=\{\x60Órdenes de trabajo/);
    assert.match(page,/<ConversionCentral module=\{activeModule\} canReadProductionReports=\{hasPermission\(user, "report.read"\)\}/);
    assert.match(sector,/return <Tracking \{\.\.\.props\}/);
});
test("date/machine search, PDF and safely discarded stale requests",()=>{
    const panel=read("components/vinto/conversion-production-report.tsx"), api=read("lib/vinto/conversion-production-report-api.ts");
    assert.match(panel,/type="date"/);
    assert.match(panel,/machines\.filter\(m => isConversionMachine\(m.code\)\)/);
    assert.match(panel,/Descargar PDF/);
    assert.match(panel,/controller\.signal\.aborted/);
    assert.match(panel,/response\.data\.machine === machine && response\.data\.operating_date === date/);
    assert.match(panel,/Pendiente de vinculación/);
    assert.match(panel,/Cantidad total UM/);
    assert.match(panel,/Total listo para Expertus · \{t.unit\}/);
    assert.match(panel,/ProductionReportExcelButton/);
    assert.doesNotMatch(panel,/localStorage/);
    assert.match(api,/\/api\/reports\/conversion-production\/pdf/);
    assert.equal(CONVERSION_REPORT_MACHINES.length,11);
    assert.ok(isConversionMachine("8002") && isConversionMachine("SINCRO_II") && !isConversionMachine("COPASA"));
});
const report={operating_date:"2026-12-21",machine:"GAMBINI",notes:[],shifts:[{shift_code:"MANANA",shift_name:"Mañana",products:[
    {article_code:"10351",product:"Papel",production:{pallets:2,jabas:6,weight_kg:"8.4",incomplete:false},
     materials:[{code:"M1",material:"Bobina",unit:"KG",quantity:"12.25"},{code:"M2",material:"Caja",unit:"UN",quantity:"8"}],
     pending_materials:[{code:"M2",material:"Caja",unit:"KG",quantity:"4",reason:"unit_mismatch",expertus_eligible:false}],
     expertus_material_totals:[{unit:"KG",quantity:"12.25"},{unit:"UN",quantity:"8"}],notes:[]}
]}]};
test("strict contract retains decimals and unit separation, rejects malformed or unauthorized pending",()=>{
    assert.deepEqual(parseConversionProductionReport(report),report);
    for(const change of [
        p=>p.materials[0].quantity=12.25,
        p=>p.materials[0].quantity="-1",
        p=>p.pending_materials[0].expertus_eligible=true,
        p=>p.production.weight_kg=null,
        p=>p.article_code=null,
        p=>p.expertus_material_totals[0].unit=null,
    ]){
        const invalid=structuredClone(report);change(invalid.shifts[0].products[0]);
        assert.equal(parseConversionProductionReport(invalid),null);
    }
    const orphan=structuredClone(report);const p=orphan.shifts[0].products[0];
    p.article_code=null;p.materials=[];p.expertus_material_totals=[];p.production={pallets:null,jabas:null,weight_kg:null,incomplete:false};
    p.pending_materials[0].reason="missing_product";
    assert.deepEqual(parseConversionProductionReport(orphan),orphan);
});
