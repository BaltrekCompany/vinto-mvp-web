"use client";

import {useEffect,useRef,useState} from "react";
import {Button} from "@/components/ui/button";
import {getDeviceKey} from "@/lib/vinto/device";
import {LOCAL_PASSPHRASE_MIN,LOCAL_PASSPHRASE_MAX} from "@/lib/vinto/offline-vault";
import {listOperationOwners,openOperationAccess,syncOperationQueue,type OperationAccessResult} from "@/lib/vinto/foff-operation-access";
import {OPERATION_NAMES,OPERATION_SECTORS,type OperationSector} from "@/lib/vinto/foff-operation-plan";
import {BobinasOfflineWorkspace} from "@/components/vinto/foff-bobinas-workspace";
import {RebobinadoOfflineWorkspace} from "@/components/vinto/foff-rebobinado-workspace";
import {ConversionOfflineWorkspace} from "@/components/vinto/foff-conversion-workspace";

type Props={online:boolean;onExit:()=>void;currentUserId?:string};
export function OperationOfflineWorkspace({online,onExit,currentUserId}:Props){
  const [owners,setOwners]=useState<{id:string;name:string}[]>([]);
  const [ownerChoice,setOwnerChoice]=useState("");
  const [passphrase,setPassphrase]=useState("");
  const [result,setResult]=useState<OperationAccessResult|null>(null);
  const [sector,setSector]=useState<OperationSector|"PENDING">("BOBINAS");
  const [busy,setBusy]=useState(false);
  const [progress,setProgress]=useState("");
  const [message,setMessage]=useState("");
  const [ownerIssues,setOwnerIssues]=useState<string[]>([]);
  const [loading,setLoading]=useState(true);
  const running=useRef<AbortController|null>(null);
  const ownerId=currentUserId?.toLowerCase()||(owners.find(o=>o.id===ownerChoice)??(owners.length===1?owners[0]:null))?.id;
  useEffect(()=>{
    let live=true;
    listOperationOwners(getDeviceKey().toLowerCase()).then(r=>{
      if(live){setOwners(r.owners);setOwnerIssues(r.issues);setLoading(false);}
    }).catch(()=>{if(live){setOwnerIssues(["No se pudo leer el almacenamiento local."]);setLoading(false);}});
    return()=>{live=false;running.current?.abort();running.current=null;};
  },[currentUserId]);
  const unlock=async()=>{
    if(!ownerId||busy||running.current||passphrase.length<LOCAL_PASSPHRASE_MIN||passphrase.length>LOCAL_PASSPHRASE_MAX)return;
    const controller=new AbortController();running.current=controller;
    const localPassphrase=passphrase;setPassphrase("");setBusy(true);setMessage("");setResult(null);
    try{
      const unlocked=await openOperationAccess({identity:{ownerId,deviceKey:getDeviceKey().toLowerCase()},
        passphrase:localPassphrase,prepareOnline:online&&Boolean(currentUserId),signal:controller.signal,
        progress:label=>{if(!controller.signal.aborted)setProgress(label);}});
      if(controller.signal.aborted)return;
      setResult(unlocked);
      setSector(OPERATION_SECTORS.find(s=>unlocked.sectors[s]?.preparations.length)||
        "PENDING");
    }catch(e){if(!controller.signal.aborted)setMessage(e instanceof Error?e.message:"No se pudo abrir el front offline.");}
    finally{if(!controller.signal.aborted){running.current=null;setBusy(false);setProgress("");}}
  };
  const synchronize=async()=>{
    if(!result||!online||busy||running.current)return;
    const controller=new AbortController();running.current=controller;
    setBusy(true);setMessage("");
    try{
      const updated={...result.sectors};
      for(const s of OPERATION_SECTORS){
        const access=updated[s];if(!access)continue;
        setProgress("Sincronizando "+OPERATION_NAMES[s]+"…");
        try{updated[s]=await syncOperationQueue(s,access,controller.signal);}
        catch{controller.signal.throwIfAborted();setMessage("Algunos pendientes no pudieron consultarse; permanecen almacenados.");}
      }
      if(!controller.signal.aborted)setResult({...result,sectors:updated});
    }catch{if(!controller.signal.aborted)setMessage("No se pudo completar la sincronización. Se conservan los pendientes.");}
    finally{if(!controller.signal.aborted){running.current=null;setBusy(false);setProgress("");}}
  };
  const ready=result?Object.values(result.sectors).reduce((n,a)=>n+a.preparations.length,0):0;
  const access=sector!=="PENDING"?result?.sectors[sector]:undefined;
  return <main className="min-h-screen w-full bg-[#f3f6f4] px-4 py-6 text-slate-950 md:px-8" data-foff-operation="workspace">
    <div className="mx-auto max-w-5xl space-y-5">
    <header className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-[#123f32] p-5 text-white shadow-sm md:p-6">
      <div><p className="text-xs font-semibold uppercase tracking-widest text-emerald-200">VINTO · Producción digital</p>
        <h2 className="mt-1 text-2xl font-bold">Front operativo · Offline</h2></div>
      <Button variant="outline" className="bg-white text-[#123f32]" onClick={()=>{running.current?.abort();setPassphrase("");setResult(null);onExit();}}>Volver</Button>
    </header>
    {!result?<section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <h3 className="font-semibold">Clave local de Operación</h3>
      <p className="text-sm text-slate-700">{online&&currentUserId?
        "Se descargarán automáticamente los formularios autorizados de Bobinas, Rebobinado y Conversión para las líneas vigentes. Usa la misma clave local de tus perfiles anteriores.":
        "Abre los formularios previamente preparados. Para descargar una nueva OT o turno, inicia sesión con conexión."}</p>
      {!currentUserId&&<label className="block text-sm font-medium">Perfil de este dispositivo
        <select aria-label="Perfil de este dispositivo" className="mt-1 block w-full rounded-md border p-2" value={ownerId??""} disabled={busy||loading}
          onChange={e=>setOwnerChoice(e.target.value)}>
          <option value="">Seleccionar perfil</option>{owners.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}
        </select></label>}
      <form className="space-y-3" onSubmit={e=>{e.preventDefault();void unlock();}}>
        <input aria-label="Clave local de Operación" type="password" autoComplete="off" minLength={LOCAL_PASSPHRASE_MIN} maxLength={LOCAL_PASSPHRASE_MAX}
          className="block w-full rounded-md border border-slate-300 p-2" value={passphrase} disabled={busy||loading} onChange={e=>setPassphrase(e.target.value)}/>
        <Button type="submit" disabled={busy||loading||!ownerId||passphrase.length<LOCAL_PASSPHRASE_MIN}>
          {online&&currentUserId?"Preparar y entrar al offline":"Desbloquear y entrar al offline"}</Button>
      </form>
      {ownerIssues.map(issue=><p key={issue} role="status" className="text-sm text-amber-900">{issue}</p>)}
    </section>:<>
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h3 className="font-semibold">{ready} formularios preparados{result.targetCount!==null?` de ${result.targetCount} autorizados para líneas vigentes`:" en este dispositivo"}</h3>
        {result.issues.length>0&&<div role="status" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-semibold">Observaciones de preparación</p>
          <ul className="mt-2 list-disc pl-5">{result.issues.map(issue=><li key={issue}>{issue}</li>)}</ul></div>}
        <nav aria-label="Módulos operativos" className="flex flex-wrap gap-2">
          {OPERATION_SECTORS.map(s=><Button key={s} type="button" variant={sector===s?"default":"outline"} disabled={busy||!result.sectors[s]} onClick={()=>setSector(s)}>
            {OPERATION_NAMES[s]} ({result.sectors[s]?.preparations.length??0})</Button>)}
          <Button type="button" disabled={busy} variant={sector==="PENDING"?"default":"outline"} onClick={()=>setSector("PENDING")}>Pendientes</Button>
        </nav>
        <Button variant="outline" disabled={busy} onClick={()=>{setResult(null);setPassphrase("");setMessage("");}}>
          Actualizar preparación / desbloquear otro perfil</Button>
      </section>
      {access&&sector==="BOBINAS"&&<BobinasOfflineWorkspace online={online} access={access}/>}
      {access&&sector==="REBOBINADO"&&<RebobinadoOfflineWorkspace online={online} access={access}/>}
      {access&&sector==="CONVERSION"&&<ConversionOfflineWorkspace online={online} access={access}/>}
      {sector==="PENDING"&&<section className="space-y-3 rounded-2xl border bg-white p-5">
        <h3 className="font-semibold">Capturas pendientes de los perfiles desbloqueados</h3>
        <p className="text-sm">Los pendientes de turnos anteriores se conservan. La sincronización requiere la sesión del autor original; los casos en revisión no se reenvían automáticamente.</p>
        {OPERATION_SECTORS.map(s=>{const a=result.sectors[s];return <p key={s} className="text-sm">{OPERATION_NAMES[s]}: {a?`${a.queued} pendientes · ${a.review} en revisión o requieren atención`:"Perfil no desbloqueado"}</p>;})}
        <Button disabled={busy||!online} onClick={()=>void synchronize()}>Sincronizar pendientes</Button>
      </section>}
    </>}
    {busy&&<p role="status" className="rounded-xl border bg-white p-3 text-sm">{progress||"Procesando…"}</p>}
    {!online&&<p className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm">Sin Internet: los borradores permanecen cifrados. Inicia sesión online para sincronizar.</p>}
    {message&&<p role="status" className="text-sm text-amber-900">{message}</p>}
    </div>
  </main>;
}
