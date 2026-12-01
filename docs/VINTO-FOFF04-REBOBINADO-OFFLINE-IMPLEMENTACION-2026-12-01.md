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


## Avance de implementación — 01/12/2026

**Implementado en rama FOFF-04, sin despliegue:**

1. **Backend:** firma separada por dominio criptográfico para preparación y autoridad de Rebobinado, reutilizando únicamente las mismas claves públicas de firma previamente enroladas (sin rotarlas); endpoint `POST /api/offline/production/rebobinado/prepare`; receptor idempotente `POST/GET /api/offline/production/rebobinado/captures` con comprobaciones de autor, dispositivo, concesión, contexto, fecha/turno y recibo de revisión duradero.
2. **Flags independientes y apagados por defecto:** `OFFLINE_REBOBINADO_PREPARATION_ENABLED=false`, `OFFLINE_REBOBINADO_CAPTURE_ENABLED=false`; ambos se activan exclusivamente durante el despliegue controlado de Claude Code, tras CI PASS y backup.
3. **Persistencia:** nueva migración aditiva `0034_offline_rebobinado_review.sql` con recibos 202 inmutables y privilegio mínimo; incluidas garantías estáticas de checksum.
4. **Cliente:** preparación conjunta de P1-07/P1-30 por máquina/línea iniciada, perfil local de Rebobinado aislado, desbloqueo con clave local sin persistirla en claro, paquete de preparación cifrado, definición de formulario desde referencias firmadas, autoguardado, cola cifrada inmutable, sincronización/reconciliación y tarjetas responsivas. Front operativo permite elegir Rebobinado incluso sin un perfil previo de Conversión.
5. **P1-07:** el receptor vuelve a usar `capture_service.submit_production_capture` dentro de bloqueo por identificador y transacción, **no** una ruta paralela de creación de crías. La implementación central llama `rewinding_children.create_children` solo cuando se crea la captura; un retry de la misma captura se reconcilia sin volver a insertar crías.
6. **Pruebas agregadas:** navegación por sector y versión, firmado/alteración de contexto, autoridad independiente, perfiles/borradores cifrados, cola, respuesta y controles del receptor.

**Alcance real de verificación:** se está ejecutando CI del PR #282. La presencia de código y pruebas nuevas **no equivale** a CI PASS ni a prueba productiva. En la VPS continúa activo el release de Conversión `19e4eafb` hasta la autorización del E2-D2 de Rebobinado. No habilitar flags ni ejecutar migración 0034 de manera aislada antes de obtener artefacto SHA exacto y respaldo.

**Criterio de salida a testers:** workflows aplicables PASS, migración reversible mediante restauración, control de firma y permisos PASS, comprobación de no duplicación de crías P1-07 PASS, E2-D2 exacto, despliegue con Claude Code y pruebas reales de preparación conjunta/cola/reconexión en dispositivos con datos ficticios. No crear ambientes QA de candidatos.

**Estado:** `FOFF04_IMPLEMENTATION=IN_PROGRESS`, `FOFF04_CI=PENDING`, `FOFF04_PRODUCTION=NOT_DEPLOYED`.
