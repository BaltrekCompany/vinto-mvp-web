import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const read = (path) => readFileSync(new URL("../"+path, import.meta.url), "utf8");

test("Bobinas workspace is reachable from the unified offline entry", () => {
  const entry = read("app/page.tsx");
  const selector = read("components/vinto/foff-operation-workspace.tsx");
  const workspace = read("components/vinto/foff-bobinas-workspace.tsx");
  assert.match(entry, /<OperationOfflineWorkspace\b/);
  assert.match(selector, /import\s*\{BobinasOfflineWorkspace\}\s*from\s*["']@\/components\/vinto\/foff-bobinas-workspace["']/);
  assert.match(selector, /sector==="BOBINAS"&&<BobinasOfflineWorkspace\s+online=\{online\}\s+access=\{access\}\s*\/>/);
  assert.doesNotMatch(selector, /Bobinas Offline todav[ií]a no est[aá] habilitado|La captura offline de Bobinas todav[ií]a no est[aá] habilitada/);
  assert.match(workspace, /data-foff-bobinas="workspace"/);
});

test("ambiguous legacy Bobinas line retains explicit online preparation fallback", () => {
  const page = read("app/page.tsx");
  const prep = read("components/vinto/foff-bobinas-preparation.tsx");
  assert.match(page, /import\s*\{\s*BobinasOfflinePreparation\s*\}\s*from\s*["']@\/components\/vinto\/foff-bobinas-preparation["']/);
  assert.match(page, /bobinasFront && canCapture && bobEligibleMachine && execState\.kind === "check" && execState\.check\.ok/);
  assert.match(page, /selectedContextAllowed\(executionSnapshot, operation\.data, execState\.check\.context\.assignmentId\)/);
  assert.match(page, /!executionSnapshot\.line_execution && operation\.data\.kind === "multiple"/);
  assert.match(page, /<BobinasOfflinePreparation\s+key=\{/);
  assert.match(page, /assignmentId=\{execState\.check\.context\.assignmentId\}\s+machineCode=\{machine\}/);
  assert.match(page, /bobEligibleMachine\.bobbin_forms/);
  assert.match(page, /\.filter\(f=>f\.eligible===true\)/);
  assert.match(prep, /data-foff-bobinas="preparation"/);
  for (const code of ["VINTO-P1-01","VINTO-P1-02","VINTO-P1-03","VINTO-P1-04","VINTO-P1-05","VINTO-P1-06","VINTO-P1-31","VINTO-MP3-01"]) {
    assert.ok(prep.includes(code), "Missing "+code);
  }
});
