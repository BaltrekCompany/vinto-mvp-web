import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = file => readFileSync(file,"utf8");
test("P1-32 mounted in Calidad execution and restricted by backend eligibility", () => {
    const home = read("app/page.tsx");
    const inbox = read("components/vinto/quality-bobbin-inbox.tsx");
    assert.match(home, /<QualityChemicalCapture /);
    assert.match(home, /f\.code === "VINTO-P1-32" && f\.eligible === true/);
    assert.match(inbox, /chemicalOffers\?\.\(i\.bobbin\.machine\.code\)/);
    assert.match(inbox, /onRegisterChemicals\?\.\(i\)/);
});
test("P1-32 does not register offline or invent cross-bobbin or shift totals", () => {
    const form = read("components/vinto/quality-chemical-capture.tsx");
    assert.match(form, /Para agregar un nuevo químico, conéctate y utiliza el modo online/);
    assert.match(form, /if \(sending\.current \|\| !online\)/);
    assert.match(form, /current\.bobbinId !== bobbinId/);
    assert.match(form, /setPending\(current\)/);
    assert.match(form, /_groups: \{ quimicos: detail \}/);
    assert.doesNotMatch(form, /localStorage/);
});
test("P1-32 owns separate history detail, validated chemical IDs and protected API", () => {
    const history = read("components/vinto/quality-bobbin-history.tsx");
    const service = read("backend/app/quality/capture_service.py");
    const router = read("backend/app/quality/router.py");
    assert.match(history, /entry\.kind === "chemical"/);
    assert.match(service, /_validate_p132\(connection, clean\)/);
    assert.match(service, /cs\._insert_groups/);
    assert.match(router, /body\.form_code == capture_service\.P132_FORM/);
});

test("P1-32 uses fixed chemical rows with the original green context and manual code/name", () => {
    const form = read("components/vinto/quality-chemical-capture.tsx");
    const admin = read("backend/app/admin/catalog.py");
    assert.match(form, /Químicos e insumos fijos/);
    assert.match(form, /bg-\[#123f32\]/);
    assert.match(form, /Línea \/ PV/);
    assert.match(form, /Gramaje/);
    assert.match(form, /catalog\.map\(c => <tr/);
    assert.doesNotMatch(form, /<select/);
    assert.match(form, /newCode/);
    assert.match(form, /body: \{ machine_code: machineCode, code, name \}/);
    assert.match(form, /result\.status === 403/);
    assert.match(form, /result\.data\.length === 0/);
    assert.match(admin, /CHEMICAL_BOBBIN_FORM_CODES/);
});
