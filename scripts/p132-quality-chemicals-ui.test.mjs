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
    assert.match(form, /Los materiales se obtienen de la receta del producto/);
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
    assert.match(service, /_validate_p132\(connection, clean, article_code/);
    assert.match(service, /cs\._insert_groups/);
    assert.match(router, /body\.form_code == capture_service\.P132_FORM/);
});

test("P1-32 displays all recipe materials without catalog creation", () => {
    const form = read("components/vinto/quality-chemical-capture.tsx");
    const admin = read("backend/app/admin/catalog.py");
    assert.match(form, /Materiales e insumos de la receta del producto/);
    assert.match(form, /bg-\[#123f32\]/);
    assert.match(form, /Línea \/ PV/);
    assert.match(form, /Gramaje/);
    assert.match(form, /visibleCatalog\.map\(c => <tr/);
    assert.doesNotMatch(form, /<select/);
    assert.doesNotMatch(form, /newCode|addChemical|Añadir químico/);
    assert.match(form, /Consumo turno UM/);
    assert.match(form, /<th className="p-3">UM<\/th>/);
    assert.match(form, /unidad_medida: chemical.unit/);
    assert.match(form, /RECIPES_BY_PRODUCT/);
    assert.match(form, /result\.status === 403/);
    assert.match(form, /result\.data\.length === 0/);
    assert.match(admin, /CHEMICAL_BOBBIN_FORM_CODES/);
});

test("P1-32 backend reads entire recipe including fabrics and pulp", () => {
    const catalog = read("backend/app/quality/chemical_catalog.py");
    const captures = read("backend/app/quality/capture_service.py");
    assert.match(catalog, /_historical_product_code/);
    assert.match(catalog, /recipe_codes\(\)/);
    assert.doesNotMatch(catalog, /cls\.code='QUIMICOS'/);
    assert.doesNotMatch(catalog, /@router\.post/);
    assert.match(captures, /material\[0\] not in allowed/);
    assert.match(captures, /context\.assignment_id/);
});

test("P1-32 only records selected rows and optional flow in native UM", () => {
    const form = read("components/vinto/quality-chemical-capture.tsx");
    const service = read("backend/app/quality/capture_service.py");
    const migration = read("backend/migrations/0039_p132_recipe_units_v2.sql");
    assert.match(form, /selected.length < 1 \|\| selected.length > 40/);
    assert.match(form, /flow \? \{ caudal_ml_min: flow \} : \{\}/);
    assert.match(form, /consumo_turno_um: usage/);
    assert.match(service, /row.get\("unidad_medida"\) != material\[2\]/);
    assert.match(migration, /version_number=2/);
    assert.match(migration, /'draft'/);
});
