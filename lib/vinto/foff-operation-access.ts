/** OFFOP-01: orchestrates the existing independent encrypted vaults.
 * Does not transfer keys, change vault records, delete snapshots or grant authority. */
import {prepareQualityOfflineShell} from "./quality-offline-shell";
import {getCurrentUser} from "./auth-api";
import {getOperationSelection} from "./assignments-api";
import {getMachineExecution} from "./machine-execution-api";
import {requestJson} from "./central-http";
import {unlockLocalVault,type OfflineVaultIdentity} from "./offline-vault";
import type {BobinasOfflineProfile} from "./foff-bobinas-profile";
import {listProductionPreparations,readProductionPreparation,type ProductionPreparationRecord} from "./foff-production-preparation-store";
import {activeSignedPreparations,type ActivePreparationDetail} from "./foff-active-preparations";
import {OPERATION_SECTORS,OPERATION_NAMES,parseOperationOffers,planMachine,operationTargetKey,matchingOperationContext,
  type OperationSector,type OperationTarget,type OperationOffer} from "./foff-operation-plan";
import {getBobinasOfflineProfile,listBobinasOfflineProfiles} from "./foff-bobinas-profile";
import {prepareBobinasForm} from "./foff-bobinas-prepare";
import {verifyBobinasPreparation,verifyBobinasReferencePackage} from "./foff-bobinas-preparation-verify";
import {verifyBobinasCaptureAuthority} from "./foff-bobinas-capture-authority-verify";
import {listBobinasQueue} from "./foff-bobinas-local-queue";
import {syncBobinasPending} from "./foff-bobinas-sync";
import {parseBobinasDefinition} from "./foff-bobinas-form-schema";
import {getRebobinadoOfflineProfile,listRebobinadoOfflineProfiles} from "./foff-rebobinado-profile";
import {prepareRebobinadoForm} from "./foff-rebobinado-prepare";
import {verifyRebobinadoPreparation,verifyRebobinadoReferencePackage} from "./foff-rebobinado-preparation-verify";
import {verifyRebobinadoCaptureAuthority} from "./foff-rebobinado-capture-authority-verify";
import {listRebobinadoQueue} from "./foff-rebobinado-local-queue";
import {syncRebobinadoPending} from "./foff-rebobinado-sync";
import {parseRebobinadoDefinition} from "./foff-rebobinado-form-schema";
import {getConversionOfflineProfile,listConversionOfflineProfiles} from "./foff-conversion-profile";
import {prepareConversionForm} from "./foff-conversion-prepare";
import {verifyConversionPreparation,verifyConversionReferencePackage} from "./foff-conversion-preparation-verify";
import {verifyConversionCaptureAuthority} from "./foff-conversion-capture-authority-verify";
import {listConversionQueue} from "./foff-conversion-local-queue";
import {syncConversionPending} from "./foff-conversion-sync";
import {parseConversionDefinition} from "./foff-conversion-form-schema";

