/** OFFOP-01: server-published forms and current operational context only. */
import type {OperationSelection} from "./active-lines.ts";
import type {MachineExecution} from "./machine-execution.ts";
import {isStartedAssignment} from "./machine-execution.ts";
import {BOBINAS_OFFLINE_FORMS} from "./foff-bobinas-local-navigation.ts";
import {REBOBINADO_OFFLINE_FORMS} from "./foff-rebobinado-local-navigation.ts";
import {CONVERSION_OFFLINE_FORMS} from "./foff-conversion-local-navigation.ts";

export const OPERATION_SECTORS=["BOBINAS","REBOBINADO","CONVERSION"] as const;
export type OperationSector=typeof OPERATION_SECTORS[number];
export const OPERATION_NAMES={BOBINAS:"Bobinas",REBOBINADO:"Rebobinado",CONVERSION:"Conversión"} as const;
const allowed:Record<OperationSector,readonly string[]>={BOBINAS:BOBINAS_OFFLINE_FORMS,REBOBINADO:REBOBINADO_OFFLINE_FORMS,CONVERSION:CONVERSION_OFFLINE_FORMS};
export type OperationOffer={sectorCode:OperationSector;machineCode:string;machineName:string;formCode:string;formName:string;formVersion:number};
export type OperationTarget=OperationOffer&{assignmentId:string;workOrderId:string;lineId:string;articleCode:string;operatingDate:string;shiftCode:string};
const object=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==="object"&&!Array.isArray(v);
export function parseOperationOffers(value:unknown):OperationOffer[]|null{
  if(!object(value)||value.captureEnabled!==false||!Array.isArray(value.offers))return null;
  const result=new Map<string,OperationOffer>();
  for(const r of value.offers){
    if(!object(r)||typeof r.sectorCode!=="string"||!OPERATION_SECTORS.includes(r.sectorCode as OperationSector)||
      typeof r.machineCode!=="string"||!/^[A-Za-z0-9_.-]{1,48}$/.test(r.machineCode)||
      typeof r.machineName!=="string"||typeof r.formCode!=="string"||typeof r.formName!=="string"||
      typeof r.formVersion!=="number"||!Number.isSafeInteger(r.formVersion)||r.formVersion<1)return null;
    const offer=r as OperationOffer;
    const id=[offer.sectorCode,offer.machineCode,offer.formCode].join("|");
    const previous=result.get(id);
    if(previous&&previous.formVersion!==offer.formVersion)return null;
    result.set(id,offer);
  }
  return [...result.values()];
}
export const supportsOperationOffer=(offer:OperationOffer)=>allowed[offer.sectorCode].includes(offer.formCode)&&
  (offer.formCode!=="VINTO-MP3-01"||offer.machineCode==="MP3");
export function planMachine(offers:readonly OperationOffer[],selection:OperationSelection,execution:MachineExecution):
  {targets:OperationTarget[];issue?:string}{
  if(!offers.length)return {targets:[]};
  const machine=offers[0].machineCode;
  const candidates=selection.kind==="single"
    ? (selection.active.assignment?[{assignment:selection.active.assignment,stale:selection.active.stale}]:[])
    : selection.lines.items;
  const eligible=candidates.filter(({assignment:a,stale})=>stale===false&&a.status==="active"&&
    a.machine.code===machine&&isStartedAssignment(execution,a.id));
  if(eligible.length!==1)return {targets:[],issue:eligible.length>1?
    "Varias líneas vigentes; selecciona explícitamente la línea en Ejecución.":"Sin línea vigente iniciada por Supervisión."};
  const a=eligible[0].assignment;
  const supported=offers.filter(o=>o.machineCode===machine&&supportsOperationOffer(o));
  return {targets:supported.map(o=>({...o,assignmentId:a.id,workOrderId:a.work_order.id,lineId:a.line.id,
    articleCode:a.line.article.code,operatingDate:a.operating_date,shiftCode:a.shift.code})),
    ...(supported.length!==offers.length?{issue:"Hay formularios publicados todavía no soportados sin conexión."}:{})};
}
export function operationTargetKey(value:{sectorCode:string;machineCode:string;assignmentId:string;formCode:string;formVersion:number}):string{
  return [value.sectorCode,value.machineCode,value.assignmentId,value.formCode,value.formVersion].join("|");
}
export function matchingOperationContext(detail:{article:string;date:string;shift:string;order:string;line:string},target:OperationTarget):boolean{
  return detail.article===target.articleCode&&detail.date===target.operatingDate&&detail.shift===target.shiftCode&&
    detail.order===target.workOrderId&&detail.line===target.lineId;
}
