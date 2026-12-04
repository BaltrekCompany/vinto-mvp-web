# FOFF-07 — Bobinas Offline · expediente técnico consolidado
Fecha: 2026-12-03 · Rama: `feature/foff07-bobinas-offline-20261203` · Base productiva: `aaa0235ba7546fcfb14fa11df92d4fdb1a1e4aba` (FOFF-06).

## Decisión de entrega
**NO GO para despliegue integral y para activar flags** hasta resolver y probar los bloqueantes indicados. Este expediente es único para FOFF-07; no abrir PR por subincremento. GitHub concentra código, CI y artefactos; Claude Code realiza cualquier migración o despliegue VPS posterior a un CI PASS y autorización de salida.

## Trabajo presente en la rama
- Preparación autenticada para formularios centrales P1-01, P1-02, P1-04, P1-05, P1-31 y MP3-01, respetando concesión de máquina y versión publicada.
- Envolventes independientes firmadas Ed25519 para preparación y autoridad de captura; reutilización de las claves ya enroladas, segregando dominios.
- Perfil local cifrado, borradores, cola, sincronización y reconciliación; revisión durable e inmutable de capturas expiradas o de contexto obsoleto.
- Proyección de preparaciones firmadas del día operativo VINTO, escogiendo la asignación firmada más reciente por máquina para evitar OT históricas y tarjetas duplicadas.
- Migración aditiva `0036_offline_bobinas_review.sql` sobre secuencia existente `0032`–`0035`, con concesión condicional para `vinto_app`.

## Bloqueantes comprobados en revisión de código
1. **F3 / P1-03 no está implementado en offline**. `BOBINAS_CODES` y el editor lo excluyen expresamente. F3 crea bobina y estado de Calidad en una operación transaccional diferenciada; no enrutarlo como captura central sin un contrato de idempotencia por bobina, validación de genealogía, referencias y rollback atómico. Requiere receptor específico y pruebas de concurrencia/reintento.
2. **Cobertura por máquina incompleta hasta contrastar datos reales**. El código solo permite seis códigos; las concesiones y versiones efectivas de todas las máquinas deben inventariarse a partir del contrato de `production_machines`, diferenciando formularios centrales y vinculados a bobina.
3. **Sin pruebas FOFF-07 incorporadas en la rama revisada**. Exigir suites de preparación, firma, expiración, duplicado, nueva OT, autorización revocada, reintento, 202 vs captura real, siete contratos y CI PostgreSQL 17. No afirmar PASS sin evidencia de ejecuciones.
4. **Preparación manual aún necesaria**. Existe botón “Preparar todos los formularios”; no está implementada una preparación automática por transición de OT. No omitir enrolamiento, clave local o validación autenticada.
5. **Solo se puede identificar la última OT firmada en el dispositivo cuando no hay red**. El cliente no puede descubrir una nueva OT publicada en servidor sin conectividad: al reconectar, refrescar el contexto antes de anunciar vigencia y no reutilizar sobre una OT nueva.

## Matriz de aceptación para el mismo PR
- Cada máquina muestra exactamente sus formularios efectivamente autorizados y la versión publicada; no aparecen formularios de otra máquina.
- OT A → OT B: desaparición de A del listado visible, preservando cifrados sus pendientes para conciliación; sin confundir desaparición visual con borrado.
- “Preparar todos” dos veces en la misma OT: sin tarjetas repetidas; una misma captura sincronizada dos veces: una sola captura operativa.
- Reintentos de F3 tras timeout: **una sola bobina, un solo estado de Calidad** y recibo de idempotencia consistente.
- Pérdida de conectividad, recarga y reinicio móvil: borradores cifrados y pendientes íntegros; sincronización exclusivamente por autor original y permisos actuales.
- Migración 0036 ensayada con 0032–0035 existentes y en PostgreSQL 17 limpio, sin colisiones ni modificación destructiva; backend y frontend CI completos.
- Flags `OFFLINE_BOBINAS_PREPARATION_ENABLED` y `OFFLINE_BOBINAS_CAPTURE_ENABLED` permanecen OFF hasta aceptación.

## Pautas de cierre y despliegue
1. Completar F3 y el inventario de formularios de todas las máquinas en **esta misma rama**.
2. Añadir pruebas automatizadas de seguridad, idempotencia, referencia, OT y migraciones; resolver fallos antes de reejecutar CI largo.
3. Confirmar CI íntegro, hashes de artefacto y un único informe de evidencia adjunto al PR.
4. Solo después: construir y proporcionar artefacto portable y script PowerShell; desplegar con Claude Code sobre VPS a producción controlada, migración 0036 y flags según resultados, sin abrir un entorno QA alterno.
5. Testers validan móvil offline/reconexión; registrar incidencias como nuevos commits en este PR, no PR adicionales.

