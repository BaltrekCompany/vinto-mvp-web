# VINTO — P132_FIX_02: recuperación y control de consumo por turno

**Estado:** procedimiento preparado para ensayo; NO autoriza producción.

## Contrato de negocio adoptado para el incremento

- `VINTO-P1-32` representa **un consumo total por producto, máquina, fecha operativa y turno**, no una cantidad consumida por cada bobina.
- La bobina elegida conserva la referencia a la OT y al producto. Solo puede existir **una captura enviada/cerrada** de P1-32 por esa combinación. Un segundo intento en otra bobina se rechaza en backend (incluye una protección transaccional mediante advisory lock).
- El mismo `capture_id` y payload conservan la semántica de reintento idempotente. No reutilizar captura de otra bobina.
- Los materiales provienen estrictamente de la receta. Cinco productos de MP3 sin receta siguen rechazados con 409 hasta que Data VINTO entregue su definición; ninguna sustitución ni carga general.
- Se conservan las UM por material (no sumar KG+UN) y se mantiene **Peso total** solo en PRODUCCIÓN.

## Cambio de esquema y compatibilidad

El candidato incluye las migraciones aditivas 0038 (51 químicos), 0039 (versión 2 de P1-32) y 0040 (125 materiales usados por recetas). No modificar checksums aplicados. **0039 publica v2** y no se revierte con un rollback de código. Los registros históricos v1/v2 no se borran.

**Peligro crítico:** el release productivo anterior `c994c49c642fbada6cc1ff0c19cd3d63cb7ce597` selecciona la última versión de P1-32, pero no entiende campos `consumo_turno_um`/`unidad_medida`. No volver a ese release directamente con la base v2 publicada.

## Procedimiento seguro de publicación

1. Preflight de solo lectura: CI PASS sobre SHA definitivo, checksums exactos, P1-32 v1 instalada, conflictos de master=0, cobertura completa de recetas=0 faltantes (excepto productos sin receta, bloqueados), concesiones efectivas por máquina, sin usos operativos de P1-32, healthchecks y espacio/reversión.
2. Construir y verificar frontend portable + backend del **SHA exacto**. Documentar release activo y snapshot verificado de la BD. Preparar en **release inactivo** un segundo artefacto de recuperación compatible con P1-32 v2, previamente probado, sin editar triggers, tablas ni datos.
3. Ensayar migraciones 0038→0039→0040 **sobre copia aislada con P1-32 v1 publicada**, nunca solo sobre BD vacía. Verificar valores de grupos, capturas v2 con y sin caudal, reintento, lectura histórica y reporte.
4. Ventana controlada: respaldo consistente y restauración ensayada; no se permite un escritor incompatible sobre la BD v2. Desactivar temporalmente captura P1-32 por la vía autorizada antes de migrar si el frontend viejo sigue activo; no revocar concesiones de otros formularios.
5. Aplicar migraciones, activar release preparado, comprobar API, UI, histórico, unidad, PDF y salud. Revalidar cobertura y ausencia de consumos duplicados.
6. QA funcional en móvil con una sola captura para el turno/producto, segunda bobina rechazada, misma captura reintentada, cinco productos sin receta bloqueados y revisión del PDF.

## Manejo de incidentes después de migrar

- Si falla el frontend, restaurar el artefacto frontend compatible con v2 verificado, sin tocar BD ni cambiar a `c994c49c`.
- Si falla la API o el guardado de P1-32, **suspender nuevas capturas de P1-32** mediante un mecanismo de permisos o feature gate que haya sido probado, preservando el resto de Calidad, hasta preparar un hotfix compatible v2. No afirmar que un rollback de frontend basta si el backend falla.
- Si el problema afecta datos/BD, detener escrituras de la funcionalidad afectada; evaluar restauración de copia consistente bajo autorización de incidente y considerando **todas** las escrituras posteriores de otros módulos. Restaurar la BD completa puede perder datos válidos y no es un rollback rutinario.
- No ejecutar `DROP`, `TRUNCATE`, `DELETE`, edición manual del ledger ni downgrade de versión publicada como parte de rollback automático.
- Registrar hora UTC/Lima, SHA, estado de migraciones, artefactos, capturas afectadas, prueba de salud, responsable y decisión GO/NO-GO.

## Compuertas adicionales

- CI PG17 y artefacto de SHA exacto PASS.
- Prueba de concurrencia real sobre dos conexiones independientes para P1-32.
- Recuperación compatible v2 **efectivamente construida, ensayada y disponible**. Este documento NO cumple esa compuerta por sí mismo.
- Segundo preflight VPS y aprobación de despliegue. Sin cualquiera de ellas: **BLOCKED**.
