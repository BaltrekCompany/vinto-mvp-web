import test from "node:test";
import assert from "node:assert/strict";
import {conversionResponseGate} from "../lib/vinto/foff-conversion-response.ts";

const id="11111111-1111-4111-8111-111111111111";
const sha="a".repeat(64);
test("FOFF03-C1 B2: 403/409/422 FastAPI errors without receipt fields stay definitive",()=>{
  for(const code of [403,409,422])
    assert.equal(conversionResponseGate(code,{detail:"Rejected"},id,sha),"rejection");
});
test("FOFF03-C1: 200/201/202 require exact capture and content digest",()=>{
  for(const code of [200,201,202]){
    assert.equal(conversionResponseGate(code,{capture_id:id,payload_sha256:sha},id,sha),"matching_receipt");
    assert.equal(conversionResponseGate(code,{capture_id:id,payload_sha256:"b".repeat(64)},id,sha),"mismatched_receipt");
    assert.equal(conversionResponseGate(code,{detail:"missing"},id,sha),"mismatched_receipt");
  }
});
test("FOFF03-C1: unrelated 503 response must never become a receipt",()=>{
  assert.equal(conversionResponseGate(503,{detail:"feature disabled"},id,sha),"other");
});
