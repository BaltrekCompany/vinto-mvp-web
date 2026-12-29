"use client";

import {useEffect,useState,useRef} from "react";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Textarea} from "@/components/ui/textarea";
import {requestJson} from "@/lib/vinto/central-http";
import {getDeviceKey} from "@/lib/vinto/device";
import { beginSessionOperation } from "@/lib/vinto/session-epoch";
import {P132_CODE,parseP132Data,initialP132Draft,readP132Draft,buildP132Values,type P132Prepared,type P132Data,type P132Row} from "@/lib/vinto/p132-machine";
import {useQualityOfflineDraftEditor,type QualityDraftPort} from "@/lib/vinto/use-quality-offline-draft-editor";
import type {QualityOfflineQueuePort} from "@/lib/vinto/quality-offline-queue-port";

type Offline={data:P132Prepared;draft:QualityDraftPort;queue:QualityOfflineQueuePort;formVersion:number;scopeSnapshotId:string;contextVersion:string};
type Props={machineCode:string;online:boolean;back:()=>void;onSubmitted:()=>void;onSessionLost:()=>void;offline?:Offline};
const path=(machine:string)=>`/api/quality/chemicals/machines/${encodeURIComponent(machine)}`;
const ack=(v:unknown)=>{
 if(!v||typeof v!=="object"||!("capture" in v)||!v.capture||typeof v.capture!=="object")return null;
 const c=v.capture as Record<string,unknown>;
 return typeof c.id==="string"&&typeof c.assignment_id==="string"?{id:c.id,assignmentId:c.assignment_id}:null;
};
export function QualityChemicalCapture(props:Props){
 const [data,setData]=useState<P132Data|null>(props.offline?.data??null);
 const [error,setError]=useState("");
 const sessionLost=useRef(props.onSessionLost);
 useEffect(()=>{sessionLost.current=props.onSessionLost;},[props.onSessionLost]);
 useEffect(()=>{
  if(props.offline||!props.online)return;
  const live=beginSessionOperation();let cancelled=false;
  void requestJson(path(props.machineCode),{signal:AbortSignal.timeout(10000)},parseP132Data).then(r=>{
   if(cancelled||!live())return;
   if(r.ok&&r.data.context.machine_code===props.machineCode)setData(r.data);
   else if(r.ok)setError("Contexto de máquina no coincide.");
   else if(r.status===401)sessionLost.current();
   else setError(r.status===409?"Se requiere una línea vigente en producción con receta válida.":"No se pudo obtener el formulario autorizado.");
  }).catch(()=>{if(!cancelled&&live())setError("No se pudo consultar el contexto.");});
  return()=>{cancelled=true;};
 },[props.machineCode,props.online,props.offline]);
 if(!data)return <main className="p-5"><Button onClick={props.back}>Volver</Button><p role="status" className="mt-4">{error||"Consultando la línea vigente y su receta…"}</p></main>;
 return <Editor key={data.context.assignment_id} {...props} data={data}/>;
}
type Payload={capture_id:string;assignment_id:string;form_code:string;device_key:string;values:ReturnType<typeof buildP132Values>};
function Editor({data,offline,online,back,onSubmitted,onSessionLost,machineCode}:Props&{data:P132Data}){
 const [draft,setDraft]=useState(()=>initialP132Draft(offline?.data));
 const [pending,setPending]=useState<Payload|null>(null);
 const [busy,setBusy]=useState(false);
 const [notice,setNotice]=useState("");
 const sending=useRef(false);
 const editor=useQualityOfflineDraftEditor(draft,setDraft,offline?.draft,!!offline,["p132_ticket","p132_values"]);
 let edit:ReturnType<typeof readP132Draft>|null=null;
 try{edit=readP132Draft(draft);}catch{/* fail closed */}
 const locked=busy||!!pending||editor.blocked||!edit||(!offline&&!online);
 const c=data.context;
 const update=(id:string,field:keyof P132Row,value:string)=>setDraft(before=>{
  const e=readP132Draft(before);
  return {...before,p132_values:JSON.stringify({...e,rows:{...e.rows,[id]:{flow:e.rows[id]?.flow??"",usage:e.rows[id]?.usage??"",[field]:value}}})};
 });
    async function send() {
        const live = beginSessionOperation();
        if (sending.current || (!offline && !online) || editor.blocked) return;
        sending.current = true;
        setBusy(true);
        setNotice("");
        try {
            const values = buildP132Values(data, draft);
            if (offline) {
                const flushed = await editor.flush(draft);
                if (!live()) return;
                if (!flushed) throw Error("No se pudo guardar el borrador cifrado.");
                await offline.queue({target:{kind:"machine",machineCode,formCode:P132_CODE},formVersion:offline.formVersion,scopeSnapshotId:offline.scopeSnapshotId,contextVersion:offline.contextVersion,values:draft});
                if (!live()) return;
                onSubmitted();
                return;
            }
            const payload = pending ?? {capture_id:crypto.randomUUID(),assignment_id:c.assignment_id,form_code:P132_CODE,device_key:getDeviceKey(),values};
            setPending(payload);
            const r = await requestJson(path(machineCode)+"/captures",{method:"POST",body:payload,signal:AbortSignal.timeout(20000)},ack);
            if (!live()) return;
            if (r.ok && r.data.id === payload.capture_id && r.data.assignmentId === c.assignment_id) {
                setPending(null);
                onSubmitted();
                return;
            }
            if (!r.ok && r.status === 401) {
                onSessionLost();
                return;
            }
            if (!r.ok && [403,404,409,422].includes(r.status)) {
                setPending(null);
                setNotice("El servidor rechazó la captura. Revisa la concesión, la línea vigente y el registro del turno.");
                return;
            }
            setNotice("Resultado incierto. Reintenta el mismo envío.");
        } catch (e) {
            if (!live()) return;
            setNotice(e instanceof Error ? e.message : "No se confirmó el registro; reintenta.");
        } finally {
            sending.current = false;
            setBusy(false);
        }
    }

 return <main className="min-h-screen bg-[#f1f4f3] px-3 py-5 text-slate-950">
 <section className="mx-auto max-w-5xl overflow-hidden rounded-xl border bg-white shadow-sm">
  <header className="bg-[#123f32] p-5 text-white"><Button variant="ghost" disabled={!!pending||busy||editor.saving} onClick={back}>Volver</Button><h1 className="mt-2 text-2xl font-extrabold">Consumo de químicos</h1><p className="text-sm">VINTO-P1-32 · {offline?"Offline":"Online"}</p></header>
  <div className="grid gap-3 bg-[#e7f7ef] p-5 text-sm sm:grid-cols-3 lg:grid-cols-5">{[["OT",c.work_order],["Línea / PV",c.line+" / "+c.pv],["Producto",c.product_code+" · "+c.product_name],["Máquina",c.machine_code],["Turno / fecha",c.shift+" · "+c.operating_date]].map(([k,v])=><div key={k}><p className="text-xs text-emerald-900">{k}</p><p className="font-semibold">{v}</p></div>)}</div>
  <div className="p-5 space-y-4">
   <p className="text-sm">Un registro por máquina, producto y turno. Registra solo los materiales utilizados, según su unidad de medida.</p>
   {offline&&<p role="status" className="text-sm">{editor.blocked?"Borrador no editable: "+editor.status:editor.saving?"Guardando borrador cifrado…":"Borrador cifrado listo"}</p>}
   <div className="max-h-[420px] overflow-auto rounded-lg border"><table className="w-full min-w-[740px] text-left text-sm"><thead className="sticky top-0 bg-[#123f32] text-white"><tr>{["Código","Insumo","Caudal (ml/min)","UM","Consumo turno UM"].map(k=><th className="p-3" key={k}>{k}</th>)}</tr></thead><tbody>{data.items.map(m=><tr key={m.id} className="border-b"><td className="p-3 font-semibold">{m.code}</td><td className="p-3">{m.name}</td><td className="p-2"><Input aria-label={"Caudal de "+m.name} inputMode="decimal" disabled={locked} value={edit?.rows[m.id]?.flow??""} onChange={e=>update(m.id,"flow",e.target.value)}/></td><td className="p-3">{m.unit}</td><td className="p-2"><Input aria-label={"Consumo de "+m.name} inputMode="decimal" disabled={locked} value={edit?.rows[m.id]?.usage??""} onChange={e=>update(m.id,"usage",e.target.value)}/></td></tr>)}</tbody></table></div>
   <label className="block text-sm font-semibold">Observaciones (opcional)<Textarea value={edit?.notes??""} disabled={locked} onChange={e=>{const value=e.target.value;setDraft(before=>({...before,p132_values:JSON.stringify({...readP132Draft(before),notes:value})}));}}/></label>
   {notice&&<p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm">{notice}</p>}
   <Button disabled={busy||editor.blocked||(!offline&&!online)||!edit} onClick={()=>void send()}>{offline?"Guardar captura pendiente de sincronización":pending?"Reintentar mismo envío":"Enviar registro"}</Button>
  </div>
 </section></main>;
}
