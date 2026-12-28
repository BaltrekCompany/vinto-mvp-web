// CV-P113-01: contrato productivo v3. El historial v1/v2 se mantiene en legacy.
import { defineCandidateForm, type CandidateDraft, type FieldSpec } from "./candidate-form.ts";
import { hasMatchingUnit, BALANCE_KEYS, type UnitMap } from "./conversion-material-units.ts";
import { isRec, parseCaptureListOf, parseSubmissionOf } from "./capture-core.ts";
import { materialOptionsFor } from "./p1-11-v3.ts";
import { P113_FIELDS, P1_13_CODE } from "./p1-13.ts";
import { calculatedConsumption } from "./p1-11-v3.ts";
export { calculatedConsumption, materialOptionsFor };

export const P113_V3_FIELDS: readonly FieldSpec[] = [
    { key: "tipo_bobina", label: "Tipo de bobina", kind: "text", required: true, sinceVersion: 3 },
    { key: "numero_bobina", label: "N.º bobina", kind: "text", required: true, sinceVersion: 3 },
    { key: "saldo_inicial_kg", label: "Saldo inicial", kind: "decimal", required: true, sinceVersion: 3 },
    { key: "ingreso_kg", label: "Ingreso", kind: "decimal", required: true, sinceVersion: 3 },
    { key: "saldo_final_kg", label: "Saldo final", kind: "decimal", required: true, sinceVersion: 3 },
    { key: "cantidad_jabas", label: "Cantidad de jabas", kind: "integer", required: true, sinceVersion: 3 },
    { key: "hora_inicio", label: "Hora inicio pallet", kind: "time", required: true, sinceVersion: 2 },
    { key: "hora_fin", label: "Hora fin pallet", kind: "time", required: true, sinceVersion: 2 },
    { key: "observaciones", label: "Observaciones", kind: "textarea", required: false, sinceVersion: 3 },
];
export const P113_LEGACY_FIELDS: readonly FieldSpec[] =
    P113_FIELDS.filter(field => !P113_V3_FIELDS.some(current => current.key === field.key));
const base = defineCandidateForm(P1_13_CODE, P113_V3_FIELDS, { legacy: P113_LEGACY_FIELDS });
export const P113_V3 = {
    ...base,
    createAttempt: (...args: Parameters<typeof base.createAttempt>): ReturnType<typeof base.createAttempt> => {
        const quantity = (args[0].cantidad_jabas ?? "").trim();
        if (!/^\d{1,9}$/.test(quantity) || Number(quantity) < 1) {
            return { ok: false, errors: ["Cantidad de jabas: debe ser un entero positivo."] };
        }
        return base.createAttempt(...args);
    },
};
// CV-P113-02: la v4 solo exige tipo de bobina y numero de bobina.
// La definicion v3 se mantiene para el contrato historico del formulario.
export const P113_V4_FIELDS: readonly FieldSpec[] = P113_V3_FIELDS.map(field => ({
    ...field,
    required: field.key === "tipo_bobina" || field.key === "numero_bobina",
}));
const v4Base = defineCandidateForm(P1_13_CODE, P113_V4_FIELDS, { legacy: P113_LEGACY_FIELDS });
export const P113_V4 = {
    ...v4Base,
    createAttempt: (...args: Parameters<typeof v4Base.createAttempt>): ReturnType<typeof v4Base.createAttempt> => {
        const quantity = (args[0].cantidad_jabas ?? "").trim();
        if (quantity && (!/^\d{1,9}$/.test(quantity) || Number(quantity) < 1)) {
            return { ok: false, errors: ["Cantidad de jabas: si se indica, debe ser un entero positivo."] };
        }
        return v4Base.createAttempt(...args);
    },
};
export function checkP113Recipe(draft: CandidateDraft, productCode: string): string | null {
    const materials = materialOptionsFor(productCode);
    if (materials.length === 0) return "El producto de la OT no tiene receta. No se puede registrar.";
    if (!materials.some(item => item.code === (draft.tipo_bobina ?? "").trim()))
        return "Tipo de bobina: selecciona un material de la receta del producto de la OT.";
    return null;
}


