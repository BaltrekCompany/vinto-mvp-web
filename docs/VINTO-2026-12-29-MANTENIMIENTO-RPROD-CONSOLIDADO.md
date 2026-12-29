# VINTO — Consolidado de mantenimiento y reportes (2026-12-29)

## Alcance
- SEC-LOGIN-01 (#293): tratamiento de respuesta 429 del login y fragmentos Nginx de observación. La configuración del servidor tiene un gate de operación aparte; no se instala automáticamente ni se habilita enforcement desde el deploy de aplicación.
- OPS-02 (#294): prueba aislada y automatizada del contrato de activación y recuperación versionada. OPS-01, mantenimiento de recursos de ensayo, se completó de forma independiente sin cambiar el release.
- RPROD-T03 (#295): integración PG17 refuerza estabilidad del recibo de revisión offline, persistencia, autorización e idempotencia. Preflight de solo lectura del servidor completado. La decisión del responsable sobre el registro pendiente es independiente; no reprocesar, borrar, contabilizar ni cambiar su estado mediante SQL. Los dispositivos no se inspeccionaron.
- RPROD-T04: conservar criterios funcionales actuales de metraje y materia prima de Rebobinado.
- RPROD-T05 (#296): XLSX en los tres reportes de producción, reutilizando la respuesta consolidada del servidor y conservando la descarga PDF. Totales Expertus por unidad, pendientes excluidos, químicos diarios sin atribución a turno/producto, códigos como texto y cantidades faltantes no convertidas a cero. El Excel exporta la consulta mostrada y el PDF consulta nuevamente; comparar con una consulta actualizada. Sin nuevos paquetes ni migraciones.

## Validación y salida
- Checks individuales completos; antes de empaquetar, verificar CI del HEAD consolidado contra la rama de release real.
- El diff consolidado no cambia las migraciones ni el contrato de captura productiva. Confirmar en preflight compatibilidad de esquema, integridad de respaldo restaurable, requisitos y arranque de ambos releases. Recuperación: release previamente activo si el esquema y la prueba de arranque lo confirman. No inferir que una referencia anterior de OPS es válida.
- Construir por E2-D2 desde SHA completo aprobado, verificar manifiestos y transferir TAR + manifiesto; Claude Code opera el único corte conforme a la metodología. Sin acciones sobre las colas locales ni modificación de usuarios, permisos, catálogos, datos o configuración no autorizada.
- QA: abrir los reportes con los perfiles autorizados; comprobar filtros, PDF y XLSX para la misma consulta, unidades mixtas, valores faltantes y pendientes; probar login válido, logout, modo offline y sincronización. La aceptación funcional y la resolución de la revisión de negocio permanecen independientes del PASS técnico.
- Limpieza de datos de prueba: alcance futuro separado y explícito, nunca parte de este despliegue.