## Estado de revisión
Revisión de fuente: parcial, sin ejecución CI ni pruebas manuales en dispositivo. No hay justificación técnica para declarar FOFF07=PASS ni para emitir un prompt de despliegue todavía.

## Implementación incremental dentro del mismo PR #287 — 03/dic/2026
- Se amplió el contrato firmado y la preparación F3/P1-03 al conjunto Bobinas; `production_machines` ya publica F3 separadamente como formulario ligado a la bobina cuando su concesión efectiva existe.
- El receptor selecciona `Operation.BOBBIN_PRODUCTION` para F3 y delega en `bobbins.service.submit_bobbin_production`, conservando creación atómica de captura, bobina, secuencia y `quality_release` en estado pending. Los demás formularios continúan por captura central.
- Migración 0036 admite F3 en recibos técnicos sin crear una segunda tabla de bobinas. Revisar una base limpia y una base con 0032–0035 antes de ejecutar migraciones reales.
- Incorporados `backend/tests/test_foff07_bobinas_contract.py` y workflow específico `foff07-bobinas-offline.yml`: contrato rápido sin PostgreSQL y comprobación aislada PG17 de secuencia/DDL.
- No se declara PASS ni GO mientras los workflows estén en cola o sin resultado. Aún se requiere comprobación E2E de edición, firma, sincronización, cambio de OT, reintento F3 y prueba real de permisos/formularios de MP1/MP3.
- Conservación de la metodología: **un PR**, correcciones como commits al mismo PR, sin VPS, merge ni flags anticipados.

## Corrección de fallos de CI — 03/dic/2026
Análisis de GitHub Actions sobre SHA `69c9a582`:
- FOFF07 `contracts` FAIL: el workflow invocaba `pytest` sin instalarlo (error `No module named pytest`); se añadió `pytest` solo al job rápido FOFF07.
- RBE-04 y TUB PG17 FAIL: ambos ejecutaban `test_sector_scope.StaticScopeTests.test_existing_migrations_are_intact_and_only_the_known_ones_exist`; la lista de hashes fijados terminaba en 0035 y rechazaba la migración legítima 0036. Se añadió el hash exacto de 0036 (`e453b7652dcc93aeff80c7ac1bc7127bbab8f171c55e6e0912b6e92e83c4c06d`) sin alterar los históricos.
- El job PostgreSQL 17 de FOFF07 terminó PASS en el intento analizado; los fallos anteriores no demuestran un defecto de aplicación de DDL.
- Correcciones incorporadas en commits `d3c22867` y `3c334fda`. **No interpretar como PASS**: el SHA final `3c334fdaa70dcc021df95483b2e747b22854ca82` inició nuevos workflows que requieren resultados.
- No hubo merge, migración de VPS, despliegue ni activación de flags.


## FOFF07_DEPLOY02 BLOCKED — 04/dic/2026: dependencia no reproducible (informe Claude VPS)

- Release anterior y actual: `7acd215c6d260e3c5b49ec221f4f39d13ba790ae`; el intento de activar `163f94ac3bfd32a8eb8dca65e3e9e19df1ecf887` falló en `/health` con HTTP 500 y el script de despliegue hizo rollback automático. Producción recuperó salud sin revertir 0036, sin modificación de datos y con flags de Bobinas ON. **No hubo activación productiva del frontend corregido**.
- Frontend portable de `163f94ac`: integridad y montaje de Bobinas Offline confirmados en bundle inactivo; el defecto de UI ya estaba corregido, pero ese release no pudo activarse.
- Diagnóstico operativo reportado: el entorno Python nuevo instaló `opentelemetry-api 1.46.0` de forma transitiva; FastAPI `0.142.2` produjo `TypeError: get_logger() takes 1 positional argument but 3 positional arguments (and 1 keyword-only argument) were given` al responder `/health`. El mismo código con `opentelemetry-api 1.45.3` respondió 200. `pip check` no detectó esta incompatibilidad de ejecución.
- Corrección GitHub dentro del mismo PR #287: `backend/requirements.txt` fija `opentelemetry-api==1.45.3`; el workflow FOFF07 incluye una comprobación HTTP real de `/health` sobre Uvicorn/FastAPI con la dependencia instalada, además de `pip check` y verificación de versión. Pendiente confirmación de GitHub Actions para el SHA final.
- No aplicar nuevamente la migración `0036_offline_bobinas_review.sql`, ni recrear entornos QA ni repetir suites integrales en VPS. En el siguiente despliegue, instalar backend del commit exacto con entorno reconstruido desde requirements corregidos y frontend portable del mismo SHA, confirmar `/health` antes de activar y conservar rollback.
- No aceptar el atajo de modificar únicamente el venv inactivo: debe quedar reproducible desde GitHub para futuros releases. No afirmar QA móvil hasta ejecutar pruebas reales con una OT vigente.


