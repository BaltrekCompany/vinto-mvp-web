# VINTO — cierre de observaciones de Operación offline y RBE (23/12/2026)

Base documental: RPROD-04 desplegado (53527ec5d8bb93980798377ece725bc4f626794a, esquema 0041).
El cliente indicó que los reportes de producción funcionan por el momento. No implica cierre de los pendientes técnicos.
Rama de trabajo basada en a0825bba9c80e857e30149e4cef1c973c245138d. Un solo release después de todos los incrementos y controles; no se autoriza despliegue por este documento.

## Inventario y gates

| Incremento | Alcance | Evidencia/criterio |
|---|---|---|
| OFFOP-FIX-01 | P1-03 Bobinas, P1-10 Rebobinado: lista local de borradores/cola; P1-06 y P1-29: preparación, firma, cola, revisión; MP3-01: preparación común. Títulos Bobinas y Cortes P1-07. | Validar las ofertas con grants y asignación vigente, preparar, desconectar, guardar, reabrir, encolar y sincronizar exactamente una captura. P1-03 mantiene servicio atómico F3. Migración 0042 amplía solo restricciones de revisión. |
| OFFOP-FIX-02 | Paridad completa por sector/máquina/formulario/version: online -> preparación -> workspace -> sync; verificar P1-11 v5 no regresión. | Matriz por máquina con caso acceso permitido y denegado, OT activa/cambio turno, móvil y pendientes. Revisar contratos de schema y nombres contra fuente publicada. |
| OFFOP-FIX-03 | P1-13: Tipo Bobina y N.º Bobina opcionales; consumo con unidad/receta cuando realmente exista. | Nueva versión aditiva, conservar v4/v5 históricas y reportes. Probar captura pallet sin consumo, consumo real y negativos. No fabricar materiales. |
| RBE-FIX-01 | Selector de PV históricos autorizado; diagnosticar PV activo con crías liberadas que no aparece. | Separar visibilidad PV de elegibilidad de crías; mantener clasificación, liberación, reserva transaccional, autorización y PDF original. Verificar casos de varios días, cero elegibles, concurrencia, anulados/QA. |
| OFFOP-01 | Acceso único Operación, una clave local, preparar automáticamente formularios autorizados de Bobinas, Rebobinado y Conversión para asignaciones vigentes. | No exponer datos de otros usuarios ni máquinas, conservar bóvedas y colas previas, manejar errores parciales, revocaciones, recarga, transición OT y sincronización. |
| RPROD-T01 | Fijar Starlette 1.11.2 observada en release validado. | CI y healthchecks; no instalar dependencias manualmente en VPS. |
| RPROD-T02 | Recuperación explícita compatible con esquema; evitar activación automática de anterior incompatible, resolver referencia previa obsoleta. | Ensayo aislado y prueba de falla healthcheck, rollback explícito y continuidad v5/v6. |
| RPROD-T03 | Revisar pendiente offline v4 -> v5 con form_version_changed; no perder cola. | Recepción en revisión y no duplicados. |
| RPROD-T04 | Metraje y madre pendiente de vinculación: contrastar fuente real, conservar incertidumbre y no inventar datos. | Validar con negocio si se requiere cambiar criterio. |
| RPROD-T05 | Excel diferido expresamente; no ampliar alcance sin aprobación. | PDF sigue siendo formato de salida. |

## Causas encontradas en código

- P1-03 ausente del regex de borrador local; P1-10 ausente de borrador y cola Rebobinado. No atribuir el error al valor cero de cortes sin evidencia.
- P1-06 y P1-29 ausentes de listas de soporte por sector. MP3-01 excluido por formato del código en el almacén común.
- El campo persistido formato_3 de P1-07 se mantiene; sólo se corrige la etiqueta "Cortes".
- Los títulos del workspace eran textos independientes; P1-04 consta en online como "Registro de consumo de fibra"; confirmar discrepancia de nomenclatura antes del cierre.
- La inclusión de un formulario nunca sustituye los permisos de Operación, OT/línea vigentes ni firma del paquete.
- RBE limita el selector al conjunto de madres con crías elegibles; un PV no visible no prueba por sí solo que no tenga crías liberadas.
- Los demás escenarios de la tabla aún requieren implementación/ensayo, no se consideran PASS.

## Corte
CI completo sobre SHA exacto, revisar migraciones y compatibilidad de artefacto principal y recuperación, respaldo/restauración ensayo, sin VPS hasta fases autorizadas, un solo despliegue y QA cliente online/offline. No modificar histórico ni vaciar colas.

### Avance RBE-FIX-01
La consulta de PV histórico se separa del conjunto de madres elegibles. Incluye PV de OT publicadas, en ejecución y cerradas, con permiso por máquina, incluso si no hay ninguna madre elegible. Excluye QA retirado y última clasificación QA; incluye archivados históricos solo para selección, sin cambiar la elegibilidad ni reservas actuales. El cliente debe comprobar el PV concreto que motivó la incidencia: si permanece con cero elegibles, se necesita revisar clasificación positiva vigente, liberación y reservas con datos reales de solo lectura. No se altera la clasificación automáticamente.

### Avance OFFOP-FIX-03
P1-13 v6: Tipo y número de bobina y UM no son obligatorios incondicionalmente, los saldos requieren material con UM auténtica. Se conserva v5. Una captura no puede estar totalmente vacía, y una captura exclusiva de producción no genera un consumo ficticio en el reporte. Solicitudes firmadas v4/v5 que crucen el corte a v6 deben conservarse en revisión form_version_changed. Migración 0043 y prueba de corte requieren CI PG17; no ejecutar en producción aún.

### Corrección CI y confirmación del usuario (23/12/2026)
- P1-04: el usuario confirma que el nombre correcto en ambos modos es **Registro de consumo de fibra**; se conserva el título ya incorporado al PR.
- TUB-02 y RBE-04 fallaron en `test_existing_migrations_are_intact_and_only_the_known_ones_exist`: la lista fija terminaba en 0041. Se agregan exclusivamente los SHA-256 lógicos de 0042 y 0043, verificados sobre los archivos del HEAD, conservando las 41 entradas previas y ambas aserciones del control de integridad. No se modifica ningún SQL.
- Nuevo CI integral requerido; no implica PASS de las suites restantes ni habilita el despliegue.

### Segundo ajuste de CI — frontend diferencial (23/12/2026)
- HEAD 3b4a7a58: 38 checks PASS, uno falló (frontend diferencial E1). Cuatro aserciones anteriores al incremento: contrato vigente P1-13 v5, dos conteos de 41 migraciones, y texto del selector de PV restringido a crías elegibles.
- Se conservan las aserciones históricas v2-v5 y se comprueba v6 con bobina opcional y UM condicional; se verifica explícitamente la existencia de 0042/0043 en ambos inventarios; se actualiza únicamente el mensaje esperado de PV históricos autorizados, manteniendo pruebas de ausencia de datos demo y permisos. No se toca código de ejecución, SQL ni lista histórica de fallos tolerados. Nuevo CI integral pendiente.
