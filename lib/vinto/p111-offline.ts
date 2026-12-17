import {emptyP111V3Draft,normalizeP111V3Draft,type P111V3Draft} from "./p1-11-v3.ts";
import {normalizeConversionValues,type ConversionDefinition} from "./foff-conversion-form-schema.ts";
const obj=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==="object"&&!Array.isArray(x);
export function p111OfflineDraft(raw:Record<string,unknown>):P111V3Draft{
 const d=emptyP111V3Draft(()=>String(0));
 const groups=raw._groups;
 if(!obj(groups)||!Array.isArray(groups.bobinas)||groups.bobinas.length>3||Object.keys(groups).some(k=>k!=="bobinas")||Object.keys(raw).some(k=>k!=="_groups"&&k!=="observaciones"))throw Error("Borrador P1-11 no compatible");
 const rows=[...d.groups.bobinas];
 const validKeys=new Set(Object.keys(d.groups.bobinas[0].cells));
 for(let i=0;i<3;i++){
  const row=groups.bobinas[i]??{};
  if(!obj(row)||Object.entries(row).some(([k,v])=>!validKeys.has(k)||typeof v!=="string"))throw Error("Fila P1-11 no compatible");
  rows[i]={rowKey:String(i),cells:{...d.groups.bobinas[i].cells,...row} as Record<string,string>};
 }
 if(raw.observaciones!==undefined&&typeof raw.observaciones!=="string")throw Error("Observaciones inválidas");
 d.observaciones=typeof raw.observaciones==="string"?raw.observaciones:"";
 return {...d,groups:{bobinas:rows}};
}
export function normalizeP111Offline(definition:ConversionDefinition,raw:Record<string,unknown>,product:string,recipe:readonly string[]){
 const result=normalizeP111V3Draft(p111OfflineDraft(raw),product,recipe);
 if(!result.ok)throw Error(result.errors.map(e=>e.message).join(" "));
 return normalizeConversionValues(definition,result.values,recipe);
}
