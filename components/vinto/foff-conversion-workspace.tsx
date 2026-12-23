"use client";

/** FOFF-03: offline recovery and dynamic Conversion form editor.
 * This screen never forges operational context: every editable field comes
 * from a locally encrypted, signed, server-published reference package.
 * Local passphrase is not a backend login and cannot grant a server write.
 */
import {useCallback,useEffect,useRef,useState} from "react";
import {Button} from "@/components/ui/button";
import {getDeviceKey} from "@/lib/vinto/device";
import {activeSignedPreparations,type ActivePreparationDetail} from "@/lib/vinto/foff-active-preparations";
import {P111RecipeRows} from "@/components/vinto/p111-recipe-rows";
import {materialSelection,readUnitMap,unitOf,consumptionDisplay} from "@/lib/vinto/conversion-material-units";
import {p111OfflineDraft,normalizeP111Offline,normalizeP113V5Offline} from "@/lib/vinto/p111-offline";
import {materialOptionsFor} from "@/lib/vinto/p1-11-v3";
import {unlockLocalVault,type OfflineVaultIdentity} from "@/lib/vinto/offline-vault";
import {listConversionOfflineProfiles,type ConversionOfflineProfile} from "@/lib/vinto/foff-conversion-profile";
import {listProductionPreparations,readProductionPreparation,type ProductionPreparationRecord}
  from "@/lib/vinto/foff-production-preparation-store";
import {verifyConversionPreparation,verifyConversionReferencePackage,
  type VerifiedConversionPreparation} from "@/lib/vinto/foff-conversion-preparation-verify";
import {verifyConversionCaptureAuthority,type VerifiedConversionCapture}
  from "@/lib/vinto/foff-conversion-capture-authority-verify";
import {parseConversionDefinition,emptyConversionValues,normalizeConversionValues,
  type ConversionDefinition,type ConversionField}
  from "@/lib/vinto/foff-conversion-form-schema";
import {loadConversionDraft,readConversionDraft,saveConversionDraft,resetConversionDraft,
  type ConversionDraftRow} from "@/lib/vinto/foff-conversion-draft-store";
import {enqueueConversionCapture,listConversionQueue,readConversionQueuePayload,discardRejectedConversionCapture,type ConversionQueueRow}
  from "@/lib/vinto/foff-conversion-local-queue";
import {syncConversionPending} from "@/lib/vinto/foff-conversion-sync";
import {conversionLocalMachines,conversionLocalForms} from "@/lib/vinto/foff-conversion-local-navigation";
import {RebobinadoOfflineWorkspace} from "@/components/vinto/foff-rebobinado-workspace";
import {BobinasOfflineWorkspace} from "@/components/vinto/foff-bobinas-workspace";

type R=Record<string,unknown>;
const object=(v:unknown):v is R=>Boolean(v&&typeof v==="object"&&!Array.isArray(v));
const errorText=(e:unknown)=>e instanceof Error?e.message:"Error inesperado";
const title=(value:string)=>value.replace(/_/g," ").replace(/\b\w/g,v=>v.toUpperCase());
type OpenForm=Readonly<{
  row:ProductionPreparationRecord;key:CryptoKey;identity:OfflineVaultIdentity;
  workOrderId:string;lineId:string;articleCode:string;operatingDate:string;shiftCode:string;
  preparation:VerifiedConversionPreparation;capture:VerifiedConversionCapture;
  definition:ConversionDefinition;references:R;envelope:R;authority:R;
}>;
type Props=Readonly<{online:boolean;onExit:()=>void;currentUserId?:string|null}>;

function Field({field,value,onChange,disabled=false,options,optionLabels}:{
  field:ConversionField;value:unknown;onChange:(value:string)=>void;disabled?:boolean;options?:readonly string[];
  optionLabels?:Readonly<Record<string,string>>;
}){
  const label=`${title(field.key)}${field.required?" *":""}${field.unit?" ("+field.unit+")":""}`;
  const common={className:"mt-1 w-full rounded border border-slate-300 bg-white p-2 text-slate-900",
    value:value===undefined||value===null?"":String(value),disabled,onChange:(e:React.ChangeEvent<HTMLInputElement>)=>onChange(e.target.value)};
  return <label className="block text-sm font-medium text-slate-800">{label}
    {(options!==undefined||field.options.length>0)
      ? <select disabled={disabled} className={common.className} value={common.value}
          onChange={e=>onChange(e.target.value)}>
          <option value="">Seleccionar…</option>
          {(options??field.options).map(option=><option key={option} value={option}>{optionLabels?.[option]?`${option} — ${optionLabels[option]}`:option}</option>)}
        </select>
      : field.value_type==="textarea"
        ? <textarea disabled={disabled} className={common.className} rows={3} value={common.value}
            onChange={e=>onChange(e.target.value)} />
      : field.value_type==="boolean"
        ? <select disabled={disabled} className={common.className} value={common.value}
            onChange={e=>onChange(e.target.value)}>
            <option value="">Seleccionar…</option>
            <option value="true">Sí</option><option value="false">No</option>
          </select>
        : <input {...common} type={field.value_type==="date"?"date":
          field.value_type==="time"?"time":"text"}
          inputMode={field.value_type==="decimal"?"decimal":
            field.value_type==="integer"?"numeric":"text"} />}
  </label>;
}

