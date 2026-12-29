import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import {P111_V5_GROUPS,emptyP111V3Draft,normalizeP111V3Draft,createP111V3Attempt} from "../lib/vinto/p1-11-v3.ts";
import {parseP111Capture} from "../lib/vinto/p1-11.ts";
import {P113_V5,P113_V4,P113_V6,checkP113Unit,checkP113V6Unit} from "../lib/vinto/p1-13-v3.ts";
import {normalizeP111Offline,p111OfflineDraft} from "../lib/vinto/p111-offline.ts";
import {materialSelection,consumptionDisplay,readUnitMap} from "../lib/vinto/conversion-material-units.ts";
const units={"9483":"KG","9733":"UN","9397":"L"};
const row=(material,unit)=>({posicion:"no_aplica",tipo_material:material,numero_bobina:"TEST",unidad_medida:unit,
 saldo_inicial_um:"10",ingreso_um:"5",saldo_final_um:"3"});
const seed=JSON.parse(readFileSync(new URL("../backend/seed_data/forms/VINTO-P1-11.json",import.meta.url),"utf8"));
const groupId="aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";
const def={fields:[...seed.fields.map(x=>({...x,group_id:null,options:[]})),
 ...P111_V5_GROUPS[0].fields.map((f,i)=>({key:f.key,value_type:f.kind==="choice"?"text":f.kind,source:"manual",required:f.required,
 group_id:groupId,unit:null,display_order:i,options:f.options?.map(x=>x.value)??[]}))],
 groups:[{id:groupId,code:"bobinas",repeatable:true,min_rows:1,max_rows:3,display_order:1}]};
const id="11111111-1111-4111-8111-111111111111";
const envelope=(form,version,values,pallet)=>({id,status:"submitted",revision:1,captured_at:"2026-12-21T16:00:00Z",submitted_at:"2026-12-21T16:00:00Z",
 form:{code:form,version_number:version,name:form},machine:{code:"GAMBINI",name:"Gambini"},shift:{code:"MANANA",name:"Mañana"},operating_date:"2026-12-21",
 assignment:{id},work_order:{id,number:"OT-1"},line:{id,line_code:"L1",pv_reference:"PV",article:{code:"10327",description:"Producto"}},
 values,...(pallet?{pallet}:{})});
