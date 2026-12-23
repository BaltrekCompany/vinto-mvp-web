import test from "node:test";
import assert from "node:assert/strict";
import {parseOperationOffers,planMachine,supportsOperationOffer,operationTargetKey,matchingOperationContext,type OperationOffer} from "../lib/vinto/foff-operation-plan.ts";
import type {Assignment} from "../lib/vinto/orders.ts";
import type {OperationSelection} from "../lib/vinto/active-lines.ts";

const offer=(sectorCode:OperationOffer["sectorCode"],machineCode:string,formCode:string,formVersion=5):OperationOffer=>
 ({sectorCode,machineCode,formCode,formVersion,machineName:machineCode,formName:formCode});
const a=(id:string,machine="MP1"):Assignment=>({id,status:"active",operating_date:"2026-12-23",created_at:"2026-12-23T12:00:00Z",finished_at:null,
 machine:{code:machine,name:machine},shift:{code:"DIA",name:"Día"},work_order:{id:"ot",number:"OT"},operational:{version_number:1},
 line:{id:"line",line_code:"L1",pv_reference:"PV",machine:{code:machine,name:machine},article:{code:"10350",description:"Artículo"},quantity:1,unit:"KG",due_date:"2026-12-23"},
 assigned_by:{id:"supervisor",display_name:"Supervisión"}});
const single=(assignment:Assignment|null,stale:boolean|null=false):OperationSelection=>({kind:"single",active:{assignment,stale,current_shift:null}});
const legacy={line_execution:false,assignments:[]};
test("authoritative offers cover all three sectors and deduplicate, not grant captures",()=>{
 const raw=[offer("BOBINAS","MP1","VINTO-P1-03"),offer("REBOBINADO","COPASA","VINTO-P1-07"),offer("CONVERSION","GAMBINI","VINTO-P1-11")];
 assert.equal(parseOperationOffers({offers:[...raw,raw[0]],captureEnabled:false})?.length,3);
 assert.equal(parseOperationOffers({offers:raw,captureEnabled:true}),null);
 assert.equal(parseOperationOffers({offers:[raw[0],{...raw[0],formVersion:6}],captureEnabled:false}),null);
 assert.equal(parseOperationOffers({offers:[{...raw[0],formVersion:0}],captureEnabled:false}),null);
 assert.ok(raw.every(supportsOperationOffer));
 assert.ok(supportsOperationOffer(offer("BOBINAS","MP3","VINTO-MP3-01")));
 assert.ok(!supportsOperationOffer(offer("BOBINAS","MP1","VINTO-MP3-01")));
 assert.ok(!supportsOperationOffer(offer("CONVERSION","MP1","VINTO-P1-03")));
});
test("all published supported forms for the single authorised started assignment",()=>{
 const forms=[offer("BOBINAS","MP1","VINTO-P1-03"),offer("BOBINAS","MP1","VINTO-P1-06")];
 const plan=planMachine(forms,single(a("a")),{line_execution:true,assignments:[{assignment_id:"a",status:"in_production"}]});
 assert.equal(plan.targets.length,2);assert.equal(plan.issue,undefined);
 const t=plan.targets[0];
 assert.equal(t.assignmentId,"a");assert.equal(t.articleCode,"10350");
 assert.ok(matchingOperationContext({article:"10350",date:"2026-12-23",shift:"DIA",order:"ot",line:"line"},t));
 assert.ok(!matchingOperationContext({article:"10350",date:"2026-12-23",shift:"DIA",order:"old",line:"line"},t));
 assert.notEqual(operationTargetKey(t),operationTargetKey({...t,formVersion:6}));
 assert.notEqual(operationTargetKey(t),operationTargetKey({...t,assignmentId:"next"}));
});
test("unstarted, stale, unavailable, finished and wrong-machine lines are never selected",()=>{
 const forms=[offer("BOBINAS","MP1","VINTO-P1-03")];
 for(const sel of [single(null),single(a("a"),true),single(a("a"),null),single({...a("a"),status:"finished"}),single(a("a","MP3"))])
  assert.equal(planMachine(forms,sel,legacy).targets.length,0);
 assert.equal(planMachine(forms,single(a("a")),{line_execution:true,assignments:[{assignment_id:"a",status:"enabled"}]}).targets.length,0);
});
test("multi-line only chooses uniquely started line; legacy ambiguity is not guessed",()=>{
 const forms=[offer("BOBINAS","MP1","VINTO-P1-03")];
 const selection:OperationSelection={kind:"multiple",lines:{current_shift:null,items:[{assignment:a("a"),stale:false},{assignment:a("b"),stale:false}]}};
 assert.equal(planMachine(forms,selection,legacy).targets.length,0);
 assert.equal(planMachine(forms,selection,{line_execution:true,assignments:[{assignment_id:"a",status:"planned"},{assignment_id:"b",status:"in_production"}]}).targets[0].assignmentId,"b");
 assert.equal(planMachine(forms,selection,{line_execution:true,assignments:[{assignment_id:"a",status:"in_production"},{assignment_id:"b",status:"in_production"}]}).targets.length,0);
});
