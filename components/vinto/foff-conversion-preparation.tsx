"use client";

/** Online one-action preparation of every server-eligible Conversion form for
 * the selected ACTIVE machine assignment. Never infer grants or persist a key.
 * Existing encrypted preparations remain immutable; partial failures visible.
 */
import {useState} from "react";
import {Button} from "@/components/ui/button";
import {prepareConversionForm} from "@/lib/vinto/foff-conversion-prepare";
import {getCurrentUser} from "@/lib/vinto/auth-api";
import {getDeviceKey} from "@/lib/vinto/device";
import {listProductionPreparations,readProductionPreparation} from "@/lib/vinto/foff-production-preparation-store";
import {vintoOperatingDay} from "@/lib/vinto/foff-active-preparations";
import {verifyConversionPreparation,verifyConversionReferencePackage} from "@/lib/vinto/foff-conversion-preparation-verify";
import {verifyConversionCaptureAuthority} from "@/lib/vinto/foff-conversion-capture-authority-verify";
import {getConversionOfflineProfile} from "@/lib/vinto/foff-conversion-profile";
import {unlockLocalVault} from "@/lib/vinto/offline-vault";

type Offer=Readonly<{code:string;name:string;version:number}>;
type Props=Readonly<{assignmentId:string;machineCode:string;offers:readonly Offer[]}>;
const supported=new Set(["VINTO-P1-11","VINTO-P1-12","VINTO-P1-13","VINTO-P1-16"]);
export function ConversionOfflinePreparation({assignmentId,machineCode,offers}:Props){
  const permitted=offers.filter(o=>supported.has(o.code));
  const [passphrase,setPassphrase]=useState("");
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  if(permitted.length===0)return null;
  const prepare=async()=>{
    if(busy||passphrase.length<16)return;
    setBusy(true);setMessage("");
    let completed=0,reused=0;
    const errors:string[]=[];
    try{
      if(typeof navigator!=="undefined"&&!navigator.onLine)
        throw new Error("requires_online");
      const session=await getCurrentUser();
      if(session.status!=="authenticated"||!session.user.permissions.includes("production.capture"))
        throw new Error("login_required");
      const identity={ownerId:session.user.id.toLowerCase(),deviceKey:getDeviceKey().toLowerCase()};
      const current=await getConversionOfflineProfile(identity);
      // An existing device must be unlocked before saying its prepared forms
      // are usable. Never cache the key or passphrase between sessions.
      const vaultKey=current?await unlockLocalVault(current.vaultRecord,passphrase):null;
      // Only reuse an already locally unlocked, signed preparation for this
      // assignment/form/version while its original 12-hour authority is current.
      // Do not delete older snapshots, drafts or pending captures.
      const prepared=vaultKey?await listProductionPreparations(identity):[];
      const today=vintoOperatingDay(Date.now());
      const reusable=new Set<string>();
      if(vaultKey){
        for(const row of prepared){
          if(row.assignmentId!==assignmentId.toLowerCase()||
             row.machineCode!==machineCode||row.sectorCode!=="CONVERSION")continue;
          try{
            const saved=await readProductionPreparation(identity,vaultKey,row);
            const raw=saved.referenceData.preparationEnvelope;
            const authority=saved.referenceData.captureAuthority;
            const prep=raw&&typeof raw==="object"&&"payload" in raw ?raw.payload:null;
            const capture=authority&&typeof authority==="object"&&"payload" in authority?authority.payload:null;
            if(!prep||typeof prep!=="object"||!capture||typeof capture!=="object")continue;
            const p=prep as Record<string,unknown>,c=capture as Record<string,unknown>;
            const started=Date.parse(String(p.issued_at)),expiry=Date.parse(String(p.expires_at));
            const capStart=Date.parse(String(c.issued_at)),capExpiry=Date.parse(String(c.expires_at));
            const now=Date.now();
            const signedReference=saved.referenceData.referencePackage;
            if(!signedReference||typeof signedReference!=="object")continue;
            const verified=await verifyConversionPreparation(raw,current!.preparationPin,{
              ownerId:identity.ownerId,deviceKey:identity.deviceKey,
              assignmentId,machineCode,formCode:row.formCode,formVersion:row.formVersion,
            },started+1000);
            await verifyConversionReferencePackage(signedReference,verified);
            await verifyConversionCaptureAuthority(authority,current!.capturePin,{
              ownerId:identity.ownerId,deviceKey:identity.deviceKey,
              assignmentId,machineCode,formCode:row.formCode,formVersion:row.formVersion,
              scopeSnapshotId:row.scopeSnapshotId,
            },verified,capStart+1000);
            if(verified.snapshotId!==row.scopeSnapshotId||
               verified.context.context_digest!==row.contextDigest)continue;
            if(saved.operatingDate===today&&p.context&&typeof p.context==="object"&&
               (p.context as Record<string,unknown>).assignment_id===assignmentId&&
               p.snapshot_id===row.scopeSnapshotId&&
               Number.isFinite(started)&&Number.isFinite(expiry)&&
               Number.isFinite(capStart)&&Number.isFinite(capExpiry)&&
               expiry-started>0&&expiry-started<=12*3600000&&
               capExpiry-capStart>0&&capExpiry-capStart<=12*3600000&&
               now>=started&&now<expiry&&now>=capStart&&now<capExpiry)
              reusable.add(row.formCode+":"+row.formVersion);
          }catch{/* An unreadable preparation is never silently reused. */}
        }
      }
      // Refresh only missing, expired or mismatched snapshots. Never overwrite historical records.
      for(const form of permitted){
        if(reusable.has(form.code+":"+form.version)){reused++;continue;}
        try{
          await prepareConversionForm({assignmentId,machineCode,
            formCode:form.code,formVersion:form.version,localPassphrase:passphrase});
          completed++;
        }catch(e){
          const reason=e instanceof Error?e.message:"Error inesperado";
          errors.push(form.code+": "+reason);
        }
      }
      setMessage(errors.length>0
        ?`Preparados ${completed}; fallidos ${errors.length}. ${errors.join(" · ")}. Revisa los fallidos antes de desconectarte.`
        :`Listo: ${completed} preparados; ${reused} ya disponibles y reutilizados. Abre Front operativo Offline y desbloquea tu clave local.`);
    }catch(e){
      const reason=e instanceof Error?e.message:"Error inesperado";
      setMessage("No se pudo preparar la máquina: "+reason+". Mantén Internet y verifica tu clave local y permisos.");
    }finally{
      setBusy(false);setPassphrase("");
    }
  };
  return <section data-foff-conversion="preparation" className="mt-4 space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-slate-900">
    <h3 className="font-semibold">Formularios de Conversión disponibles sin conexión</h3>
    <p className="text-sm text-slate-700">
      Una sola preparación descarga y cifra todos los formularios autorizados de la línea vigente de {machineCode}.
      No necesitas elegirlos uno por uno. Las capturas y permisos siguen sujetos al servidor.
    </p>
    <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
      <label className="flex-1 text-sm font-medium text-slate-800">Clave local de Operación
        <input className="mt-1 w-full rounded-md border border-slate-300 bg-white p-2 text-slate-900" type="password"
          autoComplete="off" value={passphrase} onChange={e=>setPassphrase(e.target.value)}
          placeholder="Una sola clave para todos los formularios" />
      </label>
      <Button type="button" disabled={busy||passphrase.length<16} onClick={()=>void prepare()}>
        {busy?"Preparando formularios…":"Preparar todos los formularios"}
      </Button>
    </div>
    <p className="text-xs text-slate-700">Para esta línea: {permitted.map(x=>x.code).join(", ")}.</p>
    <p role="status" className="text-sm text-amber-950">{message||"Conéctate y prepara una vez antes de trabajar sin Internet. Una línea o turno nuevo requiere actualización de las autorizaciones."}</p>
  </section>;
}
