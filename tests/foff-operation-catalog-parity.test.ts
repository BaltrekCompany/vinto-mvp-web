import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {parseBobinasDefinition,normalizeBobinasValues} from "../lib/vinto/foff-bobinas-form-schema.ts";
import {parseRebobinadoDefinition,normalizeRebobinadoValues} from "../lib/vinto/foff-rebobinado-form-schema.ts";
import {parseConversionDefinition,normalizeConversionValues} from "../lib/vinto/foff-conversion-form-schema.ts";
import {BOBINAS_OFFLINE_FORMS,bobinasLocalForms} from "../lib/vinto/foff-bobinas-local-navigation.ts";
import {REBOBINADO_OFFLINE_FORMS,rebobinadoLocalForms} from "../lib/vinto/foff-rebobinado-local-navigation.ts";
import {CONVERSION_OFFLINE_FORMS,conversionLocalForms} from "../lib/vinto/foff-conversion-local-navigation.ts";
import {offlineFormTitle} from "../lib/vinto/quality-offline-navigation.ts";

function seed(code:string){
  return JSON.parse(readFileSync(new URL("../backend/seed_data/forms/"+code+".json",import.meta.url),"utf8"));
}
type SeedField={key:string;label:string;value_type:string;source:string;required:boolean;unit:string|null;display_order:number;options?:{option_key:string}[]};
type SeedGroup={code:string;label:string;repeatable:boolean;display_order:number;min_rows:number;max_rows:number|null;fields:SeedField[]};
function definition(code:string){
  const form=seed(code) as {name:string;version_number:number;machines:string[];fields:SeedField[];groups:SeedGroup[]};
  const groups=form.groups.map((g,i)=>({id:"12345678-1234-1234-1234-"+String(i+1).padStart(12,"0"),
    code:g.code,label:g.label,repeatable:g.repeatable,display_order:g.display_order,min_rows:g.min_rows,max_rows:g.max_rows}));
  function field(f:SeedField,group_id:string|null){return {...f,group_id,options:(f.options??[]).map(o=>o.option_key)};}
  const fields=[...form.fields.map(f=>field(f,null)),...form.groups.flatMap((g,i)=>g.fields.map(f=>field(f,groups[i].id)))];
  return {form,raw:{name:form.name,fields,groups}};
}
const sectors=[
  {sector:"BOBINAS",codes:BOBINAS_OFFLINE_FORMS,parse:parseBobinasDefinition,normalize:normalizeBobinasValues,nav:bobinasLocalForms},
  {sector:"REBOBINADO",codes:REBOBINADO_OFFLINE_FORMS,parse:parseRebobinadoDefinition,normalize:normalizeRebobinadoValues,nav:rebobinadoLocalForms},
  {sector:"CONVERSION",codes:CONVERSION_OFFLINE_FORMS,parse:parseConversionDefinition,normalize:normalizeConversionValues,nav:conversionLocalForms},
] as const;
for(const adapter of sectors){
  for(const code of adapter.codes){
    test("published seed editor and navigation: "+code,()=>{
      const {form,raw}=definition(code);
      const parsed=adapter.parse(raw);
      assert.equal(parsed.name,form.name);
      assert.equal(parsed.fields.length,raw.fields.length);
      for(const f of parsed.fields)assert.equal(f.label,raw.fields.find(x=>x.key===f.key&&x.group_id===f.group_id)?.label);
      const sample=(f:typeof parsed.fields[number])=>{
        if(f.options.length)return f.options[0];
        if(f.key==="tipo_material"||f.key==="tipo_bobina")return "MAT-TEST";
        switch(f.value_type){case "decimal":return "0";case "integer":return "0";case "boolean":return false;
          case "date":return "2026-12-23";case "time":return "08:15";default:return "QA";}
      };
      const vals:Record<string,unknown>=Object.fromEntries(parsed.fields.filter(f=>!f.group_id).map(f=>[f.key,sample(f)]));
      if(parsed.groups.length)vals._groups=Object.fromEntries(parsed.groups.map(g=>[g.code,Array.from({length:g.min_rows},()=>Object.fromEntries(parsed.fields.filter(f=>f.group_id===g.id).map(f=>[f.key,sample(f)])))]));
      assert.ok(adapter.normalize(parsed,vals,["MAT-TEST"]));
      const offers=form.machines.map(machineCode=>({sectorCode:adapter.sector,machineCode,formCode:code,formVersion:form.version_number}));
      for(const row of offers)assert.deepEqual(adapter.nav(offers,row.machineCode),[row]);
      // Old signed packets may lack presentation metadata; do not invalidate them.
      const legacy=adapter.parse({fields:raw.fields.map(f=>Object.fromEntries(Object.entries(f).filter(([key])=>key!=="label"))),groups:raw.groups.map(g=>Object.fromEntries(Object.entries(g).filter(([key])=>key!=="label")))});
      assert.equal(legacy.name,undefined);
      assert.deepEqual(adapter.normalize(legacy,vals,["MAT-TEST"]),adapter.normalize(parsed,vals,["MAT-TEST"]));
    });
  }
  test(adapter.sector+" rejects blank required text and invalid date before queue",()=>{
    const raw={fields:[
      {key:"note",label:"Nota",value_type:"text",source:"manual",required:true,group_id:null,unit:null,display_order:1,options:[]},
      {key:"optional",value_type:"text",source:"manual",required:false,group_id:null,unit:null,display_order:2,options:[]},
      {key:"day",value_type:"date",source:"manual",required:false,group_id:null,unit:null,display_order:3,options:[]},
      {key:"decimal",value_type:"decimal",source:"manual",required:false,group_id:null,unit:null,display_order:4,options:[]},
    ],groups:[]};
    const parsed=adapter.parse(raw);
    assert.throws(()=>adapter.normalize(parsed,{note:"   "}));
    assert.throws(()=>adapter.normalize(parsed,{note:"ok",day:"2026-02-30"}));
    assert.throws(()=>adapter.normalize(parsed,{note:"ok",decimal:"1".repeat(41)}));
    assert.deepEqual(adapter.normalize(parsed,{note:" ok ",optional:" "}),{note:"ok"});
    assert.throws(()=>adapter.parse({...raw,fields:[{...raw.fields[0],label:123}]}));
  });
}
test("Quality fallback uses published name when offline",()=>{
  assert.equal(offlineFormTitle("VINTO-P1-19","MP1",[]),seed("VINTO-P1-19").name);
});
