import {emptyP111V3Draft,normalizeP111V3Draft,type P111V3Draft} from "./p1-11-v3.ts";
import {normalizeConversionValues,type ConversionDefinition} from "./foff-conversion-form-schema.ts";
import {checkP113V6Unit} from "./p1-13-v3.ts";
import {hasMatchingUnit, type UnitMap} from "./conversion-material-units.ts";
const obj=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==="object"&&!Array.isArray(x);
export function p111OfflineDraft(raw:Record<string,unknown>,version=4):P111V3Draft{
 const d=emptyP111V3Draft(()=>String(0),version);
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
export function normalizeP111Offline(definition:ConversionDefinition,raw:Record<string,unknown>,product:string,recipe:readonly string[],version=4,units:UnitMap={}){
 const result=normalizeP111V3Draft(p111OfflineDraft(raw,version),product,recipe,version,units);
 if(!result.ok)throw Error(result.errors.map(e=>e.message).join(" "));
 return normalizeConversionValues(definition,result.values,recipe);
}


// P113 v5 uses the same signed material/UM policy and retains optional pallet.
export function normalizeP113V5Offline(definition:ConversionDefinition,raw:Record<string,unknown>,recipe:readonly string[],units:UnitMap,palletAvailable=true,version=5){
 if(version>=6){const issue=checkP113V6Unit(raw,units);if(issue)throw Error(issue);}
 else if(!hasMatchingUnit(raw as Record<string,string>,"tipo_bobina",units))throw Error("Selecciona un material con UM válida de la preparación.");
 const values={...raw};
 for(const key of ["saldo_inicial_um","ingreso_um","saldo_final_um"]){
  const value=values[key];
  if(typeof value==="string")values[key]=value.replace(",",".");
 }
 const jabas=values.cantidad_jabas;
 if(!palletAvailable&&jabas!==undefined&&jabas!==null&&jabas!=="")throw Error("Falta peso nominal autorizado: registra el consumo sin jabas.");
 if(jabas!==undefined&&jabas!==null&&jabas!==""&&(!/^\d{1,9}$/.test(String(jabas))||Number(jabas)<1))throw Error("Cantidad de jabas: debe ser un entero positivo.");
 return normalizeConversionValues(definition,values,recipe);
}
