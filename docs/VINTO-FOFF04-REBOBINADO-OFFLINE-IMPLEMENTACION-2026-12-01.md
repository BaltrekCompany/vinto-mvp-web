# VINTO FOFF-04 — Rebobinado Offline · Implementación y contrato de habilitación

**Fecha:** 2026-12-01. **Rama:** `feature/foff04-rebobinado-offline-20261201`. **Origen técnico:** release de Conversión Offline `19e4eafb21236eecab322ebdf5c10a8af6584b98`. **No autorizado:** activar capturas reales de Rebobinado antes del receptor específico verificado.

## Alcance solicitado

Preparar **en una sola acción todos los formularios autorizados** de la máquina/línea vigente, reutilizar **clave local por dispositivo**, **autoguardado cifrado**, **cola cifrada**, **recuperación tras reconexión** y **sincronización autenticada**; ofrecer módulo Rebobinado en Front operativo Offline con tarjetas tipo VINTO Online. Datos ficticios y pruebas de testers **directas en producción cuando exista una entrega con CI aprobado**. No crear entornos aislados de candidatos ni pasos manuales de QA preliminar que no aporten seguridad. **ChatGPT: GitHub/CI/documentación; Claude Code: VPS/backup/despliegue/rollback; usuario y testers: QA funcional.**

## Hallazgos comprobados en código

1. `/api/offline/production/offers` ya anuncia formularios elegibles de los tres sectores, pero su atributo `captureEnabled=false` **no autoriza** capturas.
2. El único endpoint de preparación firmada operativo es `/api/offline/production/conversion/prepare`, sujeto a las tres flags de Conversión, a códigos **P1-11/12/13/16** y a una línea iniciada por Supervisión.
3. El único receptor offline especializado es `/api/offline/production/conversion/captures`, con validación de preparación y autorización Ed25519, permisos, contexto y bloqueo de concurrencia, y reintento/idempotencia. No acepta P1-30/P1-07.
4. El Front operativo Offline actual solo habilita Conversión; Rebobinado y Bobinas se presentan como inactivos. **No se debe quitar el bloqueo sin un receptor propio.**
5. Los formularios actuales de Rebobinado son **VINTO-P1-30 Producción Perichun** y **VINTO-P1-07 Registro de producción de bobinas rebobinadas**; deben ser publicados por backend y elegibles según permisos, sin ofrecerlos artificialmente.
6. P1-07 desde v3 puede crear crías auditables pendientes de Calidad; **no basta** con escribir la fila genérica: su ruta offline debe conservar el flujo de creación de crías, sin duplicaciones por reintento y sin romper el reporte RBE.

## Implementación requerida antes de activar el flag

- **Servidor**: schemas, dominio de firma `VINTO-FOFF-REBOBINADO-...` aislado del de Conversión o validación de sector inequívoca; preparación de P1-30/P1-07 con formulario publicado, referencia SHA256, contexto OT/línea/turno y dos firmas; endpoint receptor específico con autor original, dispositivo, permiso actual, turno, idempotencia, seguridad ante concurrencia y reconciliación; soporte de crías/Calidad para P1-07 exactamente una vez.
- **Cliente**: perfil local por dispositivo de Rebobinado, PIN único por sesión que no se almacena en claro, preparación por lote de formularios elegibles, paquete cifrado, render declarativo desde definición publicada, normalización de valores aprobados, borradores cifrados, cola inmutable, sincronización/reintento sin perder ACK ambiguos, etiquetas legibles.
- **Convivencia**: no rotar claves ni tocar los datos ya guardados en Calidad/Conversión; no reutilizar un sobre firmado de Conversión para autorizar Rebobinado. Bobinas permanece bloqueado.
- **Pruebas CI (sin candidatos)**: autorización negativa, propiedad de usuario/dispositivo, turno cambiado y 202 revisión, casos de respuesta 200/201/202/401/403/409/422, carrera de peticiones idénticas, evidencia de no duplicación de crías P1-07, recuperación tras reconectar y regresiones RBE/Calidad/Conversión. Después artefacto E2-D2 exacto, backup/rollback VPS mínimo y QA productivo con testers.

## Primer incremento creado

`lib/vinto/foff-rebobinado-local-navigation.ts` y `tests/foff-rebobinado-local-navigation.test.ts` — filtran en modo *fail closed* por sector **REBOBINADO**, códigos autorizables P1-30/P1-07, máquina y versión válidas. Esta navegación es solo proyección de preparaciones ya firmadas, **no** una habilitación de captura.

## Estado

`FOFF04_FOUNDATION=IN_PROGRESS`; `FOFF04_CAPTURE_ENABLED=NO`; `FOFF04_DEPLOY=NOT_AUTHORIZED` hasta completar el contrato servidor-cliente y los controles de integridad. No se crean infraestructuras QA de candidatos ni se pide al usuario repetir permisos o pasos.
