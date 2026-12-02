/** FOFF-05 — presentation-only filter for encrypted, server-signed preparations.
 * Does not delete snapshots, drafts or queued captures. Server remains
 * authoritative for any synchronization. Operational dates use VINTO time.
 */
export type ActivePreparation=Readonly<{
  id:string;machineCode:string;assignmentId:string;capturedContextAt:string;formCode:string;formVersion:number;
}>;
export type ActivePreparationDetail=Readonly<{
  operatingDate:string;issuedAt:string;expiresAt:string;
}>;
export function vintoOperatingDay(nowMs:number):string{
  const parts=new Intl.DateTimeFormat("en-US",{
    timeZone:"America/La_Paz",year:"numeric",month:"2-digit",day:"2-digit",
  }).formatToParts(new Date(nowMs));
  const value=(type:string)=>parts.find(part=>part.type===type)?.value??"";
  return `${value("year")}-${value("month")}-${value("day")}`;
}
export function activeSignedPreparations<T extends ActivePreparation>(
  rows:readonly T[],details:Readonly<Record<string,ActivePreparationDetail>>,
  nowMs:number=Date.now(),
):T[]{
  if(!Number.isFinite(nowMs))return [];
  const today=vintoOperatingDay(nowMs);
  const eligible=rows.filter(row=>{
    const detail=details[row.id];
    if(!detail||detail.operatingDate!==today)return false;
    const start=Date.parse(detail.issuedAt),end=Date.parse(detail.expiresAt);
    return Number.isFinite(start)&&Number.isFinite(end)&&
      end>start&&end-start<=12*60*60*1000&&nowMs>=start&&nowMs<end;
  });
  // The newest server-signed assignment for each machine wins. Multiple
  // forms within that same OT/assignment are kept. Do not use device storage
  // order, or a form-version match, as evidence of current OT.
  const newest=new Map<string,T>();
  for(const row of eligible){
    const prev=newest.get(row.machineCode);
    if(!prev||Date.parse(row.capturedContextAt)>Date.parse(prev.capturedContextAt))
      newest.set(row.machineCode,row);
  }
  const latestByForm=new Map<string,T>();
  for(const row of eligible){
    if(newest.get(row.machineCode)?.assignmentId!==row.assignmentId)continue;
    const key=[row.machineCode,row.assignmentId,row.formCode,row.formVersion].join("|");
    const previous=latestByForm.get(key);
    if(!previous||Date.parse(row.capturedContextAt)>Date.parse(previous.capturedContextAt)||
       (row.capturedContextAt===previous.capturedContextAt&&row.id>previous.id))
      latestByForm.set(key,row);
  }
  const chosen=new Set([...latestByForm.values()].map(row=>row.id));
  return eligible.filter(row=>chosen.has(row.id));
}
