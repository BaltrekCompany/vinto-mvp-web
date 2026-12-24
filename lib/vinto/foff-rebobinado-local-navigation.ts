/** FOFF-04 Rebobinado: presentation-only projection of already signed
 * preparations. These functions NEVER grant capture rights or make an
 * unsupported form available. The editor/receiver must validate separate
 * sector-bound signatures and current grants before any submission.
 */
export const REBOBINADO_OFFLINE_FORMS=["VINTO-P1-30","VINTO-P1-07","VINTO-P1-10","VINTO-P1-29"] as const;
export type RebobinadoLocalOffer=Readonly<{
  sectorCode:string;machineCode:string;formCode:string;formVersion:number;
}>;
const VALID_MACHINE=/^[A-Za-z0-9_.-]{1,48}$/;
const ELIGIBLE=new Set<string>(REBOBINADO_OFFLINE_FORMS);
const valid=(row:RebobinadoLocalOffer):boolean=>
  row.sectorCode==="REBOBINADO" &&
  VALID_MACHINE.test(row.machineCode) &&
  ELIGIBLE.has(row.formCode) &&
  Number.isSafeInteger(row.formVersion) && row.formVersion>0;
export function rebobinadoLocalMachines<T extends RebobinadoLocalOffer>(rows:readonly T[]):string[]{
  return [...new Set(rows.filter(valid).map(row=>row.machineCode))].sort();
}
export function rebobinadoLocalForms<T extends RebobinadoLocalOffer>(
  rows:readonly T[],machineCode:string,
):T[]{
  if(!VALID_MACHINE.test(machineCode))return [];
  return rows.filter(row=>valid(row)&&row.machineCode===machineCode)
    .sort((a,b)=>a.formCode.localeCompare(b.formCode)||a.formVersion-b.formVersion);
}
/** Avoid duplicate visual cards for identical immutable signed snapshots. */
export function distinctRebobinadoSnapshots<T extends RebobinadoLocalOffer&{id:string}>(
  rows:readonly T[],
):T[]{
  const seen=new Set<string>();
  return rows.filter(row=>{
    if(!valid(row)||!/^[-a-f0-9]{36}$/i.test(row.id)||seen.has(row.id))return false;
    seen.add(row.id);return true;
  });
}