function EditForm({opened,online}:Readonly<{opened:OpenForm;online:boolean}>){
  const {row,identity,key,definition,preparation,capture,references,envelope,authority}=opened;
  const [draft,setDraft]=useState<R>(()=>emptyConversionValues(definition));
  const [revision,setRevision]=useState(0);
  const [captureId,setCaptureId]=useState(()=>crypto.randomUUID());
  const [initializing,setInitializing]=useState(true);
  const [dirty,setDirty]=useState(false);
  const [message,setMessage]=useState("");
  const [saving,setSaving]=useState(false);
  const [queue,setQueue]=useState<ConversionQueueRow[]>([]);
  const revisionRef=useRef(0);
  const savedRef=useRef<ConversionDraftRow|null>(null);
  const mutex=useRef<Promise<unknown>>(Promise.resolve());
  const valuesRef=useRef<R>(draft);
  // One automatic attempt per pending capture after reconnect; ambiguous ACKs
  // remain queued, never falsely marked as synchronized.
  const autoSyncAttempted=useRef<Set<string>>(new Set());
  const reloadQueue=useCallback(async()=>{
    setQueue(await listConversionQueue(identity));
  },[identity]);
  useEffect(()=>{
    let cancelled=false;
    (async()=>{
      const saved=await loadConversionDraft(identity,row.id);
      const data=saved?await readConversionDraft(identity,key,saved):emptyConversionValues(definition);
      if(cancelled)return;
      if(saved){savedRef.current=saved;revisionRef.current=saved.revision;
        setRevision(saved.revision);setCaptureId(saved.captureId);}
      valuesRef.current=data;setDraft(data);setInitializing(false);
      await reloadQueue();
    })().catch(e=>{if(!cancelled){setMessage("No se pudo abrir el borrador cifrado: "+errorText(e));}});
    return()=>{cancelled=true;};
  },[identity,key,row.id,definition,reloadQueue]);

  const update=(next:R)=>{
    valuesRef.current=next;setDraft(next);setDirty(true);setMessage("");
  };
  const save=useCallback(async(values:R)=>{
    const op=mutex.current.then(async()=>{
      const prior=savedRef.current;
      const saved=await saveConversionDraft({
        identity,key,preparationId:row.id,assignmentId:row.assignmentId,
        machineCode:row.machineCode,formCode:row.formCode,formVersion:row.formVersion,
        captureId,expectedRevision:prior?.revision??0,values,
      });
      savedRef.current=saved;revisionRef.current=saved.revision;
      setRevision(saved.revision);
      return saved;
    });
    mutex.current=op.catch(()=>undefined);
    return op;
  },[identity,key,row.id,row.assignmentId,row.machineCode,row.formCode,row.formVersion,captureId]);
  useEffect(()=>{
    if(!dirty||initializing)return;
    const timer=setTimeout(()=>{
      setSaving(true);
      const latest=valuesRef.current;
      void save(latest).then(()=>{
        if(valuesRef.current===latest){setDirty(false);setMessage("Borrador cifrado guardado.");}
      }).catch(e=>setMessage("Autoguardado detenido: "+errorText(e)))
        .finally(()=>setSaving(false));
    },700);
    return()=>clearTimeout(timer);
  },[draft,dirty,initializing,save]);

  const groupValues=object(draft._groups)?draft._groups:{};
  const editGroup=(code:string,rows:unknown[])=>update({...draft,_groups:{...groupValues,[code]:rows}});
  const queueCurrent=async()=>{
    if(initializing||saving)return;
    try{
      // Historical envelopes remain cryptographically verifiable after expiry.
      // The backend will accept an expired submission as a durable 202 review,
      // never as an operational capture. Client clock is not shift authority.
      const normalized=p111Special?normalizeP111Offline(definition,valuesRef.current,opened.articleCode,recipe,row.formVersion,signedUnits):p113V5?normalizeP113V5Offline(definition,valuesRef.current,recipe,signedUnits,palletAvailable,row.formVersion):normalizeConversionValues(definition,valuesRef.current,recipe);
      await save(valuesRef.current);
      await enqueueConversionCapture({
        identity,key,captureId,preparation,captureAuthority:capture,
        formCode:row.formCode,formVersion:row.formVersion,machineCode:row.machineCode,
        assignmentId:row.assignmentId,values:normalized,
        preparationEnvelope:envelope,authorityEnvelope:authority,referencePackage:references,
      });
      setDirty(false);setMessage("Captura cifrada puesta en cola. Pendiente de confirmación del servidor.");
      await reloadQueue();
    }catch(e){setMessage("No se pudo poner en cola: "+errorText(e));}
  };
  const sync=async(item:ConversionQueueRow)=>{
    if(!online){setMessage("Sin Internet: la cola permanece cifrada en este dispositivo.");return;}
    setSaving(true);
    try{
      const result=await syncConversionPending(identity,key,item);
      setMessage(result.message);await reloadQueue();
    }catch(e){setMessage("No hay confirmación: "+errorText(e));}
    finally{setSaving(false);}
  };
  useEffect(()=>{
    if(!online){autoSyncAttempted.current.clear();return;}
    const next=queue.find(item=>item.state==="queued"&&!autoSyncAttempted.current.has(item.captureId));
    if(!next)return;
    autoSyncAttempted.current.add(next.captureId);
    let active=true;
    void syncConversionPending(identity,key,next).then(result=>{
      if(active){setMessage(result.message);void reloadQueue().catch(error=>setMessage(errorText(error)));}
    }).catch(error=>{
      if(active)setMessage("Sin confirmación: "+errorText(error));
    });
    return()=>{active=false;};
  },[online,queue,identity,key,reloadQueue]);
  const pending=queue.filter(item=>item.scopeSnapshotId===row.scopeSnapshotId&&item.formCode===row.formCode);
  // Present exactly the names used by the online recipe, but only for codes
  // explicitly included in this signed article-specific offline bundle.
  const recipeLabels=Object.fromEntries(materialOptionsFor(opened.articleCode).map(item=>[item.code,item.name]));
  const signedLabels:Readonly<Record<string,string>>=object(references.references)&&object(references.references.recipe_material_labels)
    ?Object.fromEntries(Object.entries(references.references.recipe_material_labels).filter((entry):entry is [string,string]=>typeof entry[1]==="string")):{};
  const materialLabels:Readonly<Record<string,string>>={...recipeLabels,...signedLabels};
  const signedUnits=readUnitMap(object(references.references)?references.references.recipe_material_units:null);
  const rawRecipe=object(references.references)&&Array.isArray(references.references.recipe_material_codes)?
    references.references.recipe_material_codes.filter((x:unknown):x is string=>typeof x==="string"):[];

  const unitAware=(row.formCode==="VINTO-P1-11"||row.formCode==="VINTO-P1-13")&&row.formVersion>=5;
  const recipe=unitAware?rawRecipe.filter(code=>!!unitOf(signedUnits,code)):rawRecipe;
  const p111Special=row.formCode==="VINTO-P1-11"&&row.formVersion>=4;
  const p113V5=row.formCode==="VINTO-P1-13"&&row.formVersion>=5;
  const palletAvailable=object(references.references)&&object(references.references.pallet)&&typeof references.references.pallet.nominal_weight_kg==="string";
  let p111Draft:ReturnType<typeof p111OfflineDraft>|null=null;
  if(p111Special){try{p111Draft=p111OfflineDraft(draft,row.formVersion);}catch{/* do not replace incompatible saved draft */}}
  const alreadyQueued=pending.some(x=>x.captureId===captureId);
  const newCapture=async()=>{
    if(!alreadyQueued||saving||dirty)return;
    setSaving(true);
    try{
      const previous=savedRef.current;
      if(!previous||previous.captureId!==captureId)
        throw new Error("foff_conversion_draft_conflict");
      await resetConversionDraft(identity,previous);
      const empty=emptyConversionValues(definition);
      savedRef.current=null;revisionRef.current=0;setRevision(0);
      setCaptureId(crypto.randomUUID());valuesRef.current=empty;setDraft(empty);
      setDirty(false);
      setMessage("Nueva captura lista bajo la misma preparación firmada.");
    }catch(e){setMessage("No se pudo iniciar otra captura: "+errorText(e));}
    finally{setSaving(false);}
  };
  const handleRejected=async(item:ConversionQueueRow,mode:"edit"|"discard")=>{
    if(item.state!=="needs_attention"||saving||initializing)return;
    if(mode==="edit"&&(dirty||(savedRef.current&&savedRef.current.captureId!==item.captureId))){
      setMessage("Existe otro borrador de este formulario. Consérvalo y termina su captura antes de recuperar la rechazada.");
      return;
    }
    if(!window.confirm(mode==="discard"?
      "Descartar la copia local rechazada? Esta acción no puede deshacerse.":
      "Editar la captura rechazada como una NUEVA captura con otro identificador?"))return;
    setSaving(true);
    try{
      if(mode==="edit"){
        const values=await readConversionQueuePayload(identity,key,item);
        if(item.scopeSnapshotId!==row.scopeSnapshotId||item.formCode!==row.formCode||item.formVersion!==row.formVersion)
          throw new Error("foff_conversion_queue_scope");
        const previous=savedRef.current;
        if(previous){
          if(previous.captureId!==item.captureId)throw new Error("No se puede sobrescribir otro borrador.");
          await resetConversionDraft(identity,previous);
        }
        const freshId=crypto.randomUUID();
        const saved=await saveConversionDraft({
          identity,key,preparationId:row.id,assignmentId:row.assignmentId,
          machineCode:row.machineCode,formCode:row.formCode,formVersion:row.formVersion,
          captureId:freshId,expectedRevision:0,values:values.values,
        });
        savedRef.current=saved;revisionRef.current=saved.revision;
        valuesRef.current=values.values;setDraft(values.values);
        setCaptureId(freshId);setRevision(saved.revision);setDirty(false);
      }
      await discardRejectedConversionCapture(identity,item.captureId,item.payloadSha256);
      await reloadQueue();
      setMessage(mode==="edit"?
        "Captura rechazada recuperada como borrador nuevo; revisa los valores antes de enviarlos.":
        "Copia local rechazada descartada explícitamente.");
    }catch(e){setMessage("No se completó la operación: "+errorText(e));}
    finally{setSaving(false);}
  };
  const setSimple=(field:string,value:string)=>update(p113V5&&field==="tipo_bobina"?materialSelection(draft as Record<string,string>,field,value,signedUnits,row.formVersion):{...draft,[field]:value});
  return <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 text-slate-900" data-foff-conversion="editor">
    <h3 className="font-semibold">Formulario {row.formCode} · versión {row.formVersion}</h3>
    <p className="text-sm text-slate-700">Máquina {row.machineCode} · OT {opened.workOrderId} · línea {opened.lineId} · artículo {opened.articleCode} · fecha {opened.operatingDate} · turno {opened.shiftCode}.</p>
    <p className="text-sm text-slate-600">Asignación {row.assignmentId}. Los valores quedan cifrados localmente. El servidor validará los datos al sincronizar.</p>
    {initializing?<p role="status">Abriendo borrador cifrado…</p>:<>
      {unitAware&&rawRecipe.some(code=>!unitOf(signedUnits,code))&&<p role="alert" className="text-sm text-amber-800">Hay materiales sin UM autorizada en esta preparación; no están disponibles para captura. Actualiza la preparación con conexión.</p>}
      {alreadyQueued&&<p role="status" className="text-sm text-amber-800">Esta captura ya fue puesta en cola; su contenido es inmutable. Puedes iniciar una nueva captura con esta preparación, sin perder el envío anterior.</p>}
      {p111Special ? (p111Draft ? <div className="space-y-3"><P111RecipeRows rows={p111Draft.groups.bobinas} version={row.formVersion} materials={recipe.map(code=>({code,name:materialLabels[code]??code,unit:unitOf(signedUnits,code)}))} productCode={opened.articleCode} locked={alreadyQueued||saving} errors={[]} updateCell={(rowKey,key,value)=>{const rows=p111Draft!.groups.bobinas.map(r=>r.rowKey===rowKey?(unitAware&&key==="tipo_material"?materialSelection(r.cells,key,value,signedUnits,row.formVersion):{...r.cells,[key]:value}):r.cells);editGroup("bobinas",rows);}}/><label className="block text-sm font-semibold">Observaciones (opcional)<textarea className="mt-2 w-full rounded border p-3" value={p111Draft.observaciones} disabled={alreadyQueued} onChange={e=>setSimple("observaciones",e.target.value)}/></label></div>:<p role="alert">Borrador P1-11 incompatible. Se conserva sin modificar.</p>) : <>
      <div className="grid gap-3 sm:grid-cols-2">
        {definition.fields.filter(f=>f.group_id===null).map(f=>
          <Field key={f.key} field={p113V5&&f.key.endsWith("_um")?{...f,unit:typeof draft.unidad_medida==="string"?draft.unidad_medida:null}:f} disabled={alreadyQueued||saving||(p113V5&&(f.key==="unidad_medida"||(f.key==="cantidad_jabas"&&!palletAvailable)||(f.key.endsWith("_um")&&!draft.unidad_medida)))} options={(f.key==="tipo_material"||f.key==="tipo_bobina")?recipe:undefined} optionLabels={materialLabels} value={draft[f.key]} onChange={v=>setSimple(f.key,v)}/>)}
        {p113V5&&!palletAvailable&&<p role="alert" className="text-sm text-amber-800">Sin peso nominal autorizado: se puede registrar consumo sin jabas, pero no generar un pallet.</p>}
        {p113V5&&<p className="text-sm font-semibold">Consumo calculado: {consumptionDisplay(draft as Record<string,string>,row.formVersion)}</p>}
      </div>
      {definition.groups.map(g=>{
        const fields=definition.fields.filter(f=>f.group_id===g.id);
        const raw=groupValues[g.code];
        const rows=Array.isArray(raw)?raw.filter(object):[];
        return <div key={g.id} className="space-y-2 border-t pt-3">
          <h4 className="font-medium">{title(g.code)} · {rows.length} filas</h4>
          {rows.map((line,i)=><div key={i} className="rounded border p-3">
            <div className="grid gap-3 sm:grid-cols-2">
              {fields.map(f=><Field key={f.key} field={f} disabled={alreadyQueued} options={(f.key==="tipo_material"||f.key==="tipo_bobina")?recipe:undefined} optionLabels={materialLabels} value={line[f.key]}
                onChange={v=>editGroup(g.code,rows.map((r,j)=>i===j?{...r,[f.key]:v}:r))}/>)}
            </div>
            <Button size="sm" variant="outline" className="border-slate-300 bg-white text-slate-900 hover:bg-slate-100 hover:text-slate-900" disabled={alreadyQueued} onClick={()=>editGroup(g.code,rows.filter((_,j)=>j!==i))}>
              Retirar fila
            </Button>
          </div>)}
          {(g.max_rows===null||rows.length<g.max_rows)&&
            <Button variant="outline" className="border-slate-300 bg-white text-slate-900 hover:bg-slate-100 hover:text-slate-900" size="sm" disabled={alreadyQueued} onClick={()=>editGroup(g.code,[...rows,{}])}>Añadir fila</Button>}
        </div>;
      })}
      </>}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" className="border-slate-300 bg-white text-slate-900 hover:bg-slate-100 hover:text-slate-900" disabled={saving||alreadyQueued} onClick={()=>void save(valuesRef.current)
          .then(()=>{setDirty(false);setMessage("Borrador cifrado guardado.");})
          .catch(e=>setMessage(errorText(e)))}>Guardar borrador</Button>
        {alreadyQueued&&<Button variant="outline" className="border-slate-300 bg-white text-slate-900 hover:bg-slate-100 hover:text-slate-900" disabled={saving||dirty} onClick={()=>void newCapture()}>Nueva captura</Button>}
        <Button disabled={saving||alreadyQueued||initializing} onClick={()=>void queueCurrent()}>
          {alreadyQueued?"Captura en cola":"Guardar captura pendiente de sincronización"}
        </Button>
      </div>
      <p className="text-xs text-slate-600">Autoguardado: {saving?"guardando…":
        dirty?"cambios pendientes":"guardado"} · revisión local {revision}</p>
    </>}
    {pending.map(item=><div key={item.captureId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm">
      <span>Captura {item.captureId.slice(0,8)} · {item.state==="queued"?"Pendiente":
        item.state==="synced"?"Registrada":item.state==="needs_attention"?"Rechazada: requiere atención":"Requiere revisión"}</span>
      {item.state==="queued"&&<Button size="sm" variant="outline" className="border-slate-300 bg-white text-slate-900 hover:bg-slate-100 hover:text-slate-900"
        disabled={!online||saving} onClick={()=>void sync(item)}>Sincronizar</Button>}
      {item.state==="needs_attention"&&<div className="flex gap-2">
        <Button size="sm" variant="outline" className="border-slate-300 bg-white text-slate-900 hover:bg-slate-100 hover:text-slate-900" disabled={saving}
          onClick={()=>void handleRejected(item,"edit")}>Editar como nueva captura</Button>
        <Button size="sm" variant="outline" className="border-slate-300 bg-white text-slate-900 hover:bg-slate-100 hover:text-slate-900" disabled={saving}
          onClick={()=>void handleRejected(item,"discard")}>Descartar copia local</Button>
      </div>}
    </div>)}
    <p role="status" className="text-sm text-amber-950">{message}</p>
  </section>;
}

