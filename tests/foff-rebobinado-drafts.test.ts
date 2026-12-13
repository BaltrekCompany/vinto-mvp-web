import test from "node:test";
import assert from "node:assert/strict";
import {parseRebobinadoDefinition,emptyRebobinadoValues,normalizeRebobinadoValues}
  from "../lib/vinto/foff-rebobinado-form-schema.ts";
import {REBOBINADO_DRAFT_DB,loadRebobinadoDraft,saveRebobinadoDraft}
  from "../lib/vinto/foff-rebobinado-draft-store.ts";

const identity={ownerId:"11111111-1111-4111-8111-111111111111",
  deviceKey:"22222222-2222-4222-8222-222222222222"};
const groupId="33333333-3333-4333-8333-333333333333";
const f=(key:string,kind:string,required:boolean,group:string|null=null)=>({
  key,value_type:kind,source:"manual",required,group_id:group,unit:null,
  display_order:1,options:[],
});
const definition=()=>{
  return parseRebobinadoDefinition({
    fields:[f("peso_kg","decimal",true),f("cantidad_jabas","integer",false),
      f("numero_bobina","text",true,groupId)],
    groups:[{id:groupId,code:"bobinas",repeatable:true,min_rows:1,max_rows:5,display_order:1}],
  });
};
test("FOFF-03 encrypted drafts stay separate from Quality",()=>{
  assert.notEqual(REBOBINADO_DRAFT_DB,"vinto-off048-operational-v1");
  assert.notEqual(REBOBINADO_DRAFT_DB,"vinto-quality-offline-preparations-v1");
});
test("FOFF-03 no plaintext fallback when IndexedDB is absent",async()=>{
  await assert.rejects(loadRebobinadoDraft(identity,groupId),/foff_rebobinado_draft_unavailable/);
});
test("FOFF-03 server-published repeated groups and numeric values normalize",()=>{
  const d=definition();
  assert.deepEqual(emptyRebobinadoValues(d),{_groups:{bobinas:[]}});
  assert.deepEqual(normalizeRebobinadoValues(d,{
    peso_kg:"1.75",cantidad_jabas:"3",_groups:{bobinas:[{numero_bobina:"BOB-2"}]},
  }),{peso_kg:"1.75",cantidad_jabas:3,_groups:{bobinas:[{numero_bobina:"BOB-2"}]}});
});
test("FOFF-03 missing required fields and unknown values fail closed",()=>{
  const d=definition();
  assert.throws(()=>normalizeRebobinadoValues(d,{_groups:{bobinas:[]}}));
  assert.throws(()=>normalizeRebobinadoValues(d,{peso_kg:"1",extra:"untrusted",
    _groups:{bobinas:[{numero_bobina:"B"}]}}));
  assert.throws(()=>normalizeRebobinadoValues(d,{peso_kg:"NaN",_groups:{bobinas:[{numero_bobina:"B"}]}}));
});
test("FOFF-03 unsupported calculated fields cannot become editable",()=>{
  assert.throws(()=>parseRebobinadoDefinition({
    fields:[{...f("total","decimal",true),source:"calculated"}],groups:[],
  }));
});
test("FOFF-03 refuses invalid capture id before opening any storage",async()=>{
  await assert.rejects(saveRebobinadoDraft({
    identity,key:{} as CryptoKey,preparationId:groupId,assignmentId:groupId,
    machineCode:"GAMBINI",formCode:"VINTO-P1-07",formVersion:4,
    captureId:"invalid",expectedRevision:0,values:{},
  }),/foff_rebobinado_draft_invalid/);
});

test("FOFF-03 P1-11 recipe is constrained to signed article materials",()=>{
  const d=definition();
  const raw={peso_kg:"1.0",_groups:{bobinas:[{numero_bobina:"B01"}]}};
  assert.deepEqual(normalizeRebobinadoValues(d,raw,["PAPEL"]),{
    peso_kg:"1.0",_groups:{bobinas:[{numero_bobina:"B01"}]},
  });
  const withType=parseRebobinadoDefinition({
    fields:[f("tipo_material","text",true,groupId)],
    groups:[{id:groupId,code:"bobinas",repeatable:true,min_rows:1,max_rows:3,display_order:1}],
  });
  assert.throws(()=>normalizeRebobinadoValues(withType,{
    _groups:{bobinas:[{tipo_material:"FUERA_DE_RECETA"}]},
  },["PAPEL"]),/foff_rebobinado_recipe_mismatch/);
  assert.deepEqual(normalizeRebobinadoValues(withType,{
    _groups:{bobinas:[{tipo_material:"PAPEL"}]},
  },["PAPEL"]),{_groups:{bobinas:[{tipo_material:"PAPEL"}]}});
});
