# VINTO — FOFF05_DEPLOY02 | Cierre técnico y hallazgos postdespliegue

Fecha: 2026-12-02. Fuente: informe de ejecución de Claude Code en VPS comunicado por operador. Este documento registra evidencia reportada, sin afirmar una inspección independiente de la VPS.

## Resultado

- **FOFF05_DEPLOY02=PASS (técnico)**; prueba funcional en móviles **PENDIENTE**.
- Producción activada a las **2026-12-02 16:16 UTC**.
- Release anterior: `467295ba63a8d457060e4a23ee22252d17753731`.
- Release instalado: `290567fdde52bc82aafe2c1f884c25341197738b`.
- PR #283 permanece Draft sin merge, basado en `feature/foff04-rebobinado-offline-20261201`.
- Artefacto ZIP SHA256: `3d79ca23f57bde6262b55d2d4b24902f1a3e44c67b4e234b30efe79c0b76d667`, GitHub artifact ID `15629301355`.
- Frontend TAR SHA256: `ab77e310a7f1ddeb1f4361c7068e32006af45a2ff22ffdfd0f19c20f243202ed`.
- No se recompiló frontend en VPS. Backend cotejado con GitHub (241 archivos); archivos estáticos frontend de pantalla principal (16) cotejados con artefacto.
- Migraciones 0032/0033/0034 ya aplicadas (34 en total); **ninguna migración durante DEPLOY02**.
- Capturas preservadas: 136 al cierre; no se alteraron IndexedDB, claves, colas ni preparaciones.
- Salud reportada: backend /health y /api/health, frontend, PostgreSQL y Nginx PASS; 0 errores 5xx/trazas backend y 0 errores PostgreSQL.
- Flags, configuración de claves y backend.env sin modificaciones; Calidad Offline ON; RBE y Tubetes sin diferencias detectadas.
- Respaldo: `/home/ubuntu/vinto-mvp-backups/vinto-mvp-vinto_piloto-20261202-161509-1682536.dump` SHA256 `4c6003722719392d450fdca51600823965ad4b7a28945db003f822c9cacefab1`; restauración verificada por operador.
- Evidencia VPS: `/home/ubuntu/vinto-mvp-ops/evidence/FOFF-05-DEPLOY02-20261202T161502Z/` (25 archivos). SHA256 de SHA256SUMS: `ef1b4d60f743195bca2bb5b87e93eb21fc6d0008d2959a2d1b40520fe7db6a53`.

## Comprobaciones reportadas

- Conversión: GAMBINI P1-11/P1-12/P1-16; OMET_I P1-13/P1-16 con líneas habilitadas; referencia firmada disponible.
- Rebobinado: P1-10 publicado en COPASA, BELOIT, OVER, PERICHUN y TUBETERA; qa.operacion puede preparar COPASA P1-07/P1-10 y PERICHUN P1-10/P1-30; qa.operacion2 COPASA P1-07.
- Solicitudes sin sesión a rutas offline: 401; formularios no elegibles 422.
- No hubo prueba E2E móvil de captura/desconexión/reconexión ni lectura visual del selector; esos puntos continúan pendientes.

## Hallazgo H01 — P1-10, revisión técnica bloqueada por CHECK 0034

**Causa confirmada por revisión de código/DDL:** `backend/migrations/0034_offline_rebobinado_review.sql` crea `form_code` con CHECK solo P1-07/P1-30, mientras `foff_rebobinado_sync_router.py` permite P1-10 y emite recepción técnica 202 para contextos vencidos o no operativos. La ruta operativa normal no se ve afectada por esa tabla; la solicitud de revisión P1-10 puede fallar al INSERT. No hubo captura real de confirmación del defecto.

**Correctivo preparado:** migración aditiva `0035_rebobinado_p110_review.sql`: reemplaza exclusivamente el CHECK por P1-07/P1-10/P1-30, sin tocar triggers de inmutabilidad, llaves ni capturas existentes. Requiere CI PostgreSQL 17, respaldo previo y despliegue VPS por Claude Code **sin modificar la migración 0034 ya aplicada**. No fusionar ni desplegar antes de validar.

## Hallazgo H02 — material sin descripciones

El servidor del operador observó artículo 10327/P1-11: 1 descripción de 10 códigos; 11103/P1-13: 0 de 3. Se confirmó también que `backend/seed_data/articles.json` solo tiene la entrada de `M3-3038` entre los diez materiales de 10327 y ninguna de las tres referencias de 11103. La búsqueda actual en `vinto_master.article` / `article_version` no puede resolver códigos ausentes.

