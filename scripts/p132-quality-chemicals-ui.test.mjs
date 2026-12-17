import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {buildP132Values,initialP132Draft,parseP132Prepared,validateP132Offline} from "../lib/vinto/p132-machine.ts";
const read=file=>readFileSync(file,"utf8");
const id="1e90a654-685d-41b9-81ff-045151d9609b";
const material={id,code:"9315",name:"Material",unit:"KG"};
const prep={ticket:"signed-test-ticket",context:{assignment_id:id,machine_code:"MP1",product_code:"10350",product_name:"Producto",work_order:"OT",line:"L1",pv:"PV",shift:"Mañana",operating_date:"2026-12-17"},items:[material]};
test("machine eligibility, not bobbin inventory",()=>{
 assert.match(read("app/page.tsx"),/onOpenChemicals=\{setSelectedChemicalMachine\}/);
 assert.match(read("components/vinto/quality-machine-controls.tsx"),/onlyEligible/);
 assert.match(read("components/vinto/quality-machine-controls.tsx"),/data-form="VINTO-P1-32"/);
 assert.doesNotMatch(read("components/vinto/quality-bobbin-inbox.tsx"),/VINTO-P1-32/);
 assert.match(read("backend/app/admin/catalog.py"),/MACHINE_QUALITY_FORM_CODES/);
});
test("offline preparation preserves recipe, UM and original draft",()=>{
 assert.deepEqual(parseP132Prepared(prep),prep);
 const raw={...initialP132Draft(prep),p132_values:JSON.stringify({notes:" lote ",rows:{[id]:{usage:"1,250",flow:""}}})};
 validateP132Offline(prep,raw);
 assert.deepEqual(buildP132Values(prep,raw),{observaciones:"lote",_groups:{quimicos:[{quimico_id:id,codigo_de_insumo:"9315",insumo_quimico:"Material",unidad_medida:"KG",consumo_turno_um:"1.250"}]}});
 assert.throws(()=>validateP132Offline(prep,{...raw,p132_ticket:"tampered"}));
 assert.throws(()=>buildP132Values(prep,{...raw,p132_values:JSON.stringify({notes:"",rows:{invalid:{usage:"1",flow:""}}})}));
 assert.throws(()=>buildP132Values(prep,initialP132Draft(prep)));
 assert.match(read("components/vinto/quality-offline-workspace.tsx"),/offline=\{\{data:active.data.p132/);
 assert.match(read("components/vinto/quality-chemical-capture.tsx"),/editor.flush\(draft\)/);
});
test("backend keeps one total including history, no bobbin for new record",()=>{
 const s=read("backend/app/quality/p132_machine.py");
 assert.match(s,/vinto-p132-turn-once:/);
 assert.match(s,/clock_timestamp\(\),'draft',NULL/);
 assert.match(s,/QUALITY_MACHINE_CAPTURE/);
 assert.match(s,/p132|P132/);
 assert.match(read("backend/app/quality/offline_sync_router.py"),/read_ticket/);
 assert.match(read("backend/app/reports/bobinas_production_service.py"),/ass.id=c.assignment_id/);
});