test("v5 P1-11: three slots, KG/UN/L each independently, mandatory unit",()=>{
 const raw={_groups:{bobinas:[row("9483","KG"),row("9733","UN"),row("9397","L")]}};
 const draft=p111OfflineDraft(raw,5);
 const online=normalizeP111V3Draft(draft,"10327",Object.keys(units),5,units);
 assert.ok(online.ok);
 assert.deepEqual(online.values,raw);
 assert.deepEqual(normalizeP111Offline(def,raw,"10327",Object.keys(units),5,units),online.values);
 assert.equal(createP111V3Attempt(draft,id,id,"10327",()=>id,5,units).ok,true);
 assert.equal(consumptionDisplay(raw._groups.bobinas[1],5),"12.00 UN");
 assert.equal(consumptionDisplay(raw._groups.bobinas[2],5),"12.00 L");
 assert.equal(parseP111Capture(envelope("VINTO-P1-11",5,raw)).values._groups.bobinas[1].unidad_medida,"UN");
});
test("v5 P1-11: blank optional slots and balances omitted, no implicit kg",()=>{
 const only={posicion:"superior",tipo_material:"9733",numero_bobina:"B2",unidad_medida:"UN"};
 const raw={_groups:{bobinas:[only]}};
 const draft=p111OfflineDraft(raw,5);
 assert.equal(draft.groups.bobinas.length,3);
 assert.deepEqual(normalizeP111Offline(def,raw,"10327",Object.keys(units),5,units),raw);
 assert.throws(()=>normalizeP111Offline(def,{_groups:{bobinas:[{...only,unidad_medida:"KG"}]}},"10327",Object.keys(units),5,units));
 assert.throws(()=>normalizeP111Offline(def,{_groups:{bobinas:[{...only,tipo_material:"unknown"}]}},"10327",Object.keys(units),5,units));
 assert.throws(()=>p111OfflineDraft({_groups:{bobinas:[{...only,saldo_inicial_kg:"10"}]}},5));
 assert.equal(consumptionDisplay({},5),"—");
});
test("selecting a different material clears balances, never reinterprets old value",()=>{
 const old=row("9483","KG");
 const next=materialSelection(old,"tipo_material","9733",units,5);
 assert.equal(next.unidad_medida,"UN"); assert.equal(next.ingreso_um,"");assert.equal(next.saldo_inicial_um,"");
 assert.deepEqual(materialSelection(old,"tipo_material","9483",units,5),old);
 assert.equal(materialSelection(old,"tipo_material","absent",units,5).unidad_medida,"");
 assert.deepEqual(readUnitMap({A:"KG",B:4,C:""}),{A:"KG"});
});
test("v5 P1-13: no jabas retains optional pallet; historical quantities stay KG",()=>{
 const draft={tipo_bobina:"9733",numero_bobina:"TEST",unidad_medida:"UN",ingreso_um:"12"};
 assert.equal(checkP113Unit(draft,units),null);assert.ok(checkP113Unit({...draft,unidad_medida:"KG"},units));
 const made=P113_V5.createAttempt(draft,id,id,()=>id);assert.ok(made.ok);
 assert.deepEqual(made.attempt.payload.values,draft);
 assert.equal(P113_V5.createAttempt({...draft,cantidad_jabas:"0"},id,id).ok,false);
 assert.equal(P113_V5.parseCapture(envelope("VINTO-P1-13",5,draft)).values.ingreso_um,"12");
 assert.equal(P113_V5.parseCapture(envelope("VINTO-P1-13",5,{tipo_bobina:"9733",numero_bobina:"B"})),null);
 const old={tipo_bobina:"9733",numero_bobina:"B",ingreso_kg:"7"};
 assert.deepEqual(P113_V5.parseCapture(envelope("VINTO-P1-13",4,old)),P113_V4.parseCapture(envelope("VINTO-P1-13",4,old)));
 assert.equal(consumptionDisplay(old,4),"7.00 kg");
 const pallet={number:1,quantity_jabas:10,nominal_weight_kg:"2.02",total_weight_kg:"20.2"};
 assert.deepEqual(P113_V5.parseCapture(envelope("VINTO-P1-13",5,{...draft,cantidad_jabas:10},pallet)).pallet,pallet);
});
test("P113 offline normalization validates the projected UM and optional pallet",async()=>{
 const {normalizeP113V5Offline}=await import("../lib/vinto/p111-offline.ts");
 const definition={groups:[],fields:P113_V5.fields.map((f,i)=>({key:f.key,value_type:f.kind,required:f.required,group_id:null,source:"manual",unit:null,display_order:i,options:[]}))};
 const raw={tipo_bobina:"9733",numero_bobina:"B",unidad_medida:"UN",saldo_inicial_um:"5,5",cantidad_jabas:"2"};
 assert.deepEqual(normalizeP113V5Offline(definition,raw,Object.keys(units),units),{...raw,saldo_inicial_um:"5.5",cantidad_jabas:2});
 assert.throws(()=>normalizeP113V5Offline(definition,{...raw,unidad_medida:"KG"},Object.keys(units),units));
 assert.throws(()=>normalizeP113V5Offline(definition,{...raw,cantidad_jabas:"0"},Object.keys(units),units));
 assert.throws(()=>normalizeP113V5Offline(definition,{...raw,saldo_inicial_kg:"5"},Object.keys(units),units));
});


test("P113 v6: production only, optional number and strict UM for consumption",async()=>{
    const {normalizeP113V5Offline}=await import("../lib/vinto/p111-offline.ts");
    const definition={groups:[],fields:P113_V6.fields.map((f,i)=>({key:f.key,value_type:f.kind,required:f.required,group_id:null,source:"manual",unit:null,display_order:i,options:[]}))};
    assert.equal(checkP113V6Unit({cantidad_jabas:"2"},units),null);
    assert.ok(checkP113V6Unit({ingreso_um:"0"},units));
    assert.ok(checkP113V6Unit({},units));
    assert.ok(P113_V6.createAttempt({cantidad_jabas:"2"},id,id,()=>id).ok);
    assert.deepEqual(normalizeP113V5Offline(definition,{cantidad_jabas:"2"},[],units,true,6),{cantidad_jabas:2});
    assert.throws(()=>normalizeP113V5Offline(definition,{ingreso_um:"0"},[],units,true,6));
    assert.equal(P113_V6.parseCapture(envelope("VINTO-P1-13",5,{tipo_bobina:"9733",numero_bobina:"B"})),null);
    assert.ok(P113_V6.parseCapture(envelope("VINTO-P1-13",6,{tipo_bobina:"9733",unidad_medida:"UN"})));
});
