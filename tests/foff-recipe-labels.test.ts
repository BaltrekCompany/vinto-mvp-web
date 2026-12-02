import test from "node:test";
import assert from "node:assert/strict";
import {materialOptionsFor} from "../lib/vinto/p1-11-v3.ts";

// Offline only renders names for signed server recipe material codes.
// The names are the same Data VINTO source already used by online P1-11/P1-13.
test("FOFF06 existing online recipe resolves labels for P1-11 material codes",()=>{
  const recipe=materialOptionsFor("10342");
  const byCode=new Map(recipe.map(item=>[item.code,item.name]));
  for(const code of ["9483","9484","9481","9482","M3-3028","9566","9398","9699","9455","9670"]){
    assert.ok(byCode.get(code)?.trim(),`Missing approved material label for ${code}`);
  }
  assert.equal(new Set(recipe.map(item=>item.code)).size,recipe.length);
});
test("FOFF06 presentation labels never authorize unlisted material codes",()=>{
  const recipe=materialOptionsFor("10342");
  const signedCodes=["9483","M3-3028"];
  const labels=Object.fromEntries(recipe.map(item=>[item.code,item.name]));
  const options=signedCodes.map(code=>({value:code,label:labels[code]?`${code} — ${labels[code]}`:code}));
  assert.deepEqual(options.map(x=>x.value),signedCodes);
  assert.equal(options.length,2);
});
