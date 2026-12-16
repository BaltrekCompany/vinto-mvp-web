# VINTO · P132_FIX_01 — Catálogo de químicos y paridad visual con mockup

**Fecha:** 14/12/2026. **Base inmutable desplegada:** `c994c49c642fbada6cc1ff0c19cd3d63cb7ce597` (RPB-01/P1-32). **Alcance:** correctivo de código sobre el formulario P1-32, SIN cambiar la BD ni producción.

## Hallazgos verificados

1. La tabla `vinto_master.quality_chemical` se creó en migración aditiva 0037. El informe de despliegue RPB01_DEPLOY_01 confirma que permanecía **vacía** tras el despliegue.
2. El endpoint `GET /api/quality/chemicals` requiere `quality.capture` y concesión efectiva P1-32 para esa máquina. 403 significa *sin concesión*, no *catálogo vacío*; 401 significa sesión faltante. Una lista `items: []` con HTTP 200 indica catálogo vacío. En despliegue se reportaron **0 concesiones** de P1-32.
3. El repositorio contiene códigos de materiales en `backend/app/p111_material_codes.json` y campos de consumo P1-31, pero **no se acreditó un catálogo histórico completo código + nombre de químicos** que pueda importarse automáticamente con procedencia fiable. Los ejemplos del mockup **no se insertan como registros oficiales**.
4. La interfaz anterior exigía seleccionar filas, generaba códigos `Q-...` automáticamente, mostraba un estilo blanco/gris ajeno al mockup y no exponía código editable. Administración también omitía P1-32 de `capture_policies()`, aunque su servicio de captura sí lo admitía.

## Correctivos implementados

- Vista P1-32 rehecha con cabecera `#123f32`, banda de OT / línea y PV / producto / gramaje / máquina / turno y fecha, tabla fija con **todas las entradas autorizadas del catálogo**, columnas Código, Químico / insumo, Caudal (ml/min), Consumo turno (kg), y botón verde de registro trazable. Pantalla horizontal desplazable en móvil.
- Cada químico se muestra una sola vez; solo se guardan las filas donde se completan **ambos** valores. No se envían filas vacías; se mantienen números no negativos con 3 decimales y máximo **20 filas por captura** por el contrato ya publicado de P1-32. No se calculan ni distribuyen consumos entre bobinas o turnos.
- Alta online con código y nombre suministrados por usuario autorizado, normalización estricta en servidor, serialización concurrente por código e identidad histórica estable. Duplicado mismo código y nombre = idempotente; mismo código con nombre diferente o registro inactivo = 409. **No crear códigos por hash**.
- Mensajes diferenciados 401, 403, catálogo vacío, 409 y error de conexión. Deshabilitar alta y captura offline.
- Administración reconoce P1-32 como `quality_by_bobbin` y lo puede ofrecer para concesiones efectivas de MP1/MP3. **No se otorgan grants por código ni se relaja la política server-side**.
- Se conserva el formulario v1 publicado, sus IDs, checksum y migración 0037; no hay migraciones nuevas.

## Verificación y salida

- CI del PR correctivo: pruebas unitarias de catálogo, integración PG17 con grants, snapshot e idempotencia; regresión Node de tabla/entrada código y nombre; TypeScript y flujos heredados. Comprobar **HEAD definitivo**, sin declarar PASS de commits anteriores.
- Preflight Claude Code en solo lectura: comprobar origen autorizado de inventario químico, permisos reales del usuario, catálogo actual y ausencia de códigos conflictivos. Si el negocio aprueba listado, dar de alta **con código y nombre oficiales** mediante API auditada, no con INSERT arbitrario. El mockup no es una instrucción de carga masiva automática.
- Tras CI PASS: workflow E2-D2 con SHA del correctivo, transferencia PowerShell SHA256, respaldo/rollback y despliegue mismo SHA frontend/backend. Sin tocar migraciones ni flags de otros módulos.
- QA del usuario: reproducir pantalla verde y contexto de bobina, alta código+nombre, comprobar tabla y entrada de consumos, historial, 403 usuario sin grant, accesibilidad móvil, sin contaminación entre OTs. La captura P1-32 sigue **solo online** y no se incorpora aún al PDF RPB-01.

**Estado del expediente:** EN DESARROLLO / NO DEPLOY hasta CI y QA.

## Decisión funcional aprobada — catálogo general VINTO (14/12/2026)

El usuario aprueba **mostrar los 51 materiales de clase `QUIMICOS` del catálogo oficial `lib/vinto/catalogs.ts`** en la tabla P1-32, y que cualquier alta autorizada con código y nombre se agregue al **catálogo general de artículos de VINTO** para su posterior reutilización. El mockup era referencial: no determina códigos ni nombres oficiales.

