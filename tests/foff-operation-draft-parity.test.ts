import test from "node:test";
import assert from "node:assert/strict";
import {saveBobinasDraft} from "../lib/vinto/foff-bobinas-draft-store.ts";
import {saveRebobinadoDraft} from "../lib/vinto/foff-rebobinado-draft-store.ts";
import {BOBINAS_OFFLINE_FORMS} from "../lib/vinto/foff-bobinas-local-navigation.ts";
import {REBOBINADO_OFFLINE_FORMS} from "../lib/vinto/foff-rebobinado-local-navigation.ts";

test("every advertised Bobinas/Rebobinado form can pass draft validation", async () => {
  const key=await crypto.subtle.generateKey({name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
  const input={
    identity:{ownerId:crypto.randomUUID(),deviceKey:crypto.randomUUID()},
    key,preparationId:crypto.randomUUID(),assignmentId:crypto.randomUUID(),
    captureId:crypto.randomUUID(),formVersion:2,expectedRevision:0,values:{}
  };
  // This Node test has no IndexedDB. Valid forms reach storage (fail closed);
  // unsupported codes must be rejected before encryption and storage.
  for(const formCode of BOBINAS_OFFLINE_FORMS)
    await assert.rejects(saveBobinasDraft({...input,machineCode:"MP1",formCode}),/foff_bobinas_draft_unavailable/);
  for(const formCode of REBOBINADO_OFFLINE_FORMS)
    await assert.rejects(saveRebobinadoDraft({...input,machineCode:"COPASA",formCode}),/foff_rebobinado_draft_unavailable/);
  await assert.rejects(saveBobinasDraft({...input,machineCode:"MP1",formCode:"VINTO-P1-99"}),/foff_bobinas_draft_invalid/);
  await assert.rejects(saveRebobinadoDraft({...input,machineCode:"COPASA",formCode:"VINTO-P1-99"}),/foff_rebobinado_draft_invalid/);
});
