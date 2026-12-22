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

## RPROD-03B — reporte de producción Conversión (21/12)

- Puerta de entrada: HEAD exacto `32428422da68ce71dc513709e2f26b59d985ca75`, 27/27 workflows en success confirmados por GitHub. Release productivo anterior reportado por Claude: `14e2f754ba416f9b796fd5c30d692d53b63d595e`. Se mantiene PR #291 y un único RPROD-04; no se hace merge ni despliegue parcial.
- Fuente de Papel Higiénico (GAMBINI, SINCRO_II, SINCRO_III): producción P1-12, consumo P1-11 (una contribución por posición realmente registrada). Servilletas/especiales (OMET_I, OMET_II, 8_2, 8_5, 8002, SERV_4, WALLY, PANUELERA): producción y consumo P1-13. La lista de máquinas coincide con el mapeo central de pallets. Selección del frontend intersectada con las máquinas que publica el backend.
- GET `/api/reports/conversion-production` y `/api/reports/conversion-production/pdf`, fecha operativa y código de máquina obligatorios, permiso existente report.read y sector CONVERSION; no-store. Lectura en snapshot repeatable-read/read-only. Confirmados submitted/closed, OT publicada/en ejecución/cerrada, no QA retirada; no capturas pendientes/revisiones offline. Una fila por captura, agregaciones independientes de sus posiciones y pallet; contexto de artículo de la línea de OT persistida, sin cruzar consumos entre productos. Si falta asignación/producto se muestra un bloque separado sin código de producto, pendiente de vinculación, excluido del total listo para Expertus.
- Pallets: una fila inmutable de production_pallet por captura, no contar simplemente el número mostrado (se reinicia por OT/línea). Suma de quantity_jabas y total_weight_kg persistidos; nunca recalcular con el peso nominal vigente. P1-12 <v4 y P1-13 <v3 no tienen pallet persistido: totales históricos incompletos identificados, sin fabricar pallets/jabas/pesos. P1-13 v4/v5 sin jabas registra consumo sin pallet. P1-11 sin producción asociada y grupos históricos sin pallets verificables muestran producción no disponible. Un pallet esperado faltante o contradictorio bloquea el reporte 503; no se ofrecen totales falsos.
- Consumo: Decimal exacto en unidades registradas, saldo inicial + ingreso − saldo final, v4/v5 saldos omitidos = cero solo para este cálculo. P1-11/P1-13 v3/v4 KG histórico; v5 UM persistida, comprobada en el corte contra maestro/paquete firmado. No usar receta como consumo ni cambiar históricamente la UM. Materiales de catálogo por código capturado; si no hay vínculo verificable, la UM registrada difiere de la vigente, falta cantidad o es negativa, mostrar pendiente sin incorporar al total listo para Expertus. P1-11 v1/v2 no tiene código material; P1-13 v1/v2 conserva peso declarado explícito cuando existe, pendiente histórico sin asociar libremente insumos ni inferir balances. Ningún ID de captura, número de bobina/pallet ni código no verificable sale del reporte. Consolidar materiales por código/UM dentro de producto y turno; un subtotal por UM, sin total dimensionalmente incorrecto. No columna Segunda/Formato: artículo programado es el producto.
- UI compartida Jefatura/Supervisión: Conversión > Seguimiento, antes de Órdenes de trabajo; misma navegación central, filtro fecha/máquina, búsqueda y PDF; abortar solicitudes obsoletas, limpiar vista al cambiar sesión/rol. PDF con jerarquía de los reportes existentes: fecha, máquina, turnos, productos, pallets/jabas/peso total, materias primas e insumos/cantidad total UM, pendientes y subtotales por UM. No se añade Excel ni catálogo nuevo. PDF recién generado comparte la misma función de consolidación que JSON; puede cambiar si se registran nuevas capturas entre consulta y descarga.
- Pruebas locales: siete pruebas Python de consolidación, separación, versiones, pendientes, permisos y PDF multipágina; tres contratos Node nuevos de accesibilidad/parseo/filtros y dos regresiones RPROD-02. Se amplió la prueba PG17 ya existente de corte v4→v5 para consultar reportes por ambos perfiles, HTTP 401/403/422, P1-12/P1-11 y P1-13 reales (KG/UN), reintentos 200, revisión 202 excluida, PDF y conteos sin escritura. PG17 completo, lint/build y CI integral deben ejecutarse en GitHub; no se afirma su PASS local.
- RPROD-03B es solo lectura: no toca formularios ni agrega migraciones. El release consolidado aún necesita únicamente 0041 respecto de la producción reportada, verificación de la migración y compatibilidad/rollback, y QA real. Pendiente RPROD-04 con workflow E2-D2 según metodología canónica.

