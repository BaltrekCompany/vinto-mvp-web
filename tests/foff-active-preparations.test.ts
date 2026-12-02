import test from "node:test";
import assert from "node:assert/strict";
import {activeSignedPreparations,vintoOperatingDay} from "../lib/vinto/foff-active-preparations.ts";

const now=Date.parse("2026-12-02T15:30:00Z"); // Dec 2, 11:30 in Bolivia.
const make=(id:string,machineCode:string,assignmentId:string,operatingDate:string,issuedAt:string,expiresAt:string)=>({
  row:{id,machineCode,assignmentId,capturedContextAt:issuedAt,sectorCode:"CONVERSION",formCode:"VINTO-P1-11",formVersion:4},
  detail:{operatingDate,issuedAt,expiresAt},
});
test("FOFF05 uses VINTO operational day regardless of device timezone or locale",()=>{
  assert.equal(vintoOperatingDay(Date.parse("2026-12-02T02:00:00Z")),"2026-12-01");
  assert.equal(vintoOperatingDay(now),"2026-12-02");
});
test("FOFF05 hides old date, expired, future, and invalid signatures but retains their source snapshots",()=>{
  const old=make("old","GAMBINI","OT1","2026-11-30","2026-11-30T11:00:00Z","2026-11-30T23:00:00Z");
  const expired=make("expired","OMET_I","OT2","2026-12-02","2026-12-02T01:00:00Z","2026-12-02T13:00:00Z");
  const future=make("future","COPASA","OT3","2026-12-02","2026-12-02T17:00:00Z","2026-12-03T05:00:00Z");
  const live=make("live","GAMBINI","OT4","2026-12-02","2026-12-02T11:00:00Z","2026-12-02T23:00:00Z");
  const all=[old,expired,future,live];
  const details=Object.fromEntries(all.map(x=>[x.row.id,x.detail]));
  assert.deepEqual(activeSignedPreparations(all.map(x=>x.row),details,now).map(x=>x.id),["live"]);
  assert.equal(all.length,4); // The helper must never delete or mutate encrypted history.
});
test("FOFF05 keeps all forms of latest active OT for machine, not previous OT",()=>{
  const earlier=make("a","GAMBINI","OT1","2026-12-02","2026-12-02T10:00:00Z","2026-12-02T22:00:00Z");
  const latest=make("b","GAMBINI","OT2","2026-12-02","2026-12-02T13:00:00Z","2026-12-03T01:00:00Z");
  const same={...latest.row,id:"c",formCode:"VINTO-P1-12"};
  const items=[earlier.row,latest.row,same];
  const details={a:earlier.detail,b:latest.detail,c:latest.detail};
  assert.deepEqual(activeSignedPreparations(items,details,now).map(x=>x.id),["b","c"]);
  assert.deepEqual(activeSignedPreparations(items,{},now),[]);
});

test("FOFF06 collapses repeated preparations for the same form in one active assignment",()=>{
  const first=make("s1","COPASA","OT4","2026-12-02","2026-12-02T11:00:00Z","2026-12-02T23:00:00Z");
  const second=make("s2","COPASA","OT4","2026-12-02","2026-12-02T12:00:00Z","2026-12-03T00:00:00Z");
  const third=make("s3","COPASA","OT4","2026-12-02","2026-12-02T13:00:00Z","2026-12-03T01:00:00Z");
  const p10={...third.row,id:"p10",formCode:"VINTO-P1-10"};
  const rows=[first.row,second.row,third.row,p10];
  const details={s1:first.detail,s2:second.detail,s3:third.detail,p10:third.detail};
  assert.deepEqual(activeSignedPreparations(rows,details,now).map(row=>row.id),["s3","p10"]);
  assert.equal(rows.length,4); // Do not destroy drafts or snapshots.
});
