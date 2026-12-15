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