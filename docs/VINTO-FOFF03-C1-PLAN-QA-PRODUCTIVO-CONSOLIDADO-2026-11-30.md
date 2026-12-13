# VINTO — FOFF03-C1 QA productivo controlado: paquete único Conversión Offline
Fecha: 2026-11-30
Estado: PROCEDIMIENTO AUTORIZADO PARA PREPARACIÓN; acciones mutantes condicionadas a preflight y autorización operativa explícita.
PR: #281 (Draft), base PR #273 (RBE 0032 + FOFF 0033). Candidato inmutable: 33768c33fec423ca4f21cf4f64ed8a19833cb551
Release productivo previo reportado: 90dfceed1828a7980a2fc4cdaf2989df29f54460, FOFF flags OFF, PostgreSQL 17.11 y migración 0033 aplicada.
Rollback de referencia: release previo `90dfceed...` para deshacer SOLO C1; RBE `4f1347e0...` es segunda contingencia, no retroceso predeterminado.

## Objetivo y alcance
Una sola entrega completa, habilitada **solo para QA ficticio y usuarios de prueba**: Conversión Offline para P1-11, P1-12, P1-13, P1-16, clave local al ingresar al Front operativo, preparación online firmada para máquina/OT/turno, captura local cifrada, autoguardado/reapertura, envío al reconectar y observación en registros/historial. Rebobinado y Bobinas: solo selector, capturas deshabilitadas.

## Gates y orden de ejecución
A. GitHub: verificar el HEAD exacto y 11/11 CI; no aceptar otro SHA ni usar ZIP viejo. Ejecutar workflow manual del default branch `VINTO E2-D2 portable frontend artifact`, input `target_sha=33768c33fec423ca4f21cf4f64ed8a19833cb551`, `domain=vinto-mvp.baltrekservices.com`. Descargar ZIP producido, comprobar nombre exacto, SHA-256 de ZIP, TAR y manifiesto antes de transferir por SCP.
B. VPS/Claude Code: comparar release activo, DB migrations 1-33, 0032 RBE y 0033 FOFF; servicios y permisos; crear backup **posterior a 0033** y comprobar restauración aislada. Analizar scripts reales de despliegue, garantizar compatibilidad de rollback al release 90dfceed; comprobar ausencia de operaciones concurrentes; snapshot de flags. NO usar `deploy.sh activate` para rollback; el script `rollback.sh version <SHA>` debe ser verificado contra el SHA previo real.
C. Ensayo aislado candidato (con flags QA ON solo en copia aislada y signing seeds de QA sin copiar secretos productivos): reproducir los cuatro formularios desde definiciones publicadas reales, enrolamiento, preparación firmada, clave local en Chromium/WebKit y viewport móvil, IndexedDB aislado, desconexión, autoguardado, reapertura, dos capturas independientes, reintentos/idempotencia y sincronización con el autor original. Receptor PG17: permisos, revocación, OT/línea/turno, 409, 202, 401/403/422 y concurrencia. Proteger Calidad Offline v7, RBE PDF/historial/reservas y Tubetes. No asumir PASS de una prueba que no se ejecutó.
D. Si **todos** los gates anteriores dan PASS: instalar nuevo release candidato con flags OFF, healthchecks, regresiones, evidencia y rollback listo. Cualquier fallo => detener antes de activar. Sin merge.
E. Para activar SOLO en QA productivo ficticio: habilitar flags FOFF especificadas en documentación **y** firma segura de preparación/captura; secretos nunca en GitHub/chat/logs. Reiniciar solo servicios afectados y verificar fail-closed. Habilitación transitoria autorizada por responsable y limitada al ciclo QA, no uso operativo.
F. QA guiado: usuario prueba en dispositivo/móvil, login VINTO de autor, prepara formulario original con Internet, cifra con clave local (mínimo 16 caracteres); entra por Front operativo Offline, desbloquea, elige Conversión/máquina/formulario; desconecta Internet, rellena, guarda/reabre y pone captura en cola; reconecta con la misma cuenta y verifica 201/200, fila operativa y duplicados cero; documentar capturas de P1-11,12,13,16. Si una captura queda 202, no etiquetarla operativa; si 409/403/422, conservar cola y analizar.
G. Cierre: evidencia de commit, script, backup+restore, matriz por formulario, estados y flags; rollback ensayado; resultado PASS_QA_ONLY o BLOCKED. No habilitar Rebobinado/Bobinas, no modificar PR #280.

## Advertencias / no suposiciones
- 11/11 CI en PR #281 no asegura QA completo de navegador real ni permisos runtime.
- El ZIP anterior `90dfceed...` es INCOMPATIBLE con el nuevo candidato.
- Al habilitar flags FOFF no reemplazar autorización de servidor por clave local.
- El antiguo release de rollback 4f1347e0 podría requerir quitar variables FOFF nuevas antes del rollback; conservar 0033 hasta plan de DB validado.
- Si falta CI, artefacto íntegro, backup o ensayos de cuatro formularios, declarar BLOCKED y no afirmar captura lista.
