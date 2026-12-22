# VINTO · Cambio adicional aprobado — Químicos de Calidad (P1-32)
Fecha: 2026-12-14 · Referencia funcional: Calidad > Ejecución > bobina > Controles e historial · Vinculación: RPB-01.

## Decisiones aprobadas por el responsable
**A — Correlativo:** asignar el siguiente libre. En el catálogo versionado inspeccionado, `VINTO-P1-31` está ocupado por «Consumo de químicos» de Producción y no existe `VINTO-P1-32`; reservar **VINTO-P1-32** como identificador propuesto, sujeto al preflight de unicidad en BD productiva antes de instalar.
**B — Reutilización:** los químicos añadidos online quedan registrados en catálogo persistente para capturas futuras. En offline NO se autoriza crear nuevos químicos; al pulsar «Agregar nuevo químico» mostrar «Para agregar un nuevo químico, conéctate y utiliza el modo online». La captura offline sí debe poder seleccionar químicos ya publicados/preparados, sin alterar el catálogo.
**C — Ubicación:** sector Calidad, opción «Ejecución»; botón «Registrar consumo de químicos» dentro de «Controles e historial» de cada bobina de MP1/MP3 que tenga el formulario publicado, con concesión individual efectiva emitida por ADM. Sin concesión no se muestra ni se admite el POST.

## Contrato funcional del formulario
- Nombre: **Consumo de químicos para Calidad**; código propuesto `VINTO-P1-32`; area `quality`; aplicado a la bobina identificada por UUID y su máquina/OT histórica, sin recuperar una OT activa distinta.
- Tabla editable por renglón: **Código**, **Químico / insumo**, **Caudal (ml/min)**, **Consumo Turno (kg)**.
- Selección mediante catálogo reutilizable en línea. El servidor asigna código/ID del químico al crearlo; código normalizado único en alcance de organización, evitando duplicados aun bajo concurrencia. No sobrescribir capturas históricas al renombrar/inactivar un químico. Conservar snapshot de código y descripción en cada captura.
- El selector muestra solo insumos activos; los históricos siguen siendo legibles. Validar decimales como valores no negativos con precisión explícita; rechazar cantidades vacías en filas usadas. No inferir factor ml→kg sin densidad confirmada.
- Botón «Agregar nuevo químico» permite crear online sin abandonar la captura y añade el insumo al selector, con validación de duplicados y permisos administrativos pertinentes. **No** permitir creación por la API offline ni por sincronizaciones diferidas.
- Offline: la misma tabla usa referencias firmadas ya preparadas; botón de alta visible pero no ejecuta una mutación, devuelve el mensaje aprobado. Cola cifrada, identidad del autor, idempotencia y autorización del formulario se verifican al sincronizar.
- Una captura de consumo **no decide liberación/rechazo** y no cambia datos F3 ni permisos de producción.

## Integración técnica y compuertas
1. Validar el correlativo en `vinto_config.form` y versiones, las concesiones por máquina y la semántica `quality.bobbin.capture` actual. Reutilizar la ruta autenticada `/api/quality/bobbins/{bobbin_id}/captures` solo si su contrato puede soportar filas repetibles; la implementación actual de `_prepare_values` rechaza grupos y el allowlist excluye P1-32, por lo que deben ampliarse **deliberadamente** ambos con pruebas. No publicar un formulario que el receptor rechaza.
2. Catálogo químico nuevo aditivo, con índice de unicidad normalizada, permisos y transacción atómica; migración posterior a `0036` que no altere tablas existentes. Preflight en PostgreSQL 17 y segunda ejecución segura del instalador según convenciones del repo. Actualizar `seed_data/manifest.json`, checksums y conteos si la incorporación del formulario pasa por el bundle: el cargador rechaza archivos ajenos o hashes obsoletos.
3. Exponer la oferta solo cuando `area=quality`, máquina asociada y grant efectivo; añadir botón en `quality-bobbin-inbox.tsx` y pantalla de captura/historial. Mostrar estado online/offline de forma consistente.
4. Agregar P1-32 al contrato de autoridad de Calidad Offline, preparación de referencias, editor y receptor; **no** incluir permisos de creación de químicos en el sobre firmado ni aceptar catálogo client-side como fuente de verdad.
5. Reporte RPB-01: preservar lectura histórica P1-31 como anexo *diario* sin convertirla a consumos por turno. A partir de P1-32, incluir consumos por fecha/máquina/turno según el contexto de la bobina, **sin multiplicar** el mismo consumo si hay varias bobinas en ese turno. Definir/validar si la captura registra consumo del turno completo o consumo asociado individualmente a esa bobina antes de sumar en PDF; no deducirlo del mero lugar visual del botón.
6. Pruebas: concesión ADM y acceso denegado, MP1/MP3, bobina histórica, alta reusable online, duplicado concurrente, offline sin alta (incluido intento malicioso POST), selección desde paquete firmado, capturas y reintentos idempotentes, aislamiento OT/autor, valores decimales, informe PDF y compatibilidad de migraciones.
7. Mantener todo el desarrollo del formulario como **un único incremento y expediente**; no desplegar hasta CI completo PASS, preflight y aprobación de artefacto. VPS/Claude Code según metodología existente.

## Estado
**Decisiones funcionales: APROBADAS. Implementación: PENDIENTE. No se modificaron esquema, permisos ni producción al registrar estas decisiones.** La reserva del código es provisional hasta verificación contra BD real.