## FOFF07_DEPLOY03 — 04/dic/2026, 15:43 GMT-5 — PASS técnico (informe Claude Code)

**Fuente:** informe del operador Claude Code en VPS comunicado por el usuario; estos datos registran la evidencia operativa reportada y no equivalen a una inspección independiente de la VPS.

- **Commit anterior:** `7acd215c6d260e3c5b49ec221f4f39d13ba790ae`. **Commit productivo activo:** `264048706b85bbb2e11a76a7bea39bdead4d7918` desde 2026-12-04 15:43 GMT-5. PR #287 en Draft, sin merge.
- **Artefacto portable E2-D2:** `vinto-mvp-frontend-264048706b85bbb2e11a76a7bea39bdead4d7918.tar.gz`; SHA-256 `accee75eaadee51539affde132b5c1e3fb8cee6d8898d4a56803a1787687c2c9`; manifiesto consistente; bundle servido por dominio idéntico al instalado.
- **Backend reproducible:** `fastapi==0.142.2` y `opentelemetry-api==1.45.3`; `pip check` PASS; prueba local previa en puerto 8199 con DB de solo lectura: `/health` HTTP 200, `/api/health` HTTP 200 y ruta Bobinas sin sesión HTTP 401. Tras activar: healthchecks 200, backend, frontend, Nginx y PostgreSQL sanos. No repetir el incidente de `opentelemetry-api 1.46.0`.
- **Migración:** 0036 ya aplicada, sin nueva ejecución; 36 migraciones. SHA-256 de 0036 `e453b7652dcc93aeff80c7ac1bc7127bbab8f171c55e6e0912b6e92e83c4c06d`.
- **Respaldo verificado:** `/home/ubuntu/vinto-mvp-backups/vinto-mvp-vinto_piloto-20261204-204140-3043018.dump`; SHA-256 `858ffcfae463ffdbaf750da57381b3bcc368abeb99f23dc126cf5951820ceeda`.
- **UI montada:** selector Conversión / Rebobinado / Bobinas; `BobinasOfflineWorkspace` y `BobinasOfflinePreparation` presentes en bundle, textos de “todavía no está habilitado” eliminados. **No se probó navegador ni móvil**.
- **Flags:** `OFFLINE_BOBINAS_PREPARATION_ENABLED=ON`, `OFFLINE_BOBINAS_CAPTURE_ENABLED=ON`, sin cambio a Calidad, Conversión o Rebobinado. Regresión mínima PASS; receptores protegidos con 401 sin sesión. Sin capturas de Bobinas reales.
- **Datos operativos:** 136 capturas previas y posteriores, 0 revisiones Bobinas. MP1/MP3: OT del 03/12 vencidas, preparación actual respondería 409. Concesiones: `qa.operacion` MP1 P1-02/P1-03/P1-04 y MP3 P1-03/P1-04/MP3-01; `qa.usr06.20261109` MP1 P1-01; `qa.operacion2` ninguna; P1-05/P1-31 sin concesiones QA. Preparación, firma y validación de receptor comprobadas solamente por simulación en memoria de vigencia, sin escritura.
- **Rollback:** release anterior intacto; comando de referencia `CONFIRM=yes bash /home/ubuntu/vinto-mvp-ops/scripts/rollback.sh version 7acd215c6d260e3c5b49ec221f4f39d13ba790ae`; no ejecutado porque despliegue PASS.
- **Evidencia VPS:** `/home/ubuntu/vinto-mvp-ops/evidence/FOFF-07-DEPLOY03-20261204T204139Z/`; SHA-256 de `SHA256SUMS`: `9a598abd815da914dfbcdcf515e6fd86bf9815279dd0263c2feee6c2d7062ad5`.
- **QA funcional pendiente:** Supervisión habilita OT actuales MP1/MP3; recargar app online sin borrar datos locales; preparar con clave local; verificar filtro por OT/máquina y no duplicación; captura sin Internet, autoguardado, reconexión, reintento F3 (una sola bobina y estado Calidad); comprobación rápida de Calidad/Conversión/Rebobinado. Detalle visual menor: `foff-bobinas-workspace.tsx` aún muestra nombre genérico para `VINTO-P1-03`.

**Conclusión:** `FOFF07_DEPLOY03=PASS` exclusivamente técnico; **FOFF07_QA_MOVIL=PENDING**, sin afirmar aceptación funcional hasta pruebas reales.
