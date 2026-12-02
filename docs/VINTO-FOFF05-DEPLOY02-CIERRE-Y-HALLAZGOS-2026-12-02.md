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
