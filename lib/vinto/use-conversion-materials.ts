"use client";
import { useEffect, useState } from "react";
import { requestJson } from "@/lib/vinto/central-http";
import { materialOptionsFor } from "@/lib/vinto/p1-11-v3";
import { unitsFor, type ConsumptionMaterial } from "@/lib/vinto/conversion-material-units";
import type { CaptureContext } from "@/lib/vinto/orders";
import { beginSessionOperation } from "@/lib/vinto/session-epoch";

type Result = { key:string; materials:ConsumptionMaterial[]; missing:string[]; error:boolean };
const isObject=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);

export function useConversionMaterials(context:CaptureContext, formCode:"VINTO-P1-11"|"VINTO-P1-13", online:boolean) {
    const version=context.formVersion ?? 4;
    const key=[context.assignmentId,context.machine,context.productCode,formCode,version].join(":");
    const [loaded,setLoaded]=useState<Result|null>(null);
    const [retry,setRetry]=useState(0);
    useEffect(()=>{
        if(version<5||!online)return;
        const controller=new AbortController();
        const live=beginSessionOperation();
        const path="/api/production/conversion-materials?assignment_id="+encodeURIComponent(context.assignmentId)+"&form_code="+encodeURIComponent(formCode);
        requestJson(path,{signal:controller.signal},value=>{
            if(!isObject(value)||value.assignment_id!==context.assignmentId||value.article_code!==context.productCode||
               value.machine_code!==context.machine||value.form_code!==formCode||value.form_version!==version||
               !Array.isArray(value.items)||!Array.isArray(value.missing_codes))return null;
            const items=value.items;
            if(items.some(m=>!isObject(m)||typeof m.code!=="string"||!m.code||typeof m.name!=="string"||!m.name||
                typeof m.unit!=="string"||!m.unit)||new Set(items.map(m=>m.code)).size!==items.length||
                value.missing_codes.some(m=>typeof m!=="string"))return null;
            return {materials:items as ConsumptionMaterial[],missing:value.missing_codes as string[]};
        }).then(result=>{
            if(controller.signal.aborted||!live())return;
            setLoaded(result.ok?{key,...result.data,error:false}:{key,materials:[],missing:[],error:true});
        }).catch(()=>{if(!controller.signal.aborted&&live())setLoaded({key,materials:[],missing:[],error:true});});
        return()=>controller.abort();
    },[key,version,context.assignmentId,context.productCode,context.machine,formCode,online,retry]);
    const current=loaded?.key===key?loaded:null;
    const materials:readonly ConsumptionMaterial[]=version<5?materialOptionsFor(context.productCode):current?.materials??[];
    return {version,materials,units:unitsFor(materials),missing:current?.missing??[],
        loading:version>=5&&!current,error:version>=5&&current?.error===true,
        refresh:()=>{setLoaded(null);setRetry(n=>n+1);}};
}