## Avance real del incremento (14/12/2026)
- Migración aditiva `0037_quality_chemical_catalog.sql` creada (pendiente de ejecutar y verificar en PostgreSQL 17).
- API base de consulta y alta online en `backend/app/quality/chemical_catalog.py`, con verificación de `quality.capture` más concesión efectiva P1-32 por máquina, normalización de códigos e idempotencia de alta por código.
- Router registrado en `backend/app/main.py`, y prueba básica `backend/tests/test_quality_chemical_catalog.py` añadida.
- **Pendiente bloqueante**: publicar definición P1-32 validando manifest y checksum, integrar captura en `quality.capture_service`/panel por bobina, restringir alta al modo online, completar contrato de Calidad Offline y conectar reporte RPB-01 sin duplicar consumo de turno.
- **Veredicto: PARTIAL / NO DEPLOY**. No se ha ejecutado migración ni validado CI o móvil; mantener producción sin cambios.

## Continuidad GitHub — 14/12/2026 (correccion CI previa a P1-32 integral)
- Se diagnostico el fallo comun de las regresiones PG17: inventarios estaticos seguian tratando `0036` como ultima migracion despues de anadir `0037`. El ensayo de migraciones si aplico `0037` en la base efimera; el fallo era una asercion desactualizada.
- Correccion en `backend/tests/test_sector_scope.py`: pin explicito del nombre y SHA256 existente de `0037_quality_chemical_catalog.sql`, conservando intactos los anteriores.
- Correccion en `.github/workflows/foff03-pg17-receiver.yml`: ventana relativa de migraciones ajustada para inspeccionar el mismo bloque historico con `0037` presente.
- Commits: `669e919ed3193886bcdac4e1b4b38525c905459b` y `c4c1ddb77aa53ea7b1fd780e4085d2ddfb31ac07`.
- Ningun cambio de VPS, datos reales ni publicacion del formulario. CI del ultimo commit pendiente de resultado: no declarar PASS hasta verificar todos los checks del HEAD.
- BLOQUEANTES FUNCIONALES sin modificar: resolver campo codigo de quimico (generacion servidor vs entrada manual), definir alcance de consumo por bobina frente a turno para RPB-01, publicar P1-32 con manifest y hashes, receptor de filas repetibles y snapshots de catalogo, gates efectivos ADM, interfaz/historial, preparacion offline y pruebas de idempotencia.

## Implementación online y compuertas — 14/12/2026

**Avance en el PR #288 (sin desplegar):**
- Alta de químicos online: el cliente entrega únicamente nombre y máquina; el backend asigna código estable Q- derivado del nombre normalizado, exige concesión efectiva `VINTO-P1-32` y serializa las altas concurrentes. No se permite `code` suministrado por el cliente.
- Definición oficial `backend/seed_data/forms/VINTO-P1-32.json` publicada EN EL BUNDLE del código, no en la base productiva. MP1/MP3; grupo repetible `quimicos`, 1 a 20 filas. `backend/seed_data/manifest.json` actualizado con huellas y conteos. Migración aditiva 0037 inalterada.
- Captura por bobina: política positiva extendida exclusivamente a P1-32, validación del UUID de químico, snapshots exactos de código/nombre, decimales no negativos con 3 cifras máximas, rechazo de duplicados, inserción transaccional de filas y reintento idempotente por `capture_id`. Origen de OT, máquina y turno es la captura histórica de la bobina; ninguna mutación de liberación.
- Seguridad: el router fuerza autorización `enforce` del motor MF-13 para P1-32, aunque el modo legado esté en `off`; disponibilidad de la pantalla depende del grant efectivo retornado por backend y permiso de Calidad. El permiso ADM no se concede automáticamente en GitHub.
- Interfaz online `components/vinto/quality-chemical-capture.tsx` montada en `app/page.tsx` y ofertada en el desplegable de bobina elegible. Historial con visor estricto y valores persistidos, sin conversión ml/min a kg ni sumas entre bobinas.
- Pruebas incorporadas: normalización de catálogo, integridad del bundle y decimales, pruebas PostgreSQL 17 de concesiones y reintentos, guardas de interfaz, tipado TS. Workflow dedicado `.github/workflows/p132-quality-chemicals.yml`.
- Correcciones adicionales de CI: test de checksum del bundle renovado, identidad de migraciones FOFF-03 independiente de los archivos posteriores y ajustes de lint React.

**Bloqueantes para publicar:**
1. **CI PASS sobre SHA definitivo**: aún sin verificación completa en el último commit. Corregir los fallos que aparezcan; no usar los checks de commits anteriores como aprobación.
2. **Offline de P1-32 no implementado**: pantalla deja explícitamente bloqueada la captura sin red. Hace falta paquete firmado de permisos/referencias químicas, editor cifrado y cola/sincronización aislada por OT, usuario y bobina, sin alta offline.
3. **RPB-01 no incorpora P1-32 todavía**: confirmar semántica del consumo de turno asociado a varias bobinas antes de contabilizar, evitando multiplicación. La visualización histórica sí existe.
4. Preflight del correlativo `VINTO-P1-32` en la BD productiva, concesiones ADM y migración 0037; el despliegue real sigue siendo responsabilidad de Claude Code en VPS mediante artefacto por SHA exacto.

**Estado: PARTIAL / NO DEPLOY / PR EN BORRADOR.** Estos commits no modificaron VPS, datos productivos ni formularios realmente publicados en producción.
