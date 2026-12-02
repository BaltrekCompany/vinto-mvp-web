import test from "node:test";
import assert from "node:assert/strict";
import {rebobinadoLocalMachines,rebobinadoLocalForms,distinctRebobinadoSnapshots} from "../lib/vinto/foff-rebobinado-local-navigation.ts";
const rows=[
  {id:"a7b48148-a3e0-4995-83a0-5b74b3c90466",sectorCode:"REBOBINADO",machineCode:"COPASA",formCode:"VINTO-P1-07",formVersion:4},
  {id:"2ea311ff-ef4b-498f-ac1b-1c2a329e4e88",sectorCode:"REBOBINADO",machineCode:"PERICHUN",formCode:"VINTO-P1-30",formVersion:2},
  {id:"29d573b3-c538-48d5-9f59-99e35a169374",sectorCode:"REBOBINADO",machineCode:"COPASA",formCode:"VINTO-P1-10",formVersion:1},
  {id:"3e8621a3-2ca5-43aa-ab61-aa490c014448",sectorCode:"CONVERSION",machineCode:"COPASA",formCode:"VINTO-P1-07",formVersion:4},
  {id:"32ce9c42-3b11-4299-8c44-050abf5d1a7f",sectorCode:"BOBINAS",machineCode:"MP3",formCode:"VINTO-P1-07",formVersion:3},
  {id:"58422ff5-cf96-4375-afde-fc18f613883c",sectorCode:"REBOBINADO",machineCode:"COPASA",formCode:"VINTO-P1-11",formVersion:3},
  {id:"85e43317-2c84-4a1f-9eab-0938959b7be6",sectorCode:"REBOBINADO",machineCode:"BAD/NAME",formCode:"VINTO-P1-30",formVersion:2},
  {id:"71f2c95b-d3be-4970-ad93-126a47da63cb",sectorCode:"REBOBINADO",machineCode:"COPASA",formCode:"VINTO-P1-07",formVersion:0},
];
test("FOFF04 navigation is strictly restricted to published-form identifiers and REBOBINADO sector",()=>{
  assert.deepEqual(rebobinadoLocalMachines(rows),["COPASA","PERICHUN"]);
  assert.deepEqual(rebobinadoLocalForms(rows,"COPASA").map(x=>x.formCode),["VINTO-P1-07","VINTO-P1-10"]);
  assert.deepEqual(rebobinadoLocalForms(rows,"MP3"),[]);
  assert.deepEqual(rebobinadoLocalForms(rows,"BAD/NAME"),[]);
});
test("FOFF04 keeps immutable signed snapshot identity and does not duplicate cards",()=>{
  const dup=[rows[0],rows[0],rows[1],rows[2]];
  assert.deepEqual(distinctRebobinadoSnapshots(dup).map(x=>x.id),[rows[0].id,rows[1].id,rows[2].id]);
  assert.deepEqual(distinctRebobinadoSnapshots([]),[]);
});
