import test from "node:test";
import assert from "node:assert/strict";
import {conversionLocalMachines,conversionLocalForms} from "../lib/vinto/foff-conversion-local-navigation.ts";

const rows=[
  {sectorCode:"CONVERSION",machineCode:"OMET_II",formCode:"VINTO-P1-11",formVersion:4},
  {sectorCode:"CONVERSION",machineCode:"OMET_II",formCode:"VINTO-P1-12",formVersion:4},
  {sectorCode:"CONVERSION",machineCode:"OMET_I",formCode:"VINTO-P1-13",formVersion:5},
  {sectorCode:"CONVERSION",machineCode:"GAMBINI",formCode:"VINTO-P1-16",formVersion:2},
  {sectorCode:"REBOBINADO",machineCode:"COPASA",formCode:"VINTO-P1-07",formVersion:5},
  {sectorCode:"BOBINAS",machineCode:"MP3",formCode:"VINTO-P1-03",formVersion:4},
  {sectorCode:"CONVERSION",machineCode:"FALSA",formCode:"VINTO-P1-99",formVersion:1},
  {sectorCode:"CONVERSION",machineCode:"INVALID",formCode:"VINTO-P1-11",formVersion:0},
];
test("FOFF03-C1 lists only signed Conversion preparation metadata for four supported forms",()=>{
  assert.deepEqual(conversionLocalMachines(rows),["GAMBINI","OMET_I","OMET_II"]);
  assert.deepEqual(conversionLocalForms(rows,"OMET_II").map(x=>x.formCode),["VINTO-P1-11","VINTO-P1-12"]);
  assert.deepEqual(conversionLocalForms(rows,"COPASA"),[]);
  assert.deepEqual(conversionLocalForms(rows,"MP3"),[]);
});
test("FOFF03-C1 missing/invalid offline preparations never become a selectable form",()=>{
  assert.deepEqual(conversionLocalMachines([]),[]);
  assert.deepEqual(conversionLocalForms([],"GAMBINI"),[]);
  assert.deepEqual(conversionLocalMachines([
    {sectorCode:"CONVERSION",machineCode:"BAD/NAME",formCode:"VINTO-P1-11",formVersion:1},
    {sectorCode:"CONVERSION",machineCode:"OMET_I",formCode:"VINTO-P1-12",formVersion:-1},
  ]),[]);
});