**Pendiente de fuente de datos:** identificar y revisar la fuente original aprobada para códigos `9483`, `9484`, `9481`, `9482`, `9534`, `9397`, `9733`, `9455`, `9670`, `9126`, `9547`, `9604`; no inventar nombres. Luego crear una tabla/catálogo versionado autorizado o corregir la fuente existente y adaptar el paquete de referencias firmadas a ella. Mantener el código de material como valor de captura y mostrar `CÓDIGO — DESCRIPCIÓN` solo con dato verificado. Los campos sin correspondencia continuarán mostrando el código; no bloquear la operación por falta de etiqueta.

## Verificación funcional pendiente para testers

1. Recargar con conexión para tomar el frontend nuevo y preparar formularios para OT vigente.
2. GAMBINI OT-2026-0069, OMET_I y COPASA: preparar formularios y verificar que no reaparece PREPARATION_EXPIRED.
3. Confirmar que OT 30/11 y 01/12 no aparecen como vigentes; comprobar turnos que cruzan medianoche.
4. Verificar P1-10 Registro de fardos; P1-11/P1-13 código y etiqueta disponibles; señalar los códigos aún sin descripción.
5. Captura offline, autoguardado, sincronización al reconectar y preservación de pendientes.
6. Evaluar especialmente el 202 de revisión de P1-10 una vez aplicada 0035.

## Gates y responsabilidades

- GitHub/ChatGPT: correctivos, documentación, CI, artefacto.
- Operador: descarga y transferencia del ZIP por PowerShell.
- Claude Code: respaldo, migración y despliegue VPS, healthchecks y rollback.
- No merge ni prod sin CI y autorización específica.


## Protocolo operativo GitHub → artefacto → VPS (ratificado 02/12/2026)

**Regla principal:** el operador NO ejecuta workflows de CI ni prepara ramas, PR o verificaciones. ChatGPT gestiona GitHub (código, pruebas, errores, checks, documentación y consolidación). El operador interviene al final para descargar el artefacto validado y transferirlo por PowerShell; Claude Code verifica integridad, respalda y despliega en VPS. Ningún merge ni despliegue automático.

1. Un único PR funcional por incremento. Evitar PR auxiliares solo para disparar CI, workflows duplicados y cambios fragmentados; consolidar commits y documentación del mismo incremento antes de solicitar interacción.
2. CI: usar los checks propios del PR/HEAD exacto como fuente de verdad; verificar resultados desde GitHub, revisar logs y corregir hasta PASS. Nunca confundir checks de otra rama o SHA con el incremento actual. Si Actions no se inicia, diagnosticar los disparadores y reparar el flujo en GitHub; no pedir al usuario ejecuciones manuales FOFF-02/FOFF-03 como sustituto habitual.
3. GitHub connector: reutilizar la conexión existente. Evitar llamadas redundantes y agrupar lecturas/escrituras cuando sea viable. Las solicitudes de autorización del proveedor/plataforma no se pueden suprimir desde el asistente; no presentar cada una como si el usuario tuviera que reconectar su cuenta.
4. Documentar en una sola memoria de continuidad del PR: origen, hallazgos, causa, archivos/correcciones, pruebas y resultados de CI, SHA exacto, riesgos, rollback y pendientes. No declarar PASS antes de obtener evidencias del HEAD final.
5. Artefacto: usar workflow portátil de GitHub Actions ya existente y checkout del SHA exacto aprobado. Solo entonces el operador ejecuta Run workflow si corresponde, descarga el ZIP y lo transfiere con PowerShell; entregar SHA-256 y prompt para Claude Code.
6. Claude Code es dueño exclusivo de la operación VPS: preflight mínimo, respaldo verificable, compatibilidad con release activo, migraciones solo pendientes, healthchecks y rollback. No borrar IndexedDB, capturas ni claves locales; QA móvil posterior.

### Incidente de proceso y acción correctiva

Durante FOFF-05/FOFF-06 se crearon PR auxiliares (#284/#285) para artefactos y se solicitó al operador ejecutar manualmente FOFF-02 y FOFF-03, pese al procedimiento acordado. Se revocan esas instrucciones manuales: retomar comprobación directa de checks de PR en GitHub. Mantener el PR funcional #286 como único correctivo consolidado. **Estado al documentar:** FOFF-06 en Draft, checks del HEAD aún sin verificar; NO DEPLOY. Producción sigue en `290567fdde52bc82aafe2c1f884c25341197738b`.
