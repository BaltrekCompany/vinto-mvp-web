/** FOFF-03 C1: local navigation is a display-only projection of encrypted
 * preparation metadata. The editor still decrypts and verifies both signed
 * envelopes before allowing any capture. No permissions come from this list.
 */
export const CONVERSION_OFFLINE_FORMS = ["VINTO-P1-11","VINTO-P1-12","VINTO-P1-13","VINTO-P1-16"] as const;
export type ConversionLocalOffer = Readonly<{machineCode:string;formCode:string;formVersion:number;sectorCode:string}>;
export function conversionLocalMachines<T extends ConversionLocalOffer>(rows:readonly T[]):string[]{
  return [...new Set(rows.filter(row=>row.sectorCode==="CONVERSION"&&
    (CONVERSION_OFFLINE_FORMS as readonly string[]).includes(row.formCode)&&
    Number.isSafeInteger(row.formVersion)&&row.formVersion>0&&
    /^[A-Za-z0-9_.-]{1,48}$/.test(row.machineCode)).map(row=>row.machineCode))].sort();
}
export function conversionLocalForms<T extends ConversionLocalOffer>(rows:readonly T[],machineCode:string):T[]{
  if(!conversionLocalMachines(rows).includes(machineCode))return [];
  return rows.filter(row=>row.sectorCode==="CONVERSION"&&row.machineCode===machineCode&&
    (CONVERSION_OFFLINE_FORMS as readonly string[]).includes(row.formCode)&&
    Number.isSafeInteger(row.formVersion)&&row.formVersion>0);
}
