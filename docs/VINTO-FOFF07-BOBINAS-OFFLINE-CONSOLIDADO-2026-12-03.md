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