// V5 captures retain the master UM; old fields are read only for historical rows.
export const P113_V5_FIELDS: readonly FieldSpec[] = [
    ...P113_V4_FIELDS.map(field => field.key.endsWith("_kg") ?
        { ...field, key: field.key.replace("_kg", "_um"), sinceVersion: 5 } : field),
    { key: "unidad_medida", label: "UM", kind: "text", required: true, sinceVersion: 5 },
];
const v5Base = defineCandidateForm(P1_13_CODE, P113_V5_FIELDS, {
    legacy: [...P113_LEGACY_FIELDS, ...P113_V4_FIELDS.filter(f=>f.key.endsWith("_kg")).map(f=>({...f,label:f.label+" (kg)"}))],
});
export const P113_V5 = {
    ...v5Base,
    createAttempt: (...args: Parameters<typeof v5Base.createAttempt>): ReturnType<typeof v5Base.createAttempt> => {
        const quantity = (args[0].cantidad_jabas ?? "").trim();
        if (quantity && (!/^\d{1,9}$/.test(quantity) || Number(quantity) < 1))
            return {ok:false,errors:["Cantidad de jabas: si se indica, debe ser un entero positivo."]};
        return v5Base.createAttempt(...args);
    },
};
export const checkP113Unit = (draft: CandidateDraft, units: UnitMap): string | null =>
    hasMatchingUnit(draft,"tipo_bobina",units) ? null : "Selecciona un material con UM vigente del maestro.";


// V6: production can be entered independently of coil consumption. Historical
// capture parsing is delegated to the unchanged v5 contract.
export const P113_V6_FIELDS: readonly FieldSpec[] = P113_V5_FIELDS.map(field => ({
    ...field, required: ["tipo_bobina","numero_bobina","unidad_medida"].includes(field.key) ? false : field.required,
}));
const v6Base = defineCandidateForm(P1_13_CODE, P113_V6_FIELDS, {legacy:P113_V5.legacy});
export const checkP113V6Unit = (draft: Readonly<Record<string,unknown>>, units: UnitMap): string | null => {
    const present=(value:unknown)=>value!==undefined&&value!==null&&String(value).trim()!=="";
    if (!present(draft.tipo_bobina)) {
        if (present(draft.unidad_medida)||BALANCE_KEYS.some(key=>present(draft[key+"_um"])))
            return "Selecciona material y UM para registrar consumo.";
        return Object.values(draft).some(present)?null:"Registra al menos un dato.";
    }
    return hasMatchingUnit(draft,"tipo_bobina",units)?null:"Selecciona un material con UM vigente del maestro.";
};
const parseV6Capture = (value:unknown) => {
    if (!isRec(value)||!isRec(value.form)||typeof value.form.version_number!=="number") return null;
    return value.form.version_number>=6?v6Base.parseCapture(value):P113_V5.parseCapture(value);
};
export const P113_V6 = {
    ...v6Base,
    parseCapture:parseV6Capture,
    parseValues:(value:unknown, version?:number)=>version!==undefined&&version<6?P113_V5.parseValues(value,version):v6Base.parseValues(value,version),
    parseSubmission:(value:unknown)=>parseSubmissionOf(value,parseV6Capture),
    parseList:(value:unknown)=>parseCaptureListOf(value,parseV6Capture),
    createAttempt: (...args: Parameters<typeof v6Base.createAttempt>): ReturnType<typeof v6Base.createAttempt> => {
        const quantity=(args[0].cantidad_jabas??"").trim();
        if(quantity&&(!/^\d{1,9}$/.test(quantity)||Number(quantity)<1))
            return {ok:false,errors:["Cantidad de jabas: si se indica, debe ser un entero positivo."]};
        if (!Object.values(args[0]).some(value=>value.trim()!==""))
            return {ok:false,errors:["Registra al menos un dato."]};
        return v6Base.createAttempt(...args);
    },
};
