/** FOFF-04 Bobinas: presentation-only projection of already signed
 * preparations. These functions NEVER grant capture rights or make an
 * unsupported form available. The editor/receiver must validate separate
 * sector-bound signatures and current grants before any submission.
 */
export const BOBINAS_OFFLINE_FORMS=["VINTO-P1-01","VINTO-P1-02","VINTO-P1-03","VINTO-P1-04","VINTO-P1-05","VINTO-P1-06","VINTO-P1-31","VINTO-MP3-01"] as const;
export type BobinasLocalOffer=Readonly<{
  sectorCode:string;machineCode:string;formCode:string;formVersion:number;
}>;
const VALID_MACHINE=/^[A-Za-z0-9_.-]{1,48}$/;
const ELIGIBLE=new Set<string>(BOBINAS_OFFLINE_FORMS);
const valid=(row:BobinasLocalOffer):boolean=>
  row.sectorCode==="BOBINAS" &&
  VALID_MACHINE.test(row.machineCode) &&
  ELIGIBLE.has(row.formCode) &&
  Number.isSafeInteger(row.formVersion) && row.formVersion>0;
export function bobinasLocalMachines<T extends BobinasLocalOffer>(rows:readonly T[]):string[]{
  return [...new Set(rows.filter(valid).map(row=>row.machineCode))].sort();
}
export function bobinasLocalForms<T extends BobinasLocalOffer>(
  rows:readonly T[],machineCode:string,
):T[]{
  if(!VALID_MACHINE.test(machineCode))return [];
  return rows.filter(row=>valid(row)&&row.machineCode===machineCode)
    .sort((a,b)=>a.formCode.localeCompare(b.formCode)||a.formVersion-b.formVersion);
}
/** Avoid duplicate visual cards for identical immutable signed snapshots. */
export function distinctBobinasSnapshots<T extends BobinasLocalOffer&{id:string}>(
  rows:readonly T[],
):T[]{
  const seen=new Set<string>();
  return rows.filter(row=>{
    if(!valid(row)||!/^[-a-f0-9]{36}$/i.test(row.id)||seen.has(row.id))return false;
    seen.add(row.id);return true;
  });
}
