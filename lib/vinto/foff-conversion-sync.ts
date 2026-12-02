/** FOFF-03 — explicit, original-author Conversion queue synchronization.
 * Runs only after normal online login, never with local passphrase as a
 * substitute for a session. A lost ACK is retried using SAME capture_id.
 */
import {apiBaseUrl} from "./api.ts";
import {getCurrentUser} from "./auth-api.ts";
import type {OfflineVaultIdentity} from "./offline-vault.ts";
import {conversionResponseGate} from "./foff-conversion-response.ts";
import {readConversionQueuePayload,markConversionQueue,
  type ConversionQueueRow} from "./foff-conversion-local-queue.ts";

export type ConversionSyncOutcome=Readonly<{
  captureId:string;kind:"synced"|"requires_review"|"retry"|"blocked";
  message:string;
}>;
const same=(a:string,b:string)=>a.toLowerCase()===b.toLowerCase();
export async function syncConversionPending(
  identity:OfflineVaultIdentity,key:CryptoKey,row:ConversionQueueRow,
  signal?:AbortSignal,
):Promise<ConversionSyncOutcome>{
  if(row.state!=="queued")
    return {captureId:row.captureId,kind:"blocked",message:"El registro ya no está pendiente."};
  const session=await getCurrentUser(signal);
  if(session.status!=="authenticated"||
     !same(session.user.id,identity.ownerId)||
     !session.user.permissions.includes("production.capture"))
    return {captureId:row.captureId,kind:"blocked",message:"Debes iniciar sesión con el autor original."};
  let payload;
  try{payload=await readConversionQueuePayload(identity,key,row);}
  catch{
    return {captureId:row.captureId,kind:"blocked",message:"No se pudo abrir la captura cifrada."};
  }
  let response:Response;
  try{
    response=await fetch(`${apiBaseUrl()}/api/offline/production/conversion/captures`,{
      method:"POST",credentials:"include",cache:"no-store",signal,
      headers:{"Content-Type":"application/json"},body:JSON.stringify(payload),
    });
  }catch{
    return {captureId:row.captureId,kind:"retry",message:"Sin confirmación del servidor. Se conservará para reintento."};
  }
  let result:unknown=null;
  try{result=await response.json();}catch{/* unreadable response: preserve */}
  if(!result||typeof result!=="object"||Array.isArray(result))
    return {captureId:row.captureId,kind:"retry",message:"Respuesta desconocida. Se conservará el envío."};
  const data=result as Record<string,unknown>;
  // Only success receipts have a mandatory matching capture id and digest.
  // Standard 403/409/422 FastAPI error bodies contain neither field.
  if(conversionResponseGate(response.status,data,row.captureId,row.payloadSha256)==="mismatched_receipt"){
    return {captureId:row.captureId,kind:"retry",message:"Confirmación no conciliable. Revisión requerida."};
  }
  if((response.status===200||response.status===201)&&
     data.operational_registered===true&&(data.outcome==="created"||data.outcome==="duplicate")){
    await markConversionQueue(identity,row.captureId,row.payloadSha256,"synced");
    return {captureId:row.captureId,kind:"synced",message:"Registrado en Conversión."};
  }
  if(response.status===202&&data.outcome==="review"&&data.operational_registered===false){
    await markConversionQueue(identity,row.captureId,row.payloadSha256,"requires_review");
    return {captureId:row.captureId,kind:"requires_review",
      message:"Recibido por el servidor, pendiente de revisión. No registrado en Conversión."};
  }
  // A definitive rejection must not be retried forever. On 409 first
  // reconcile the stable capture id: network loss could have hidden an ACK.
  if([403,409,422].includes(response.status)){
    if(response.status===409){
      try{
        const check=await fetch(`${apiBaseUrl()}/api/offline/production/conversion/captures/${row.captureId}`,{
          credentials:"include",cache:"no-store",signal,
        });
        if(check.ok){
          const snapshot:unknown=await check.json();
          if(snapshot&&typeof snapshot==="object"&&!Array.isArray(snapshot)){
            const found=snapshot as Record<string,unknown>;
            // A GET response without a matching digest cannot acknowledge a local payload.
            if(found.capture_id===row.captureId&&found.payload_sha256===row.payloadSha256&&found.operational_registered===true){
              await markConversionQueue(identity,row.captureId,row.payloadSha256,"synced");
              return {captureId:row.captureId,kind:"synced",message:"Captura encontrada en Conversión."};
            }
            if(found.capture_id===row.captureId&&found.payload_sha256===row.payloadSha256&&found.outcome==="review"){
              await markConversionQueue(identity,row.captureId,row.payloadSha256,"requires_review");
              return {captureId:row.captureId,kind:"requires_review",
                message:"Captura recibida para revisión; no registrada operativamente."};
            }
            if(found.capture_id===row.captureId&&typeof found.payload_sha256==="string"&&
               found.payload_sha256!==row.payloadSha256){
              // Confirmed id collision: never retry and never claim success.
              await markConversionQueue(identity,row.captureId,row.payloadSha256,"needs_attention");
              return {captureId:row.captureId,kind:"blocked",
                message:"Conflicto de identificador: la captura existente tiene otros datos. Requiere atención."};
            }
          }
        }
        if(check.status!==404){
          return {captureId:row.captureId,kind:"retry",
            message:"El resultado no pudo conciliarse. No se descarta el registro."};
        }
      }catch{
        return {captureId:row.captureId,kind:"retry",
          message:"Sin confirmación de conciliación. Registro cifrado conservado."};
      }
    }
    await markConversionQueue(identity,row.captureId,row.payloadSha256,"needs_attention");
    return {captureId:row.captureId,kind:"blocked",
      message:"El servidor rechazó la captura ("+response.status+"). Requiere corrección o descarte explícito; no se reintentará automáticamente."};
  }
  return {captureId:row.captureId,kind:"retry",
    message:"Registro sin confirmación operativa. Conservado para reintento."};
}