**Implementación:**
- Migración aditiva `0038_p132_official_chemical_master.sql`: materializa los 51 registros oficiales en `vinto_master.article` + `article_version` como clase `QUIMICOS`, mediante SQL idempotente de solo inserción, con guardas estrictas para coincidencias existentes (mismo código, nombre, clase, unidad y estado). No sobrescribe ninguno. Crea únicamente la clase y unidad faltantes cuando corresponda.
- Fuente contiene 50 insumos en KG y **1 en LT (código 9333, GASOLINA)**; se mantiene la unidad oficial sin conversión ni inferir kg. El código 9511 STRECHT FILM pertenece a SOBRE EMPAQUES y no integra los 51.
- La API GET del catálogo lee la clasificación más reciente del maestro persistente, incluyendo altas futuras del usuario, con fallback para posibles entradas históricas de `quality_chemical` no migradas. La API POST con autorización por máquina P1-32 y código+nombre inserta únicamente en el maestro común y rechaza códigos duplicados incompatibles; no escribe en `lib/vinto/catalogs.ts`, que es un snapshot generado.
- P1-32 valida cada UUID contra el maestro general o el catálogo legado, con snapshots y sin convertir unidades ni modificar la versión de formulario publicada. No amplia permisos, no habilita alta offline y no incorpora los consumos al PDF RPB-01.
- **CI y migración**: comprobar el SHA nuevo, pruebas PG17 de 51 registros y alta, conflicto 409 y permisos, y checksum de 0038. Antes de desplegar, Claude Code debe revisar en producción existencia de códigos homónimos, unidades, estado, permisos y health. Abortará ante divergencias; no forzar `0038` ni ejecutar INSERT manual si los datos difieren.

**Estado:** corrección de código aún en CI, producción sin cambios.

## Decisión funcional del cliente — 15/12/2026: receta completa y consumo en UM

- Catálogo **estático** del maestro general, sin alta manual de artículos desde P1-32. Expertus queda como futura fuente, sin integración en este incremento.
- Resolver el producto por la bobina/F3/OT histórica y mostrar **todos** sus materiales de MFRutaMaterialOP, incluidos químicos, fieltros, telas, celulosa y empaques; nunca mostrar los 51 químicos indiscriminadamente.
- Captura visual con solo **Código, Insumo, Caudal (ml/min), UM, Consumo turno UM**. Código, descripción y UM salen del maestro. No mostrar cantidad de receta ni MaterialUso.
- Filas vacías no se envían; para una fila registrada es obligatorio consumo turno UM y el caudal es opcional. Máximo 40 registros en formulario versión 2. La unidad se valida contra el maestro y no se convierte.
- La migración nueva `0039_p132_recipe_units_v2.sql` conserva P1-32 versión 1 inmutable y define versión 2 con `unidad_medida`, `consumo_turno_um` y `caudal_ml_min` opcional. **No modificar la definición ni checksum de v1.**
- El reporte RPB-01 agrupa consumos P1-32 por turno, producto, código de material y UM, mostrando **Cantidad total UM** en el apartado de insumos. **Peso total** de producción de bobinas permanece en kg por ser peso físico, no consumo de insumos.
- P1-31 sigue siendo un anexo de consumo diario por máquina; no imputar ficticiamente su consumo a producto o turno. P1-04 mantiene los subtotales de fibra en kg.
- Pendiente imprescindible antes de desplegar: validar el límite de capturas por bobina y el significado real de "consumo turno" para evitar doble conteo entre varias bobinas de un mismo turno, ejecutar CI PG17, revisar migración 0039 en base con maestro y formulario v1, y validar historia v1/v2 y PDF con unidades diferentes.
- CI PASS, DEPLOY PASS y QA PASS son compuertas distintas. El cambio **no está autorizado para despliegue** hasta CI y verificación técnica.


## PREFLIGHT 2026-12-16 UTC: BLOCKED (VPS, solo lectura)

- Producción: base c994c49c; 37 migraciones aplicadas; P1-32 v1 publicada, sin capturas.
- 269 productos con receta, 254 materiales únicos. Maestro anterior + 0038: 125 faltantes.
- Correctivo aditivo 0040: materialización sin sobrescritura de 125 artículos de lib/vinto/catalogs.ts (108 KG, 17 UN), con clase oficial, código, descripción y UM. NO modificar 0038/0039 ya fijadas por checksum; 0040 falla cerrado ante colisiones.
- Prueba nueva `test_p132_preflight_migrations.py`: base efímera PG17, importar referencia con v1 publicada, aplicar 0038/0039/0040, verificar cobertura de todos los códigos, preservación v1 e idempotencia; caso de integración captura/lectura/reintento de v2. El workflow P132 ejecuta dicha prueba.
- Corrección de reintento P1-32: reconstruir código del producto por la captura/OT persistida antes de validar contra receta.
- No desplegar hasta nueva ronda 27/27 CI PASS y segundo preflight VPS con 0 materiales faltantes. No afirmar QA funcional ni rollback seguro por CI.

### Decisiones funcionales pendientes (NO asumir)

1. **Consumo turno por bobina**: hoy el registro está vinculado a una bobina y el PDF suma todas las capturas por turno/producto/material/UM; registrar el total del turno en varias bobinas duplicaría resultados. Necesita decisión de propietario: (a) dato de consumo por bobina (suma válida) o (b) dato por turno/producto (una única captura por combinación, con bloqueo concurrente). Hasta entonces el PDF totalizado no está validado.
2. **Sin receta**: MP3 M3-3051, M3-3213, M3-3401, M3-3422, M3-3424 conservan 409 fail-closed; no inventar relaciones ni recurrir al maestro indiscriminado. Priorizar completar receta oficial.
3. **Rollback**: tras publicar P1-32 v2, el release previo c994c49c no es compatible. No usar `rollback.sh version c994c49c` como salida segura. Preparar release de recuperación compatible v2, con pruebas o plan de restauración transaccional documentado, antes de aplicar 0039. Respaldar, pero no hacer DROP/DELETE ni forzar reversión de definiciones publicadas.

**Estado:** `P132_FIX_01_PREFLIGHT=BLOCKED` hasta resolver decisiones, rollback, nuevo CI y nuevo preflight VPS. GitHub no modifica producción.
