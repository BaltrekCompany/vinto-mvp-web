export type P132Material={id:string;code:string;name:string;unit:string};
export type P132Context={assignment_id:string;machine_code:string;product_code:string;product_name:string;work_order:string;line:string;pv:string;shift:string;operating_date:string};
export type P132Data={context:P132Context;items:P132Material[]};
export type P132Prepared=P132Data&{ticket:string};
export type P132Row={flow:string;usage:string};
type Editable={notes:string;rows:Record<string,P132Row>};
export type P132Draft={p132_ticket:string;p132_values:string};
const obj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const P132_CODE="VINTO-P1-32";
export function parseP132Data(v:unknown):P132Data|null{
 if(!obj(v)||!obj(v.context)||!Array.isArray(v.items))return null;
 const c=v.context;
 for(const field of ["assignment_id","machine_code","product_code","product_name","work_order","line","pv","shift","operating_date"])
  if(typeof c[field]!=="string")return null;
 if(!uuid.test(String(c.assignment_id))||!["MP1","MP3"].includes(String(c.machine_code)))return null;
 if(!v.items.length||!v.items.every(r=>obj(r)&&typeof r.id==="string"&&uuid.test(r.id)&&typeof r.code==="string"&&typeof r.name==="string"&&typeof r.unit==="string"&&r.unit!==""))return null;
 if(new Set(v.items.map(r=>r.id)).size!==v.items.length)return null;
 return {context:c as unknown as P132Context,items:v.items as P132Material[]};
}
export function parseP132Prepared(v:unknown):P132Prepared|null{
 const data=parseP132Data(v);
 return data&&obj(v)&&typeof v.ticket==="string"&&v.ticket.length>0?{...data,ticket:v.ticket}:null;
}
export const initialP132Draft=(prep?:P132Prepared):P132Draft=>({p132_ticket:prep?.ticket??"",p132_values:JSON.stringify({notes:"",rows:{}})});
export function readP132Draft(draft:P132Draft):Editable{
 const parsed:unknown=JSON.parse(draft.p132_values);
 if(!obj(parsed)||typeof parsed.notes!=="string"||!obj(parsed.rows))throw Error("Borrador P1-32 inválido");
 for(const row of Object.values(parsed.rows))if(!obj(row)||typeof row.flow!=="string"||typeof row.usage!=="string")throw Error("Fila P1-32 inválida");
 return parsed as Editable;
}
export function buildP132Values(data:P132Data,draft:P132Draft){
 const edit=readP132Draft(draft);
 if(Object.keys(edit.rows).some(id=>!data.items.some(x=>x.id===id)))throw Error("Material fuera de receta");
 const decimal=/^\d+(?:\.\d{1,3})?$/;
 const detail=data.items.flatMap(chemical=>{
  const row=edit.rows[chemical.id];
  if(!row)return [];
  const flow=row.flow.trim().replace(",", "."), usage=row.usage.trim().replace(",", ".");
  if(!flow&&!usage)return [];
  if((flow&&(!decimal.test(flow)||flow.length>40))||!decimal.test(usage)||usage.length>40)throw Error("Completa el consumo de los materiales utilizados; caudal opcional, hasta tres decimales.");
  return [{quimico_id:chemical.id,codigo_de_insumo:chemical.code,insumo_quimico:chemical.name,
   unidad_medida:chemical.unit,consumo_turno_um:usage,...(flow?{caudal_ml_min:flow}:{})}];
 });
 if(detail.length<1||detail.length>40||edit.notes.trim().length>10000)throw Error("Registra entre 1 y 40 materiales utilizados.");
 return {...(edit.notes.trim()?{observaciones:edit.notes.trim()}:{}),_groups:{quimicos:detail}};
}
export function validateP132Offline(prep:P132Prepared,values:Readonly<Record<string,string|boolean>>){
 if(Object.keys(values).sort().join("|")!=="p132_ticket|p132_values"||values.p132_ticket!==prep.ticket||typeof values.p132_values!=="string")throw Error("Contexto P1-32 no coincide");
 buildP132Values(prep,{p132_ticket:prep.ticket,p132_values:values.p132_values});
}
