# RPROD-01 a RPROD-04 — reportes diarios de producción

Fecha: 21/12/2026. Base de contenido: PR #290 / release P132-FIX-03 + P111-FIX-01. La aceptación funcional de ese release fue comunicada por el usuario. Nuevo incremento, un solo PR consolidado y un solo despliegue después de finalizar Rebobinado y Conversión. La metodología canónica permanece en main (`docs/METODOLOGIA-DE-TRABAJO.md`).

## RPROD-01 — revisión y decisiones aprobadas

- Reportes de solo lectura, centrales, filtrados por fecha operativa y máquina; turnos derivados de las capturas. Jefatura y Supervisión con `report.read` y sector autorizado, sin ampliar permisos de Operación/Calidad. Mismo patrón visual de Bobinas.
- Rebobinado: P1-07 (Registro de producción de bobinas rebobinadas). D1: nunca usar etiqueta de madre, ID interno, código de producto final ni material teórico de receta como código de insumo. Las declaraciones de madre sin vínculo verificable se muestran como **Pendiente de vinculación**.
- D2: metraje de P1-07 es texto por operación; sumar un valor numérico no negativo por captura, nunca multiplicarlo por crías. Si falta alguno, total no disponible. Interpretación aprobada provisionalmente hasta validación del consultor.
- D3: unidades y códigos reales, preservar las cantidades históricas en la unidad efectivamente registrada. En Conversión, P1-11/P1-13 actuales guardan consumo KG; para registros futuros con materiales de otras UM se requiere una evolución versionada con unidad registrada y autoridad del servidor, nunca conversión retroactiva por suposición.
- D4: madre declarada se deduplica por etiqueta (sin espacios en extremos) y peso numérico dentro de fecha, turno, máquina y producto final. Una misma etiqueta con pesos diferentes es ambigua y señala la limitación; no equivale a identidad física comprobada. No mezclar productos ni turnos.
- D5: máquinas de Rebobinado con P1-07: BELOIT, COPASA, OVER. Otras máquinas y formularios quedan fuera de este reporte; los selectores se intersectan con disponibilidad central.
- D6: no cambiar P1-07 ni capturas históricas para fabricar vínculo de madre. Las versiones 1/2 no tienen crías persistidas: contar solamente posiciones de peso positivas y sumar; versiones 3+ usar crías reales de posiciones válidas (1–11, 13–22). No inventar posición 12. El total del material pendiente se informa en KG, la unidad realmente declarada, no se incorpora al listo para Expertus.
- Auditoría de solo lectura previa: P1-07 histórico usa etiqueta y peso declarados, sin enlace fiable de la madre con el maestro. Se observó repetición exacta de etiqueta y peso en un mismo grupo. P1-11/P1-13 históricos usan consumo KG. No se deducen consumos de recetas ni de existencias.

## Reglas adicionales de construcción y aceptación (cliente)

1. Solo registros confirmados; excluir anulados.
2. Un producto por fecha, turno y máquina.
3. No mezclar consumo entre productos del mismo turno.
4. Consolidar cada material y sumar subtotales dentro del producto, por UM compatible.
5. Código de material desde maestro, nunca ID interno ni identificación de bobina.
6. Consumo sin vinculación de producto/material comprobable: mostrar pendiente y excluir del total listo para Expertus. No sumar cantidades de distintas UM.
7. Segunda solo como producto separado si fue programada con código propio; sin columna Cantidad de segunda.
8. Sin detalle individual de bobinas, crías ni pallets; se consulta en formularios originales.
9. Nombre de producto incluye formato; no columna Formato.
10. PDF y Excel deberán tener exactamente los mismos totales **cuando se incorpore Excel**. Decisión explícita del usuario: por ahora solo PDF, como Bobinas. Excel pendiente, no incluido en este PR ni despliegue.

Aceptación: totales conciliables con fuente, agrupación exacta, ausencia de duplicaciones, códigos de catálogo, jerarquía visual común de los tres reportes y datos válidos para carga en Expertus. Los pendientes no son datos listos para carga.

## RPROD-02 — implementación Rebobinado

- Endpoints GET `/api/reports/rewinding-production` y `/api/reports/rewinding-production/pdf`; mismos filtros y consolidación por consulta; caché privada deshabilitada. Sin escritura y sin nuevas migraciones. Un PDF recién generado refleja los registros confirmados al momento de la consulta, no es un archivo histórico persistido.
- Fuente P1-07: contexto de OT, artículo/version, fecha y turno persistidos; excluir OT QA retirada y no confirmadas/anuladas. Agregar detalle y crías por separado, una fila por captura y una vez cada captura. Errores de integridad evidentes no generan totales inventados. No incluir identificadores individuales en salida.
- Capturas v1/v2: posiciones positivas declaradas. v3+: contar registros hijo reales, pesos desde bobbin. Metraje por operación. Agrupar por turno/código de artículo y mostrar descripción histórica más reciente en caso de discrepancia. Madre: cantidad total UM KG pendiente; total listo para Expertus vacío porque no hay enlace fiable en el contrato vigente. Nunca inferir consumos teóricos.
- UI en Rebobinado > Seguimiento, después del historial de reportes de exportación y antes de OT. Autorización mediante el permiso existente, sin alterar permisos ni reporte de exportación. La búsqueda y descarga cancelan solicitudes obsoletas. PDF compacto por turno/producto, no IDs individuales.
- Pruebas: contratos de agregación, dedup, legado, metraje incompleto, permisos, PDF de varias páginas, montaje y filtros; PG17 aislado (captura P1-07 real, reintento, autenticación, JSON, PDF y fecha/máquina). CI y revisión visual funcional son puertas pendientes de cierre.

