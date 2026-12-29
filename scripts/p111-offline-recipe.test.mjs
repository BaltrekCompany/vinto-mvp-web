import test from "node:test";
import assert from "node:assert/strict";
import {p111OfflineDraft,normalizeP111Offline} from "../lib/vinto/p111-offline.ts";
import {calculatedConsumption,P111_V4_GROUPS} from "../lib/vinto/p1-11-v3.ts";
const g=P111_V4_GROUPS[0];
const definition={groups:[{id:"g",code:"bobinas",min_rows:1,max_rows:3,repeatable:true,display_order:1}],fields:[...g.fields.map(f=>({key:f.key,value_type:f.kind==="decimal"?"decimal":"text",required:f.required,group_id:"g",options:f.options?.map(o=>o.value)??[],source:"manual",unit:f.unit??null,display_order:1})),{key:"observaciones",value_type:"textarea",required:false,group_id:null,options:[],source:"manual",unit:null,display_order:1}]};
const first={posicion:"no_aplica",tipo_material:"9483",numero_bobina:"B1",saldo_inicial_kg:"2,5",ingreso_kg:"3"};
test("three slots from empty or older generic drafts, no blank rows submitted",()=>{
 assert.equal(p111OfflineDraft({_groups:{bobinas:[]}}).groups.bobinas.length,3);
 const raw={_groups:{bobinas:[first,{},{}]}};
 const draft=p111OfflineDraft(raw);
 assert.equal(calculatedConsumption(draft.groups.bobinas[0].cells),"5.50 kg");
 assert.deepEqual(normalizeP111Offline(definition,raw,"10350",["9483"]),{_groups:{bobinas:[{...first,saldo_inicial_kg:"2.5"}]}});
});
test("signed recipe only, position 1 mandatory, partial optional rows rejected",()=>{
 assert.throws(()=>normalizeP111Offline(definition,{_groups:{bobinas:[first]}},"10350",[]));
 assert.throws(()=>normalizeP111Offline(definition,{_groups:{bobinas:[first]}},"10350",["other"]));
 assert.throws(()=>normalizeP111Offline(definition,{_groups:{bobinas:[{},first]}},"10350",["9483"]));
 assert.throws(()=>normalizeP111Offline(definition,{_groups:{bobinas:[first,{numero_bobina:"B2"}]}},"10350",["9483"]));
});