export function ConversionOfflineWorkspace({online,onExit,currentUserId}:Props){
  const [profiles,setProfiles]=useState<ConversionOfflineProfile[]>([]);
  const [choice,setChoice]=useState("");
  const [passphrase,setPassphrase]=useState("");
  const [opened,setOpened]=useState<OpenForm|null>(null);
  const [preparations,setPreparations]=useState<ProductionPreparationRecord[]>([]);
  const [preparationLabels,setPreparationLabels]=useState<Record<string,string>>({});
  const [preparationDetails,setPreparationDetails]=useState<Record<string,{article:string;date:string;shift:string;order:string;line:string}>>({});
  const [activeDetails,setActiveDetails]=useState<Record<string,ActivePreparationDetail>>({});
  const [key,setKey]=useState<CryptoKey|null>(null);
  const [identity,setIdentity]=useState<OfflineVaultIdentity|null>(null);
  const [message,setMessage]=useState("");
  const [busy,setBusy]=useState(false);
  const [moduleCode,setModuleCode]=useState("CONVERSION");
  const [machineCode,setMachineCode]=useState("");
  useEffect(()=>{
    let active=true;
    listConversionOfflineProfiles(getDeviceKey().toLowerCase())
      .then(items=>{if(active)setProfiles(currentUserId?items.filter(p=>p.ownerId===currentUserId.toLowerCase()):items);})
      .catch(e=>{if(active)setMessage("Sin perfiles disponibles: "+errorText(e));});
    return()=>{active=false;};
  },[currentUserId]);
  const selected=profiles.find(profile=>profile.id===choice)??profiles[0];
  const unlock=async()=>{
    if(!selected||busy)return;
    setBusy(true);setMessage("");
    try{
      const vaultKey=await unlockLocalVault(selected.vaultRecord,passphrase);
      const owner={ownerId:selected.ownerId,deviceKey:selected.deviceKey};
      const items=await listProductionPreparations(owner);
      const conversions=items.filter(p=>p.sectorCode==="CONVERSION");
      const labels:Record<string,string>={};
      const details:Record<string,{article:string;date:string;shift:string;order:string;line:string}>={};
      const active:Record<string,ActivePreparationDetail>={};
      for(const item of conversions){
        try{
          const data=await readProductionPreparation(owner,vaultKey,item);
          details[item.id]={article:data.articleCode,date:data.operatingDate,shift:data.shiftCode,order:data.workOrderId,line:data.lineId};
          const envelope=data.referenceData.preparationEnvelope;
          if(object(envelope)&&object(envelope.payload)&&
             typeof envelope.payload.issued_at==="string"&&typeof envelope.payload.expires_at==="string")
            active[item.id]={operatingDate:data.operatingDate,issuedAt:envelope.payload.issued_at,expiresAt:envelope.payload.expires_at};
          labels[item.id]=`Artículo ${data.articleCode} · ${data.operatingDate} · turno ${data.shiftCode} · OT ${data.workOrderId.slice(0,8)} · línea ${data.lineId.slice(0,8)}`;
        }catch{
          labels[item.id]=`Preparación ${item.id.slice(0,8)} · datos no disponibles; revisar antes de capturar`;
        }
      }
      setPreparationLabels(labels);setPreparationDetails(details);setActiveDetails(active);
      setIdentity(owner);setKey(vaultKey);setPreparations(conversions);
      setPassphrase("");
    }catch(e){setMessage("No se pudo abrir el perfil cifrado: "+errorText(e));}
    finally{setBusy(false);}
  };
  const open=async(row:ProductionPreparationRecord)=>{
    if(!identity||!key||!selected)return;
    setBusy(true);setMessage("");
    try{
      const data=await readProductionPreparation(identity,key,row);
      const refs=data.referenceData;
      const refPackage=refs.referencePackage,prep=refs.preparationEnvelope,authority=refs.captureAuthority;
      if(!object(refPackage)||!object(prep)||!object(authority))throw new Error("Paquete firmado incompleto.");
      const validated=await verifyConversionPreparation(prep,selected.preparationPin,{
        ownerId:identity.ownerId,deviceKey:identity.deviceKey,
        assignmentId:row.assignmentId,machineCode:row.machineCode,
        formCode:row.formCode,formVersion:row.formVersion,
      },Date.parse(String((object(prep.payload)?prep.payload.issued_at:"")))+1000);
      await verifyConversionReferencePackage(refPackage,validated);
      const capture=await verifyConversionCaptureAuthority(authority,selected.capturePin,{
        ownerId:identity.ownerId,deviceKey:identity.deviceKey,
        assignmentId:row.assignmentId,machineCode:row.machineCode,
        formCode:row.formCode,formVersion:row.formVersion,scopeSnapshotId:row.scopeSnapshotId,
      },validated,Date.parse(String((object(authority.payload)?authority.payload.issued_at:"")))+1000);
      if(validated.context.context_digest!==row.contextDigest||
         validated.snapshotId!==row.scopeSnapshotId)throw new Error("Contexto original no coincide.");
      const definition=parseConversionDefinition(data.formDefinition);
      setOpened({row,key,identity,workOrderId:data.workOrderId,lineId:data.lineId,
        articleCode:data.articleCode,operatingDate:data.operatingDate,shiftCode:data.shiftCode,
        preparation:validated,capture,definition,
        references:refPackage,envelope:prep,authority});
    }catch(e){setMessage("No se puede habilitar esta preparación: "+errorText(e));}
    finally{setBusy(false);}
  };
  const currentPreparations=activeSignedPreparations(preparations,activeDetails);
  const machines=conversionLocalMachines(currentPreparations);
  const activeMachine=machines.includes(machineCode)?machineCode:machines[0];
  const visiblePreparations=conversionLocalForms(currentPreparations,activeMachine);
  return <main className="min-h-screen w-full bg-[#f3f6f4] px-4 py-6 text-slate-950 md:px-8" data-foff-conversion="workspace">
    <div className="mx-auto max-w-5xl space-y-5">
    <header className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-[#123f32] p-5 text-white shadow-sm md:p-6">
      <div className="min-w-0"><p className="text-xs font-semibold uppercase tracking-widest text-emerald-200">VINTO · Producción digital</p>
        <h2 className="mt-1 text-2xl font-bold text-white">Front operativo · Offline</h2>
        <p className="mt-1 text-sm text-emerald-100">Desbloqueo local y formularios firmados para este dispositivo.</p></div>
      <Button variant="outline" className="shrink-0 border-white/40 bg-white text-[#123f32] hover:bg-emerald-50 hover:text-[#123f32]" onClick={onExit}>Volver</Button>
    </header>
      <section aria-label="Módulos operativos" className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 text-slate-900 shadow-sm">
        <h3 className="font-semibold">1. Selecciona el módulo</h3>
        <div className="flex flex-wrap gap-2">
          {([{code:"CONVERSION",label:"Conversión"},{code:"REBOBINADO",label:"Rebobinado"},{code:"BOBINAS",label:"Bobinas"}] as const).map(front=><Button key={front.code} type="button"
            variant={moduleCode===front.code?"default":"outline"} className={moduleCode===front.code?"bg-[#146b4f] text-white hover:bg-[#10563f]":"border-slate-300 bg-white text-slate-900 hover:bg-slate-100 hover:text-slate-900"} onClick={()=>{setModuleCode(front.code);setOpened(null);}}>{front.label}</Button>)}
        </div>
      </section>

    {moduleCode==="REBOBINADO"?<RebobinadoOfflineWorkspace online={online} onExit={onExit} currentUserId={currentUserId} embedded/>:moduleCode==="BOBINAS"?<BobinasOfflineWorkspace online={online} onExit={onExit} currentUserId={currentUserId} embedded/>:!key?<section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 text-slate-900 shadow-sm">
      <p className="text-sm text-slate-700">Primero desbloquea el dispositivo con tu clave local de Operación. La clave no sustituye el inicio de sesión ni concede permisos de producción.</p>
      <label className="block text-sm">Operador con preparación previa
        <select className="mt-1 w-full rounded border border-slate-300 bg-white p-2 text-slate-900" value={selected?.id??""}
          onChange={e=>setChoice(e.target.value)}>
          {profiles.map(p=><option key={p.id} value={p.id}>{p.displayName} · {p.ownerId.slice(0,8)}</option>)}
        </select>
      </label>
      <label className="block text-sm">Clave local de Operación
        <input type="password" autoComplete="off" className="mt-1 w-full rounded border border-slate-300 bg-white p-2 text-slate-900"
          value={passphrase} onChange={e=>setPassphrase(e.target.value)}/>
      </label>
      <Button disabled={!selected||passphrase.length<16||busy} onClick={()=>void unlock()}>Desbloquear Front operativo</Button>
      {profiles.length===0&&<p role="status" className="text-sm text-amber-900">Este dispositivo no tiene preparaciones firmadas. Con Internet e inicio de sesión, abre una línea de Conversión iniciada y usa «Preparar en este dispositivo». Hasta entonces no es posible capturar offline.</p>}
    </section>:<>
      
      {moduleCode==="CONVERSION"&&<>
        <section aria-label="Máquinas preparadas" className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 text-slate-900 shadow-sm">
          <h3 className="font-semibold">2. Selecciona la máquina</h3>
          {machines.length===0?<p role="status" className="text-sm text-amber-900">No hay formularios de Conversión preparados en este dispositivo. Debes prepararlos online desde una ejecución autorizada.</p>:<div className="flex flex-wrap gap-2">
            {machines.map(code=><Button type="button" key={code} variant={activeMachine===code?"default":"outline"}
              className={activeMachine===code?"bg-[#146b4f] text-white hover:bg-[#10563f]":"border-slate-300 bg-white text-slate-900 hover:bg-slate-100 hover:text-slate-900"}
              onClick={()=>{setMachineCode(code);setOpened(null);}}>{code.replaceAll("_"," ")}</Button>)}
          </div>}
        </section>
        <section aria-label="Formularios firmados" className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 text-slate-900 shadow-sm">
          <h3 className="font-semibold">3. Formularios preparados ({visiblePreparations.length})</h3>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {visiblePreparations.map(row=>{
              const detail=preparationDetails[row.id];
              const name=({"VINTO-P1-11":"Consumo de bobinas","VINTO-P1-12":"Producción diaria de papel higiénico","VINTO-P1-13":"Producción diaria de servilletas y especiales","VINTO-P1-16":"Registro de control de merma"} as Record<string,string>)[row.formCode]??"Formulario de Conversión";
              return <button key={row.id} type="button" disabled={busy} onClick={()=>void open(row)}
                className="group flex min-h-[210px] min-w-0 flex-col items-start gap-3 overflow-hidden rounded-2xl border border-slate-200 bg-white p-5 text-left text-slate-950 shadow-sm transition-colors hover:border-[#146b4f] hover:bg-emerald-50/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#146b4f] disabled:cursor-not-allowed disabled:opacity-60">
                <span className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900">Preparado para offline</span>
                <span className="block w-full min-w-0">
                  <span className="block text-base font-bold leading-snug text-slate-950">{name}</span>
                  <span className="mt-1 block text-sm text-slate-600">{row.formCode} · v{row.formVersion}</span>
                </span>
                {detail?<span className="grid w-full min-w-0 grid-cols-2 gap-x-3 gap-y-2 text-xs text-slate-700">
                  <span className="min-w-0"><strong className="block text-slate-900">Artículo</strong>{detail.article}</span>
                  <span className="min-w-0"><strong className="block text-slate-900">Turno y fecha</strong>{detail.shift} · {detail.date}</span>
                  <span className="col-span-2 min-w-0"><strong className="block text-slate-900">OT / línea</strong><span className="break-all">{detail.order.slice(0,8)} / {detail.line.slice(0,8)}</span></span>
                </span>:<span className="w-full min-w-0 break-words text-xs text-amber-900">{preparationLabels[row.id]??"Datos operativos no disponibles"}</span>}
                <span className="mt-auto block w-full border-t border-emerald-200 pt-3 text-sm font-semibold text-[#146b4f]">Abrir formulario offline</span>
              </button>;
            })}
          </div>
        </section>
        {opened&&opened.row.machineCode===activeMachine&&<EditForm key={opened.row.id} opened={opened} online={online}/>}
      </>}
    </>}
    {!online&&<p className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm">
      Sin Internet: los borradores permanecen cifrados. Se requiere iniciar sesión online para sincronizar.
    </p>}
    {message&&<p role="status" className="text-sm text-amber-900">{message}</p>}
    </div>
  </main>;
}