## RPROD-03A / RPROD-03B — pendientes en el mismo PR

- Evolucionar P1-11 y P1-13 para persistir unidad de consumo real por insumo (online, preparación offline firmada, captura y sincronización), sin reinterpretar históricos KG. Mantener cálculo físico saldo inicial + ingreso - saldo final, restricciones, idempotencia y alcance de receta por OT.
- Conversión > Seguimiento, antes de OT; dos mapeos de fuente: Papel Higiénico (P1-12 producción y P1-11 consumo); Servilletas (P1-13 producción y consumo). Consolidar pallets únicos, jabas, peso; materias primas por producto/material/UM. No mezclar cantidades ni inventar insumos o vínculos históricos. Si no se puede determinar el producto o código, mostrar pendiente excluido de totales aptos. Jefatura y Supervisión, fecha/máquina, PDF únicamente.
- Confirmar los contratos exactos de campos/agrupación, versiones, migraciones y regressiones antes de implementar. No modificar migraciones aplicadas.

## RPROD-04 — release único (no iniciado)

CI del HEAD exacto completo en verde, preflight según metodología y compatibilidad de esquema; workflow E2-D2 artefacto portable del SHA aprobado; transferencia verificada de TAR y manifiesto; Claude Code realiza despliegue técnico con respaldo restaurable, healthchecks y rollback. QA cliente de ambos reportes y comprobación por fuentes en fechas/máquinas reales. No confundir CI, deploy y QA. No se programan ni ejecutan despliegues parciales de RPROD-02.

### RPROD-02 — aclaración cliente y corrección CI (21/12)

Cliente confirma que Materia Prima e Insumos en Rebobinado comprende **solo peso de la bobina madre** (KG, la magnitud declarada en P1-07). Ya implementado: no agregar otros materiales ni cantidades teóricas. Mantener `Cantidad total UM` según la especificación anterior; KG es la única unidad de esa sección. Sigue vigente la regla de vínculo verificable y exclusión de pendientes de Expertus. No cambiar P1-07.

Primer CI: contratos RPROD-02 incluyendo PG17 y los dos reportes: PASS; 23 de 24 jobs en success; E1-08 frontend, 4 fallos nuevos. Dos contratos del shell dependían del primer atributo `module`; devolver esa posición preserva la autorización adicional. Dos contratos de respuesta tardía detectaron P1-32 fuera del patrón obligatorio: normalizar `send()` con la guarda de generación inmediata después de cada await (incluido flush offline antes de encolar y ACK offline antes de notificar al padre), sin perder el intento online ni cambiar payload ni permisos. Los cuatro casos afectados y los dos contratos de UI RPROD-02 pasaron localmente (6/6). No tocar baseline ni excluir tests. CI del nuevo HEAD pendiente.

## RPROD-03A — autoridad central de UM (incremento en preparación)

- RPROD-02: 24/24 checks en success para `3bd067ce8f559cfa6745dd7b2535a8662b028cba`.
- Fuente: receta del artículo de OT (`recipe_codes`) intersectada con maestro `article` activo/material y última versión, unidad activa. Resuelve código, nombre y UM; sin fallback KG para códigos faltantes. Endpoint protegido `/api/production/conversion-materials` exige asignación vigente, máquina del formulario, sector, concesión y línea iniciada cuando corresponde; solo lectura/no-store.
- La preparación de v5 incorpora mapa de UM al paquete firmado, sin cambiar el contrato firmado de v3/v4. Los validadores v5 rechazan unidades faltantes/alteradas o material sin UM; el receptor comprueba también la UM contra el mapa firmado antes del registro; en v1–4 no cambian las reglas. Esta fase todavía no publica v5: la definición de campos, migración, editor online y offline, historial y pruebas de extremo a extremo deben integrarse antes de habilitar la nueva versión. En corte, sincronizar pendientes del contrato anterior; nunca retiparlos como nueva UM. El reporte de Conversión sigue pendiente y no se despliega parcialmente.
- Validación local: seis pruebas puras sobre material faltante, KG/UN/L, unidad incorrecta, falta de receta, validación de mapa firmado y contrato histórico. Nueva prueba PG17 con maestro oficial en base descartable y permisos reales. CI del HEAD pendiente.