const adapters={
 BOBINAS:{get:getBobinasOfflineProfile,list:listBobinasOfflineProfiles,prepare:prepareBobinasForm,verify:verifyBobinasPreparation,reference:verifyBobinasReferencePackage,capture:verifyBobinasCaptureAuthority,definition:parseBobinasDefinition,queue:listBobinasQueue,sync:syncBobinasPending},
 REBOBINADO:{get:getRebobinadoOfflineProfile,list:listRebobinadoOfflineProfiles,prepare:prepareRebobinadoForm,verify:verifyRebobinadoPreparation,reference:verifyRebobinadoReferencePackage,capture:verifyRebobinadoCaptureAuthority,definition:parseRebobinadoDefinition,queue:listRebobinadoQueue,sync:syncRebobinadoPending},
 CONVERSION:{get:getConversionOfflineProfile,list:listConversionOfflineProfiles,prepare:prepareConversionForm,verify:verifyConversionPreparation,reference:verifyConversionReferencePackage,capture:verifyConversionCaptureAuthority,definition:parseConversionDefinition,queue:listConversionQueue,sync:syncConversionPending},
};
type Detail={article:string;date:string;shift:string;order:string;line:string};
export type OperationSectorAccess={
  profile:BobinasOfflineProfile;identity:OfflineVaultIdentity;key:CryptoKey;
  preparations:ProductionPreparationRecord[];preparationDetails:Record<string,Detail>;
  preparationLabels:Record<string,string>;activeDetails:Record<string,ActivePreparationDetail>;
  queued:number;review:number;
};
export type OperationAccessResult={sectors:Partial<Record<OperationSector,OperationSectorAccess>>;issues:string[];targetCount:number|null};
export async function listOperationOwners(deviceKey:string){
  const result=await Promise.allSettled(OPERATION_SECTORS.map(s=>adapters[s].list(deviceKey)));
  const owners=new Map<string,{id:string;name:string}>();
  const issues:string[]=[];
  result.forEach((r,i)=>{
    if(r.status==="fulfilled")for(const p of r.value)owners.set(p.ownerId,{id:p.ownerId,name:p.displayName});
    else issues.push(OPERATION_NAMES[OPERATION_SECTORS[i]]+": no se pudo leer el almacenamiento local.");
  });
  return {owners:[...owners.values()],issues};
}
async function discover(signal:AbortSignal,issues:string[]):Promise<OperationTarget[]>{
  const offers=await requestJson("/api/offline/production/offers",{signal},parseOperationOffers);
  if(!offers.ok)throw new Error("No se pudieron verificar los permisos y formularios publicados.");
  const groups=new Map<string,OperationOffer[]>();
  for(const offer of offers.data){
    const k=offer.sectorCode+"|"+offer.machineCode;
    groups.set(k,[...(groups.get(k)??[]),offer]);
  }
  const targets:OperationTarget[]=[];
  for(const group of groups.values()){
    signal.throwIfAborted();
    const machine=group[0].machineCode;
    const [selection,execution]=await Promise.all([getOperationSelection(machine,signal),getMachineExecution(machine,signal)]);
    if(!selection.ok||!execution.ok){issues.push(machine+": no se pudo comprobar la ejecución vigente.");continue;}
    const plan=planMachine(group,selection.data,execution.data);
    targets.push(...plan.targets);
    if(plan.issue)issues.push(machine+": "+plan.issue);
  }
  return targets;
}
async function readAccess(sector:OperationSector,profile:BobinasOfflineProfile,key:CryptoKey,identity:OfflineVaultIdentity,signal:AbortSignal,targets:OperationTarget[]|null):Promise<OperationSectorAccess>{
  const adapter=adapters[sector];
  const preparations:ProductionPreparationRecord[]=[];
  const preparationDetails:Record<string,Detail>={};
  const preparationLabels:Record<string,string>={};
  const activeDetails:Record<string,ActivePreparationDetail>={};
  const targetMap=targets===null?null:new Map(targets.map(t=>[operationTargetKey(t),t]));
  const items=await listProductionPreparations(identity);
  for(const row of items){
    signal.throwIfAborted();
    if(row.sectorCode!==sector)continue;
    const target=targetMap?.get(operationTargetKey(row));
    if(targetMap&&!target)continue;
    try{
      const data=await readProductionPreparation(identity,key,row);
      const r=data.referenceData;
      const binding={...identity,assignmentId:row.assignmentId,machineCode:row.machineCode,formCode:row.formCode,formVersion:row.formVersion};
      const prep=await adapter.verify(r.preparationEnvelope,profile.preparationPin,binding,Date.now());
      await adapter.reference(r.referencePackage,prep);
      const capture=await adapter.capture(r.captureAuthority,profile.capturePin,{...binding,scopeSnapshotId:row.scopeSnapshotId},prep,Date.now());
      const p=prep.context;
      if(row.contextDigest!==p.context_digest||row.scopeSnapshotId!==prep.snapshotId||row.id!==prep.snapshotId||
        data.assignmentStatus!=="active"||data.workOrderId!==p.work_order_id||data.lineId!==p.line_id||
        data.articleCode!==p.article_code||data.operatingDate!==p.operating_date||data.shiftCode!==p.shift_code)continue;
      adapter.definition(data.formDefinition);
      const detail={article:data.articleCode,date:data.operatingDate,shift:data.shiftCode,order:data.workOrderId,line:data.lineId};
      if(target&&!matchingOperationContext(detail,target))continue;
      preparationDetails[row.id]=detail;
      preparationLabels[row.id]=`Artículo ${detail.article} · ${detail.date} · turno ${detail.shift}`;
      activeDetails[row.id]={operatingDate:detail.date,
        issuedAt:new Date(Math.max(Date.parse(prep.issuedAt),Date.parse(capture.issuedAt))).toISOString(),
        expiresAt:new Date(Math.min(Date.parse(prep.expiresAt),Date.parse(capture.expiresAt))).toISOString()};
      preparations.push(row);
    }catch{/* Historical/corrupt/expired packets are kept, never offered for capture. */}
  }
  const queue=await adapter.queue(identity);
  // When old signed versions coexist, expose only the newest version of a form;
  // old packets/drafts/queue are not removed.
  const latest=new Map<string,ProductionPreparationRecord>();
  for(const row of activeSignedPreparations(preparations,activeDetails)){
    const id=[row.machineCode,row.assignmentId,row.formCode].join("|");
    const prev=latest.get(id);
    if(!prev||row.formVersion>prev.formVersion)latest.set(id,row);
  }
  return {profile,key,identity,preparations:[...latest.values()],
    preparationDetails,preparationLabels,activeDetails,queued:queue.filter(r=>r.state==="queued").length,
    review:queue.filter(r=>r.state==="requires_review"||r.state==="needs_attention").length};
}
export async function openOperationAccess(input:{identity:OfflineVaultIdentity;passphrase:string;
  prepareOnline:boolean;signal:AbortSignal;progress:(label:string)=>void}):Promise<OperationAccessResult>{
  const {identity,passphrase,prepareOnline,signal,progress}=input;
  const issues:string[]=[];
  let targets:OperationTarget[]|null=null;
  if(prepareOnline){
    progress("Verificando permisos y líneas vigentes…");
    const session=await getCurrentUser(signal);
    signal.throwIfAborted();
    if(session.status!=="authenticated"||session.user.id.toLowerCase()!==identity.ownerId||
      !session.user.permissions.includes("production.capture"))throw new Error("Inicia sesión con el usuario de Operación autorizado.");
    try{targets=await discover(signal,issues);progress("Preparando aplicación para recarga sin conexión…");await prepareQualityOfflineShell();signal.throwIfAborted();}
    catch(e){signal.throwIfAborted();targets=[];issues.push("No se pudo verificar la preparación online o guardar la aplicación para recarga sin conexión.");}
  }
  const sectors:OperationAccessResult["sectors"]={};
  for(const sector of OPERATION_SECTORS){
    signal.throwIfAborted();
    const adapter=adapters[sector],name=OPERATION_NAMES[sector];
    const requested=targets?.filter(t=>t.sectorCode===sector)??[];
    progress("Desbloqueando "+name+"…");
    try{
      let profile=await adapter.get(identity);
      let key=profile?await unlockLocalVault(profile.vaultRecord,passphrase):null;
      let access=profile&&key?await readAccess(sector,profile,key,identity,signal,targets):null;
      const ready=new Set(access?.preparations.map(operationTargetKey)??[]);
      for(const target of requested){
        signal.throwIfAborted();
        if(ready.has(operationTargetKey(target)))continue;
        progress(name+" · "+target.machineCode+" · "+target.formCode);
        try{
          await adapter.prepare({...target,localPassphrase:passphrase,expectedIdentity:identity,shellAlreadyPrepared:true},signal);
          if(!profile){profile=await adapter.get(identity);if(!profile)throw new Error("Perfil no disponible");key=await unlockLocalVault(profile.vaultRecord,passphrase);}
        }catch{signal.throwIfAborted();issues.push(name+" · "+target.machineCode+" · "+target.formCode+": no se pudo preparar. Revisa permisos, vigencia y conexión.");}
      }
      if(profile&&key){
        access=await readAccess(sector,profile,key,identity,signal,targets);
        sectors[sector]=access;
        const available=new Set(access.preparations.map(operationTargetKey));
        for(const target of requested)if(!available.has(operationTargetKey(target)))
          issues.push(name+" · "+target.machineCode+" · "+target.formCode+": formulario no disponible.");
      }
    }catch{signal.throwIfAborted();issues.push(name+": no se pudo desbloquear el perfil o leer sus datos. Si usaba otra clave, vuelve a entrar con ella. No se modificó la bóveda anterior.");}
  }
  signal.throwIfAborted();
  return {sectors,issues:[...new Set(issues)],targetCount:targets===null?null:targets.length};
}
export async function syncOperationQueue(sector:OperationSector,access:OperationSectorAccess,signal:AbortSignal){
  const adapter=adapters[sector];
  for(const row of await adapter.queue(access.identity)){
    signal.throwIfAborted();
    if(row.state==="queued")await adapter.sync(access.identity,access.key,row,signal);
  }
  const queue=await adapter.queue(access.identity);
  return {...access,queued:queue.filter(r=>r.state==="queued").length,review:queue.filter(r=>r.state==="requires_review"||r.state==="needs_attention").length};
}
