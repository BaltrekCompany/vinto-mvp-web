# VINTO — FOFF-03 + RBE-05: integración segura previa al despliegue

**Fecha:** 2026-11-30  
**PR único FOFF:** [#273](https://github.com/BaltrekCompany/vinto-mvp-web/pull/273) — Draft  
**PR RBE:** [#280](https://github.com/BaltrekCompany/vinto-mvp-web/pull/280) — Draft  
**Release RBE constatado por Claude Code en VPS:** `4f1347e0`  
**Rama de ensayo:** `integration/foff03-rbe-20261130`  
**Integración Git (dos padres):** `44f71ded773247bcb770db025e68a3af6115285d` (FOFF original y RBE 4f1347e0).  
**Estado:** integración en GitHub para CI; SIN autorización ni ejecución de despliegue, migración ni habilitación de banderas.

## Causas del bloqueo en preflight de la VPS

El código RBE estaba 51 commits por encima de `main`. La base productiva ya tenía aplicada la migración `0032_rewinding_export_backend.sql`; FOFF había creado otra 0032. Desplegar la rama anterior de FOFF podía retirar RBE, perder vistas y fallar en migración por colisión. El último backup confirmado por el preflight tampoco cubría diez capturas posteriores.

## Consolidación de código ejecutada en GitHub

Se creó un árbol de integración **sobre el árbol original RBE productivo**, incorporando los archivos FOFF nuevos y fusionando explícitamente los diez archivos comunes (incluyendo `app/page.tsx`, `sector-central.tsx`, `main.py`, contratos E1-08 y tests de permisos). Se preservaron los módulos, rutas, roles, reportes PDF/historial y reservas RBE.

- **0032** permanece exclusivamente `0032_rewinding_export_backend.sql`.
- **0033**: `0033_offline_conversion_review.sql` — misma SQL aditiva original de FOFF; el registro de migraciones no fue modificado.
- Se ampliaron pruebas de orden, nombres y hashes para incluir ambas versiones.
- El lector de capturas de producción y las rutas RBE se preservaron sin modificar su lógica de negocio.
- `frontend`: acceso a Conversión Offline y preparación desde Ejecución, manteniendo el workspace RBE visible.
- La rama integrada tiene dos ancestros Git, para evitar eliminar commits RBE. `main` **NO** se modificó.

## Cuatro correctivos funcionales FOFF-03

1. **Caché PWA:** la preparación valida y precalienta la caché del *shell genérico existente* antes de guardar el paquete como listo; nunca cachea sesión, datos ni APIs.
2. **Capturas múltiples:** cada registro recibe otro `capture_id`; la preparación firmada se reutiliza mientras cumpla la política. El borrador anterior se retira bajo CAS, sin alterar la cola cifrada.
3. **403/409/422:** ahora hay estado persistente `needs_attention`. Ante 409 primero se consulta por `capture_id` al servidor para evitar pérdida de ACK; un rechazo definitivo permite editar como nuevo registro (nuevo ID) o descartar explícitamente la copia local. No se envía automáticamente un duplicado ambiguo.
4. **P1-13 receta:** `tipo_bobina` y P1-11 `tipo_material` se validan contra los códigos exactos de receta firmada; el selector se alimenta de la receta tanto en campo raíz como grupo repetible.

## Gates antes de pasar a producción

- CI **del HEAD integrado**: FOFF + RBE + E1-08 + checksum ordenado 0032/0033. Un PASS previo de cada rama por separado **no constituye aprobación**.
- PG17 aislado con `test_foff03_pg17_receiver.py` y workflow dedicado: alta y pin, preparación Ed25519, 201 primera captura, 200 reintento idempotente, dos capturas/pallets, 202 inmutable por expiración, sin escritura productiva de revisión. Añadir y revisar concurrencia, revocación, turno cambiado y rechazo 409 real cuando surjan incidencias.
- Ensayo de navegador Chrome y móvil/Safari: abrir sin Internet, PWA cargada, cerrar y reabrir, autosave, captura repetida, error de conexión, 403/409/422 y descarte local.
- Backup productivo **nuevo** después de las diez capturas pendientes; `pg_restore` aislado y comparaciones de filas; control de espacio; preflight de migraciones `--status`; control de SHA del release.
- Rollback: quitar antes del rollback las nuevas variables `OFFLINE_*` del `backend.env` porque el release `4f1347e0` rechaza claves de configuración desconocidas.
- No se ejecuta merge a `main`, no se encienden flags y no se toca VPS sin la conformidad de los gates.

**Orden posterior aprobado por el usuario:** finalizar FOFF-03 → instalar y probar Conversión → FOFF-04 Rebobinado y probar → Bobinas Offline → prueba final integral.