## RPROD-04 — cierre técnico del despliegue (22/12/2026)

**Estado:** `RPROD_04_DEPLOY=PASS` según informe de Claude Code recibido el 22/12/2026. **RPROD-05 (QA funcional): PENDIENTE.** No equivale a aceptación del cliente ni autorización de uso industrial. Esta sección sustituye los estados de preparación/hitos pendientes anteriores; se preserva el historial de decisiones y pruebas.

### Trazabilidad del release

- PR [#291](https://github.com/BaltrekCompany/vinto-mvp-web/pull/291) fusionado: `aefd1141e183522c769ef36d4d88d553ce36f08f`, contenido equivalente al SHA desplegado `53527ec5d8bb93980798377ece725bc4f626794a`. Candidato aprobado: 46/46 checks, 27/27 workflows; pruebas de contratos, PG17 y HTTP/PDF en CI. Base real `feature/rpb01-reporte-produccion-bobinas-20261210`, no main.
- Anterior: `14e2f754ba416f9b796fd5c30d692d53b63d595e`, esquema 0040. Corte de servicios: 22/12/2026 15:43:51–15:44:49 UTC (10:43:51–10:44:49 Lima; 58 s).
- Artefacto frontend principal E2-D2: SHA-256 `6f33460abba12513c917cf12178f9ff73bfa3dfcc783dc72aa5645bda91171dd`.
- Artefacto recuperación `32428422da68ce71dc513709e2f26b59d985ca75`: SHA-256 `af4633372d0d40265f976b2352c0aa1812854fc6d97dae788607b02c9b6ca991`. Ambos TAR/manifiestos verificados, contenido bajo standalone sin enlaces; backend del SHA respectivo; sin build frontend en VPS.
- Alcance único: RPROD-02 (Rebobinado), RPROD-03A (UM real y formularios v5), RPROD-03B (Conversión), PDF exclusivamente. Conserva los cambios P132-FIX-03/P111-FIX-01 y reporte Bobinas; las regresiones funcionales se prueban en RPROD-05.

### Respaldo, migración y verificación

- Respaldo previo para ensayo y respaldo final de corte con servicios detenidos; ambos restaurados y verificados. Comparación final de 64 tablas. SHA-256 respaldo final `00dc4a8d281f909c98cf60b5b793df5a10418e3190bed48a5005f4543aec4d1c`.
- Únicamente `0041_conversion_consumption_units_v5.sql`, aplicada 15:44:36 UTC; 41 migraciones registradas, checksum exacto `d1ddcd4f7c8dd8b62b61db43876a1a6a096a48af34f6f71dbfcba8e696c4462f`. Ensayo aislado restaurado: aplicación sin errores y segunda ejecución sin cambios; ambos releases arrancaron sobre esquema 0041; candidato de recuperación no publica reporte Conversión (404 esperado). El entorno temporal fue retirado.
- Definiciones históricas v4 idénticas; v5 publicadas. P1-11: GAMBINI, SINCRO_II, SINCRO_III. P1-13: 8002, 8_2, 8_5, OMET_I, OMET_II, PANUELERA, SERV_4 y WALLY. Campos `saldo_inicial_um`, `ingreso_um`, `saldo_final_um`, `unidad_medida`; motivo de revisión `form_version_changed` disponible. Las capturas v4 se conservaron.
- Conteos y contenido de capturas, detalles, pallets, bobinas, OT, usuarios, perfiles, sectores, concesiones, artículos y cola offline de Conversión preservados según comparación antes/después. Solo cambios de definiciones/versiones, enlace a máquinas, grupos, opciones e historial/auditoría correspondientes a la migración. Configuración y flags sin cambios.
- Healthchecks /health, /api/health, frontend, backend y Nginx correctos; validación nginx y logs sin errores nuevos. Las cinco rutas protegidas de reportes, PDF y materiales de Conversión responden 401 sin sesión. Veinte archivos estáticos comparados, idénticos a los instalados.
- Ensayo con usuario sintético **solo en copia aislada**: consultas JSON y PDF de ambos reportes 200, consolidados de registros existentes. No hubo sesión QA autorizada ni captura de prueba en producción. Los ejemplos no constituyen certificación funcional ni garantizan valores idénticos en futuras descargas.
- Evidencia VPS sellada con SHA256SUMS; identificador `RPROD04-DEPLOY-20261222T144706Z`; incluye los PDFs de ensayo. Por visibilidad pública de este repositorio no se publican rutas completas de infraestructura, datos de operación, archivos de respaldo ni PDFs con registros. Informe detallado conservado en el expediente operativo del despliegue.

### Recuperación explícita, no automática

El release `32428422da68ce71dc513709e2f26b59d985ca75` quedó instalado, inactivo y compatible con 0041 y v5. Solo procede para incidente específico del nuevo reporte Conversión. No resuelve defectos comunes de Rebobinado o captura v5. Usar únicamente rollback versionado con el SHA completo, previa comprobación de compatibilidad y alcance; nunca reactivar `14e2f754` ni releases anteriores sobre 0041. Si el defecto afecta ambos releases, detener escrituras afectadas, preservar registros/colas y corregir en GitHub. No restaurar datos ni revertir migraciones sin autorización específica.

Claude activó el SHA principal mediante el mecanismo versionado alternativo porque la activación estándar auto-restauraba un release anterior incompatible si fallaba el healthcheck. El puntero automático de versión anterior quedó obsoleto; **no usar rollback sin SHA**. El workaround fue comunicado y se mantiene como excepción de este despliegue, no como solución permanente.

## RPROD-05 — matriz de QA funcional (pendiente de cliente)

- [ ] Jefatura y Supervisión: Rebobinado > Seguimiento (después de historial de exportación, antes de OT) y Conversión > Seguimiento (antes de OT); filtros fecha/máquina, búsqueda, PDF; permisos/sectores existentes, sin ampliar acceso.
- [ ] Rebobinado: cotejar P1-07 confirmados por fecha, turno y producto, crías únicas, pesos y metraje por operación; materia prima solo peso de la madre en KG; deduplicación y vínculo verificable. Si no hay código maestro comprobable, mostrar Pendiente de vinculación y excluir del total listo para Expertus. Confirmar interpretación provisional de metraje y madre con cliente (no inventar datos).
- [ ] Conversión: P1-12 + P1-11 en papel higiénico; P1-13 en servilletas. Cotejar pallets únicos, jabas y peso persistido; consumo registrado por material/código maestro/UM, subtotales por UM; no mezclar unidades, turnos ni productos; excluir pendientes/anulados.
- [ ] PDF de ambos reportes: conciliación de totales con vista y registros fuente de la misma consulta, jerarquía visual de Bobinas; probar sin datos y múltiples turnos/productos. Excel fuera del alcance aprobado.
- [ ] P1-11 v5: probar tres posiciones (primera obligatoria, opcionales conforme contrato), material por receta, unidad y consumo, captura online y offline.
- [ ] P1-13 v5: probar servilletas/especiales según máquina asignada, consumo en KG y unidad distinta (PANUELERA dispone de material UN), pallet opcional conforme contrato. Verificar saldo inicial + ingreso − saldo final y peso de producción en KG.
- [ ] Dispositivos: cargar versión nueva con conexión y preparar nuevamente con OT vigente iniciada; preservar colas y borradores; comprobar cierre/reapertura, móvil/desconexión, reconexión y ACK idempotente sin duplicados. Reintentos históricos conservan contrato original; no borrar pendientes v4.
- [ ] Regresión representativa: Bobinas PDF, P1-32 por máquina, P1-11 offline, formularios históricos v4, autorización/OT y demás formularios no modificados.

El equipo dispone de fechas y máquinas de referencia del ensayo para iniciar la conciliación. Los totales concretos se comparten por el canal del proyecto, no en el repositorio público.

## Backlog técnico — siguiente release (no implementar ni desplegar todavía)

| ID | Prioridad propuesta | Pendiente y criterio de cierre |
| --- | --- | --- |
| RPROD-T01 | Alta, antes de otro despliegue | Fijar Starlette tras comprobar compatibilidad con FastAPI y resto de dependencias. En VPS pasó 1.11.2 (anterior 1.10.0) por dependencia no fijada. Probar instalación limpia reproducible, pip check, probe HTTP real /health y CI integral; no parchear venv a mano en producción. |
| RPROD-T02 | Alta, antes de otro despliegue con migraciones | Endurecer activación y recuperación de OPS: rollback solo a release declarado compatible con esquema efectivo; no fallback automático a v4 ni confiar en puntero obsoleto. Registrar release activo/recuperación y probar fallo de healthcheck en esquema migrado, sin pérdida de capturas ni activación incompatible. |
| RPROD-T03 | Alta | QA de cola offline al cruzar versiones: verificar conservación del payload original v4, recepción 202 con form_version_changed y revisión sin registrar como v5; tratar pendiente previo preparation_expired, sin borrar ni reescribir automáticamente. Probar reintentos, revisión autorizada y no duplicación. La existencia del motivo fue comprobada, no el tránsito real de un dispositivo durante el corte. |
| RPROD-T04 | Funcional, condicionado al cliente | Resolver interpretación provisional de metraje P1-07 y vinculación de madres a catálogo. Mantener la regla actual de solo KG declarados, pendientes fuera de Expertus. Si el usuario aprueba otro contrato, diseñar versionado sin alterar históricos ni fabricar vínculo. |
| RPROD-T05 | Diferido | Excel: nueva autorización funcional cuando corresponda; mismos totales PDF/Excel y misma fuente de consolidación. No incluir en el próximo despliegue por defecto. |

Prioridades propuestas; no son fallos observados de captura en producción ni cambios ya implementados. Recibir observaciones del cliente, consolidar correcciones aprobadas en el siguiente PR funcional sobre la base real, revisar CI del SHA exacto, y repetir metodología canónica de artefacto, respaldo, activación segura y QA. No modificar VPS, base, flags o permisos con este cierre documental.

## RPROD-05 — actualización de conformidad del cliente (22/12/2026)

El usuario comunica que acaba de revisar los reportes de Rebobinado y Conversión con el cliente y, por el momento, todo está bien. Se registra **conformidad funcional provisional de ambos reportes**, sin observaciones nuevas. No se afirma aceptación exhaustiva de cada criterio de la matriz anterior ni QA completo de P1-11/P1-13 v5, dispositivos, regresiones, metraje o vínculo maestro de madres; verificar estos puntos al retomar. El PASS técnico RPROD_04_DEPLOY se mantiene.

El usuario solicita abordar los pendientes registrados en el próximo incremento. Al comenzar, recuperar explícitamente RPROD-T01 a T05 y el nuevo OFFOP-01 de abajo, revisar alcance/prioridades y consolidar un único despliegue tras CI. Excel sigue registrado como diferido por la decisión anterior de solo PDF; confirmar si ahora debe incorporarse al próximo alcance antes de implementarlo. No hay nueva autorización de deploy en este momento.

## OFFOP-01 — nuevo requerimiento: acceso offline unificado para Operación

**Estado: pendiente de diseño y desarrollo para el siguiente incremento.** Solicitud del usuario del 22/12/2026.

Problema actual: Operación entra/prepara offline por separado en Bobinas, Rebobinado y Conversión. Se quiere replicar el flujo de acceso de Calidad, sin preparar los formularios individualmente.

Flujo solicitado: desde el frontend online de Operación, ofrecer un punto de entrada único «Front operativo Offline»; ingresar la clave local una sola vez, cargar automáticamente los formularios autorizados de los tres módulos y entrar al espacio offline común, desde el que se pueda navegar entre Bobinas, Rebobinado y Conversión. No exigir preparación manual por cada módulo o formulario.

Criterios propuestos para el diseño, sujetos a auditoría de la implementación actual:

- Con conexión y sesión válida, descubrir en backend las asignaciones OT/línea vigentes iniciadas por Supervisión, máquinas y concesiones efectivas de Operación para los tres módulos. Preparar automáticamente solo los formularios correspondientes; no descargar OTs antiguas ni habilitar otros perfiles o permisos.
- Reutilizar el patrón de Calidad y la infraestructura existente de identidad, clave local por dispositivo, paquetes firmados, cifrado de borradores/colas y sincronización. No cambiar el flujo de Calidad ni volver a pedir la clave por cada módulo. Nunca almacenar la clave en texto plano ni sustituir autenticación del servidor.
- Mostrar progreso y resultado real de preparación por módulo; permitir tratar fallos parciales o módulos sin asignaciones sin presentar formularios no preparados como disponibles. Al acceder ya sin red, abrir los paquetes previamente descargados y vigentes; un cambio de OT, turno, versión o permisos requiere nueva conexión para refrescar autorizaciones. No prometer descarga de formularios nuevos sin Internet.
- Mantener contexto por máquina, OT/línea y usuario; no duplicar tarjetas al reabrir o preparar dos veces. Preservar las colas/borradores cifrados históricos y su autor; no borrar ni retipar pendientes v4 a v5. Reutilizar sincronización y manejo de revisión 202.
- Validar en escritorio y móvil: acceso único, los tres módulos con asignaciones y permisos, ausencia de asignaciones, permisos parciales, desconexión real, cierre/reapertura, nueva preparación sin duplicados, cambio de OT, captura y sincronización idempotente. Regresiones Calidad, formularios v5 y flujos previos Bobinas/Rebobinado/Conversión.

**Recordatorio al retomar VINTO:** antes de proponer cambios, leer metodología en main, este expediente actualizado y los pendientes RPROD-T01–T05 + OFFOP-01. Revisar el estado real de la rama/release y plantear el incremento integrado, sin cambios de producción hasta completar las puertas de CI y despliegue. El acceso unificado aún no está implementado.
