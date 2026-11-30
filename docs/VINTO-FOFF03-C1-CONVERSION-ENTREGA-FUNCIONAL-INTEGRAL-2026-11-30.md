# VINTO — FOFF-03 C1: primera entrega funcional completa de Conversión Offline
Fecha: 2026-11-30
Base de integración: 90dfceed1828a7980a2fc4cdaf2989df29f54460 (release técnico flags OFF; RBE 0032 conservado)
Estado: diseño de implementación / código funcional pendiente. NO DEPLOY / NO FLAGS ON.

## Decisión de alcance
ÚNICO entregable funcional inicial: **Conversión Offline** con P1-11, P1-12, P1-13 y P1-16. Rebobinado y Bobinas permanecen visibles en el selector común, sin captura local ni autorización de activación.

## Experiencia requerida
1. Un solo acceso: «Front operativo · Offline» tanto con sesión online como desde recuperación sin Internet (cuando ya existen preparaciones); sin entradas competidoras «Conversión Offline» / «Front Operativo».
2. Antes de acceder al selector, desbloqueo con clave local de Operación (mínimo 16 caracteres), como Calidad Offline v7. El desbloqueo abre exclusivamente el perfil cifrado del usuario/dispositivo. No es login remoto ni genera permisos.
3. Sin perfil: mensaje comprensible que indica iniciar sesión, abrir Ejecución de Conversión con OT/línea iniciadas y pulsar «Preparar en este dispositivo» mientras hay Internet. Nunca crear preparaciones ni autorización offline sin servidor.
4. Después del desbloqueo: selector existente de **Conversión / Rebobinado / Bobinas**. Máquinas elegibles según contexto firmado de cada preparación; con conexión, disponibilidad central solo para navegación, nunca sustituto de firma/receta local. Mostrar estados: preparado, sin preparación, vencido/sujeto a revisión, no habilitado.
5. En Conversión: ingresar en máquina y elegir P1-11 / P1-12 / P1-13 / P1-16 según paquete firmado; editor reproduce las definiciones y grupos publicados originales, sin inventar campos ni rutas.
6. Capturar datos offline (no solamente mostrar pantalla): persistencia cifrada por usuario/dispositivo; autosave/CAS, cierre y reapertura, varias capturas por preparación con IDs únicos, cola durable y estados; sincronización automática o explícita con sesión del autor original, 201/200/202, conciliación de ACK, 403/409/422 con atención y edición/descarte explícito.
7. Nunca mostrar «Captura offline pendiente de implementación» para Conversión que ya está autorizada y preparada. Si las flags están apagadas, mostrar que falta habilitación y prohibir las escrituras; no confundir con «no existe perfil».
8. No modificar lógica de RBE, Tubetes ni Calidad Offline v7. Respetar sesión y offline original.

## Seguridad y contrato
- Preparación online firmada Ed25519, pin anclado en enrolamiento; autoridad CAPTURE independiente; SHA de paquete/receta/pesos; asignación/OT/línea/máquina/versión/usuario/dispositivo; expiración y revalidación del receptor.
- Clave local solo descifra AES-GCM; no concede permisos centrales. Bloqueo ante cambio de autor y no sincronización con sesión ajena.
- Las tres flags productivas permanecen OFF mientras se desarrolla. No cambiar migración productiva 0032 ni usar otra 0033.
- UI y servicios fail-closed; sin autenticación/sesión válida no envían registros. 202 es revisión técnica, no producción confirmada.

## Entrega de código: UN SOLO PAQUETE / UN SOLO DESPLIEGUE FUNCIONAL
- Integrar front selector y workspace cifrado; eliminar accesos duplicados solo al conservar el camino de recuperación sin red.
- Completar definiciones reales de los 4 formularios y pruebas de edición/guardado/captura.
- Añadir E2E Playwright Chromium + WebKit y escenarios móviles; PostgreSQL17 con concurrencia, revocación, cambio de turno/OT/línea, receta, pallets y 409.
- Ejecutar CI integral en el HEAD exacto y validar backup+restore y rollback contra RBE instalado.
- No crear un despliegue por pantalla o formulario: solo desplegar el paquete consolidado después de PASS. En producción realizar captura sintética autorizada primero con flags controladas, verificar DB/historial/ACK, QA real en móvil y reconexión. Sin activar Rebobinado/Bobinas.
- No comenzar nueva entrega si FOFF-03-DEPLOY-03 no está cerrado documentalmente tras QA manual; registrar SHA y flags activos.

## Criterio GO
(1) Acceso con clave local; (2) selector común; (3) 4 formularios fieles; (4) desconectar/llenar/autoguardar/cerrar/reabrir; (5) captura nueva y segunda captura; (6) cola y sincronización 201/200/202/409; (7) registro en BD/historial sin duplicados; (8) Calidad/RBE/Tubetes intactos; (9) restauración/rollback verificados; (10) CI y QA móvil PASS.
