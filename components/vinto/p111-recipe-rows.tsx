"use client";
import {errorsFor,type RowDraft,type RowError} from "@/lib/vinto/capture-groups";
import {P111_V4_GROUPS,calculatedConsumption} from "@/lib/vinto/p1-11-v3";
import {balanceKey,consumptionDisplay,type ConsumptionMaterial} from "@/lib/vinto/conversion-material-units";
const ROW_FIELDS = [
    { key: "numero_bobina", label: "N.º bobina" },
    { key: "saldo_inicial_kg", label: "Saldo inicial" },
    { key: "ingreso_kg", label: "Ingreso" },
    { key: "saldo_final_kg", label: "Saldo final" },
] as const;
const positions = P111_V4_GROUPS[0].fields[0].options ?? [];

type Props={rows:readonly RowDraft[];materials:readonly ConsumptionMaterial[];version?:number;productCode:string;locked:boolean;errors:RowError[];updateCell:(rowKey:string,key:string,value:string)=>void};
export function P111RecipeRows({rows,materials,productCode,locked,errors,updateCell,version=4}:Props){
 return <>            <h2 className="text-lg font-black">Bobinas e insumos consumidos</h2>
            <p className="mt-1 text-sm text-slate-700">El consumo físico se calcula: saldo inicial + ingreso − saldo final. La merma se registra por separado.</p>
            <p className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-950">
                La posición 1 es obligatoria. Las posiciones 2 y 3 son opcionales. Los tres saldos son opcionales en todas las posiciones; si están vacíos, cuentan como 0 solo para el consumo calculado.
            </p>
            {version>=5&&<p className="mt-2 text-sm text-slate-700">Selecciona el material antes de ingresar saldos. Si cambias el material o su UM, los saldos de esa posición se limpian para evitar reinterpretar cantidades.</p>}
            {materials.length === 0 && <p role="alert" className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
                El producto {productCode} no tiene materiales asociados en el catálogo. Se bloquea el registro; no se muestran materiales de otros productos.
            </p>}
            {errorsFor(errors, "bobinas", null).map(error => <p role="alert" key={error} className="mt-2 text-sm text-red-700">{error}</p>)}
            <div className="mt-4 space-y-4">
                {rows.map((row, i) => { const unit=version>=5?row.cells.unidad_medida:"kg"; return <div key={row.rowKey} className="overflow-x-auto rounded-xl border border-slate-300 bg-white p-4" data-p111-row={i + 1}>
                    <div className="mb-3 flex items-center gap-2 text-sm">
                        <span className="rounded bg-emerald-100 px-3 py-1 font-black text-emerald-950">Posición {i + 1}</span>
                        <span className="rounded bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-700">{i === 0 ? "Obligatoria" : "Opcional"}</span>
                    </div>
                    <div className="grid min-w-[1210px] grid-cols-[150px_minmax(240px,2fr)_140px_130px_130px_130px_140px] items-end gap-3">
                        <label className="block text-xs font-semibold text-slate-900">Posición {i === 0 ? "*" : ""}
                            <select data-field="posicion" value={row.cells.posicion ?? ""} disabled={locked}
                                onChange={e => updateCell(row.rowKey, "posicion", e.target.value)}
                                className="mt-2 h-10 w-full rounded-md border border-slate-300 bg-white px-2 text-sm">
                                <option value="">Seleccionar…</option>{positions.map(option =>
                                    <option key={option.value} value={option.value}>{option.label}</option>)}
                            </select>
                        </label>
                        <label className="block text-xs font-semibold text-slate-900">Tipo según receta {i === 0 ? "*" : ""}
                            <span className="ml-1 font-normal text-slate-500">(producto {productCode})</span>
                            <select data-field="tipo_material" value={row.cells.tipo_material ?? ""} disabled={locked || materials.length === 0}
                                onChange={e => updateCell(row.rowKey, "tipo_material", e.target.value)}
                                className="mt-2 h-10 w-full rounded-md border border-slate-300 bg-white px-2 text-sm">
                                <option value="">Seleccionar…</option>{materials.map(item =>
                                    <option key={item.code} value={item.code}>{item.code} · {item.name}{version>=5&&item.unit?" · "+item.unit:""}</option>)}
                            </select>
                        </label>
                        {ROW_FIELDS.map(field => {const key=field.key==="numero_bobina"?field.key:balanceKey(field.key.replace("_kg",""),version);return <label key={field.key} className="block text-xs font-semibold text-slate-900">
                            {field.label} {i === 0 && field.key === "numero_bobina" ? "*" : ""}
                            <span className="relative mt-2 block">
                                <input data-field={key} type="text" inputMode={field.key === "numero_bobina" ? "text" : "decimal"}
                                    value={row.cells[key] ?? ""} disabled={locked || (version>=5 && field.key!=="numero_bobina" && !unit)}
                                    onChange={e => updateCell(row.rowKey, key, e.target.value)}
                                    className="h-10 w-full rounded-md border border-slate-300 bg-white px-2 pr-7 text-sm text-slate-950"/>
                                {field.key !== "numero_bobina" && <span className="pointer-events-none absolute right-2 top-3 text-xs text-slate-500">{unit || "—"}</span>}
                            </span>
                        </label>})}
                        <div className="text-xs font-semibold text-slate-900">Consumo calculado
                            <output data-consumo={i + 1} className="mt-2 flex h-10 items-center rounded-md border border-blue-200 bg-blue-50 px-3 text-base font-black text-slate-950">
                                {version>=5 ? <>{consumptionDisplay(row.cells,version)}</> : <>{calculatedConsumption(row.cells)}</>}
                            </output>
                        </div>
                    </div>
                    {errorsFor(errors, "bobinas", i + 1).length > 0 && <div role="alert" className="mt-3 rounded bg-red-50 p-3 text-sm text-red-800">
                        {errorsFor(errors, "bobinas", i + 1).map(message => <p key={message}>{message}</p>)}
                    </div>}
                </div>})}
            </div>
</>;
}