## RPROD-03A — P1-11/P1-13 v5 (21/12)

- Autoridad central del commit `551a7ab89497efed6de31ccb72e92aac30221dd9`: 17 workflows completos en success. 
- Migración aditiva `0041_conversion_consumption_units_v5.sql`: crea v5 desde ambos v4 publicados y con checksum del bundle de referencia, sin reescribir v4, capturas, maestros ni concesiones. Copia máquinas, grupos, campos no afectados y opciones; reemplaza únicamente las tres claves de saldo por `saldo_inicial_um`, `ingreso_um`, `saldo_final_um`; agrega `unidad_medida` obligatoria por fila P1-11 o por captura P1-13. Se conserva la cardinalidad 1–3 de P1-11 y pallet opcional de P1-13. El bundle de referencia v4 queda como fixture histórico (patrón 0039); una instalación nueva de producción debe importar referencia antes de aplicar 0038–0041, no ejecutar todas las migraciones de negocio sobre un esquema vacío y después importar. El preflight debe comprobar las dos v4, los checksums originales, maestros y recetas, y las dos v5 resultantes; en ausencia de esas definiciones no autorizar el release.
- Online: la versión seleccionada proviene de la disponibilidad central. En v5 se obtiene el maestro para esa asignación; sin UM válida no se ofrece el material ni se permite enviar. Sin fallback a KG. Cambio de material/UM limpia sus tres saldos (decisión de seguridad para no reinterpretarlos); borradores pendientes e intentos congelados conservan su contenido. Consumo solo derivado saldo inicial + ingreso − saldo final; campo vacío cuenta como 0 para cálculo, se mantiene ausente en persistencia. Peso de producción (pallet) sigue en KG.
- Offline: mapa de UM firmado; P1-11 mantiene tres posiciones; P1-13 conserva consumo y datos opcionales de pallet, muestra UM y cálculo. Para P1-13 v5 sin peso nominal se permite preparar y registrar solo consumo, como online: p.ej. PANUELERA 11503 con insumo 9991 UN. Se bloquean jabas si no hay peso nominal en la preparación o maestro. Reintentos duplicados v4 siguen reconciliables con permiso vigente; pendientes v4 que crucen el corte se retienen como recepción técnica 202 `form_version_changed` con payload original, no como captura v5 ni como dato apto para el reporte. Aun así sincronizar antes del despliegue y preparar de nuevo al actualizar, sin borrar colas. Rollback requiere candidato compatible con esquema 0041 y v5: no volver ciegamente al release anterior después de migrar.
- Historial: claves v4 y anteriores legibles sin convertir ni deducir UM; v5 muestra la unidad registrada. P1-13 conserva las columnas históricas de KG y los pesos del pallet.
- Pruebas locales: 29 frontend/contrato (v3/v4/v5 incluyendo KG/UN/L, saldos opcionales, recarga de borrador, cambio de material y validación UM) y 6 Python puras; PG17 real queda a CI. Prueba nueva con orden de migración 0037 → referencia → 0038–0040 → captura v4 → 0041 → ambas v5, reintentos, permisos de maestro, captura online/offline, caso UN y revisión de cola antigua. No se afirma resultado de PG17 antes de GitHub Actions.
- No desplegado: siguiente incremento RPROD-03B en el mismo PR #291, con un único despliegue RPROD-04 tras CI completo y preflight. PDF únicamente; Excel diferido.

### RPROD-03A — corrección de regresiones CI (21/12)

- HEAD `be5ae6dcdb0ab62f1633cab92a6b1217660f0363`: 16 de 22 workflows en success. Siete jobs fallidos en seis workflows por cuatro contratos desactualizados: lista exacta de migraciones del backend (cinco jobs), dos recuentos de migraciones de frontend y contrato vigente P1-13 (dos jobs). El workflow específico RPROD-03A pasó, incluido PG17 real.
- Corregidos exclusivamente los cuatro archivos de pruebas: pin de 0041 con SHA-256 exacto `d1ddcd4f7c8dd8b62b61db43876a1a6a096a48af34f6f71dbfcba8e696c4462f`, recuentos de 41 migraciones más comprobación explícita de 0041, y contrato de P1-13 que exige diez claves de v5 y UM obligatoria, conserva las nueve claves originales v3/v4 y veinte de v2, así como historial KG y las dos secciones. No se relajan comprobaciones anteriores, no se cambia baseline ni se omiten pruebas. Sin cambios funcionales, de migraciones SQL o de datos.
- Validación local: 29 pruebas Node, 6 Python, comprobación exacta de las 41 migraciones y sus checksums, aserciones del contrato P1-13 y sintaxis de los tres scripts modificados. La ejecución completa de las suites de frontend (SSR) y backend PG17 corresponde al CI del nuevo HEAD. RPROD-03B queda condicionado al CI en verde; sin merge, artefacto ni despliegue todavía.
