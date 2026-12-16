# VINTO — P132_FIX_03: recuperación compatible con P1-32 v2

**Estado:** ensayada en entorno aislado. No autoriza publicar. Producción no fue modificada.

## Releases

| Rol | SHA | Frontend (SHA-256 del .tar.gz) |
|---|---|---|
| Producción actual | `c994c49c642fbada6cc1ff0c19cd3d63cb7ce597` | `63394a83be5ad984747cdd0a2170cb5dccb82eab682bf54f6982890f4139715d` |
| Candidato (PR #289) | `10b4486039e1bc8f8a2ed2463b64d0f081da602e` | `74c839e4e58a7f3725dfec9acb4c9b6900ff8f6413cf9c5e54062c8aa0877bf9` |
| Recuperación | `5d2354845e6b4d4acf2f5c5fd3885909f20c525e` | `5259eb8d0ae25716647d8f374b4a393093b12cab211503e1d2dcc74b19e7f6d2` |

La recuperación es `c994c49c` más lo mínimo para convivir con las migraciones 0038–0040 (copiadas byte a byte).
Rama: `recovery/p132-v2-suspended`. **No fusionarla en la rama candidata.**

## Qué hace la recuperación

- Suspende P1-32 por construcción: `POST` de captura nueva → 422 «suspendido»; catálogo (`GET`/`POST /api/quality/chemicals`) → 503. La autorización se evalúa antes (403/401 sin cambios). La pantalla muestra el aviso y no envía nada.
- El reintento de un `capture_id` ya guardado responde 200; con otros valores, 409.
- No revoca concesiones ni modifica capturas, detalles, auditoría o ledger de migraciones.
- Historial, reporte y PDF leen P1-32 v2 (mismos archivos que el candidato).
- No hay interruptor: la suspensión se levanta volviendo al candidato.

Código compartido con el candidato (un defecto ahí existiría en ambos): los tres archivos del reporte de bobinas, el reporte en pantalla, el historial de la bobina y las migraciones.
No compartido: escritura de capturas, control por turno, catálogo, pantalla de captura y `app/page.tsx`.

## Preparación (antes de migrar producción)

Requisito: la rama de recuperación debe estar en GitHub (`deploy.sh checkout` clona desde ahí).
Copiar `.tar.gz` y `.manifest` de ambos releases a `/opt/vinto-mvp-artifacts/`.

```bash
cd /home/ubuntu/vinto-mvp-ops/scripts
export CONFIRM=yes
N=5d2354845e6b4d4acf2f5c5fd3885909f20c525e
A=/opt/vinto-mvp-artifacts/vinto-mvp-frontend-$N
AUTHORIZED_COMMIT=$N bash deploy.sh checkout $N
bash deploy.sh python-venv $N
bash deploy.sh install-frontend-artifact $N $A.tar.gz $A.manifest
```

La recuperación queda inactiva. Tras las migraciones, `bash deploy.sh check-release $N` debe responder que el esquema ya incluye todas (rc 0). Antes de migrar responderá rc 2: **no** aplicar migraciones con este release.

## Condiciones de activación (GO recuperación)

Con 0038–0040 aplicadas y cualquiera de:

1. Fallo al guardar P1-32, consumos duplicados o UM/cantidades incorrectas.
2. Catálogo o pantalla P1-32 inutilizable o mostrando materiales equivocados.
3. El backend o frontend del candidato no arranca o no pasa el healthcheck.
4. Regresión de otro módulo atribuible al código del candidato.

No usarla para daño de datos o de la base: eso es un incidente (detener escrituras y evaluar el respaldo, que descarta lo escrito después).

## Activar

```bash
cd /home/ubuntu/vinto-mvp-ops/scripts && CONFIRM=yes bash rollback.sh version 5d2354845e6b4d4acf2f5c5fd3885909f20c525e
```

(`deploy.sh activate` con el mismo SHA también funciona: pasa la comprobación de esquema.)

Verificar:

```bash
cd /home/ubuntu/vinto-mvp-ops/scripts && bash deploy.sh healthcheck && sudo -n readlink -f /opt/vinto-mvp-web/current
```

Además, con una cuenta autorizada: historial de una bobina con P1-32, reporte y PDF del día, y que «Registrar consumo de químicos» muestre «Suspendido temporalmente». Avisar a Calidad.
Registrar hora UTC/Lima, motivo, SHA, capturas afectadas y responsable.

## Volver al candidato

Solo con el defecto entendido y corregido (o descartado). Si hay un candidato corregido, seguir el despliegue normal. Para el mismo candidato:

```bash
cd /home/ubuntu/vinto-mvp-ops/scripts && CONFIRM=yes bash rollback.sh version 10b4486039e1bc8f8a2ed2463b64d0f081da602e
```

No volver a `c994c49c`: su comprobación de esquema falla sobre la base migrada.

## Resultados

- Ensayo con scripts reales: activación por `rollback.sh` en ~13,5 s; verificación 21/21 bajo recuperación; regreso al candidato 17/17 (`docs/evidence/p132-fix-03/`).
- Frontend: 1189 pruebas, 27 fallas, las mismas que `c994c49c`; `tsc --noEmit` sin errores (antes del ajuste de la prueba estática).
- Backend, suite completa: recuperación 2481 aprobadas / 86 fallidas / 1 error; `c994c49c` 2546 / 18 / 1. Las 68 adicionales eran por estado de la base de pruebas compartida (esquema ausente). Repitiendo todos los archivos con fallas sobre una base nueva y migrada, ambas versiones fallan las mismas 13 pruebas.
- El error de recolección (`tests/integration/test_rewinding_export_api.py`) es igual en ambas.

## Límites del ensayo

- Contenedor aislado con los scripts operativos reales y una restauración del respaldo del 2026-12-16; `systemctl` sustituido (no ejercita las restricciones de systemd) y sin Nginx ni TLS.
- `preflight-startup` no se completó allí (sin `docker` en el contenedor).
- No probado en navegador ni móvil; la captura offline no cambia y no se probó.
- El CI de GitHub no ha corrido sobre la recuperación.
- No se repitió la suite completa de backend sobre base nueva; solo los archivos con fallas.
