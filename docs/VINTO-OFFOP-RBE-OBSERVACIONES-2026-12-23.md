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

### OFFOP-01 — acceso único de Operación (23/12/2026)
- Una entrada desde el encabezado Front operativo Offline y desde recuperación sin red; una clave local, luego selección de módulo y máquina. Con sesión online y permiso production.capture, consulta ofertas publicadas y verifica asignación vigente, estado de ejecución y máquina. Prepara automáticamente cada formulario soportado con sus referencias, firma y autoridad; reusa el paquete vigente si coincide íntegramente con el contexto y la versión. No prepara una máquina sin línea vigente o iniciada ni adivina una selección múltiple ambigua.
- Las bóvedas, firmas, cifrado, borradores, historiales y sincronizadores de los tres sectores son independientes y permanecen intactos. No se guarda la clave en claro, no se reescriben perfiles. Claves históricas distintas: se informa el módulo no desbloqueado y se puede repetir la entrada con la clave anterior. No hay conversión o borrado automático de datos. Caso excepcional de varias líneas legacy: preparación manual desde la línea elegida en Ejecución, recuperación de paquetes ya preparados sin red; no se elige automáticamente una línea.
- La preparación automática vuelve a guardar el shell PWA una vez por entrada online, protege identidad de sesión/dispositivo incluso durante preparación asíncrona y presenta fallos parciales por máquina y formulario. Los formularios sin paquete válido no se habilitan; la cola permanece accesible por perfil desbloqueado incluso si no hay OT vigente, y el envío usa la ruta existente con autor original e idempotencia.
- Pruebas nuevas: plan de ofertas/deduplicación, contexto vigente, estado iniciado, rechazo de líneas ambiguas/obsoletas y paridad de código MP3; se actualiza test de montaje de Bobinas a la entrada común sin suprimir checks de permiso/contexto. Sin nuevas migraciones en OFFOP-01; siguen 0042 y 0043 del incremento anterior.
- Gate pendiente: CI exacto nuevo SHA; ensayo browser móvil/escritorio con permisos reales y OT vigentes, tres sectores con una clave, claves antiguas desiguales, red caída, revocación/versión nueva, cambio de turno, recarga PWA, cola histórica y sincronización idempotente. No afirmar PASS funcional ni desplegar antes de completar cierre integral.

### OFFOP-01 — corrección CI del primer candidato (23/12/2026)
- HEAD 84355eba: 14 jobs frontend fallaron en TypeScript con TS2339 (WorkOrderLine no tiene article_code), y la suite FOFF falló en la prueba de asignación vigente por el mismo valor undefined. Los jobs backend completados consultados pasaron.
- Se toma el código del artículo de la estructura central tipada line.article.code. Se conserva la prueba que exige 10350 y la comparación exacta del contexto; no se cambia el contrato de la OT ni se debilitan aserciones.
- Pruebas locales sobre archivos del HEAD con la corrección: tests/foff-operation-plan.test.ts, 4/4 PASS. Nuevo CI integral requerido (TypeScript, lint, build, PG17). No fusionar/desplegar por este resultado parcial.

### OFFOP-01 — segunda corrección CI (23/12/2026)
- HEAD f0b504e8: 26/27 workflows PASS; FOFF-02 frontend: 63/63 pruebas TypeScript PASS, compilador PASS, ESLint FAIL (seis diagnósticos react-hooks/purity, dos en cada workspace de Bobinas/Rebobinado/Conversión); backend FOFF PASS. Build de este job omitido por el fallo de lint.
- Se extrae la lectura y verificación criptográfica de apertura de formulario a funciones asíncronas de módulo, invocadas solo en la acción explícita de apertura. Se conservan los dos instantes de reloj actuales, la verificación de preparación/paquete/autoridad, las comparaciones de contexto y el rechazo de firmas vencidas antes de habilitar el editor. No se desactiva ninguna regla ESLint ni se alteran checks, migraciones o versiones.
- Se elimina el parámetro catch no utilizado de OFFOP-01. Nuevo CI integral requerido antes de OFFOP-FIX-02 y el release único.


## OFFOP-FIX-02 — auditoría de paridad, 23/12/2026

**Estado:** candidato en PR #292; CI completo y QA funcional pendientes.
Revisión del SHA d5544bbb03fe410148b6c72666e5e32f08a9d28b (27/27 checks exitosos antes de este incremento).
Sin migraciones adicionales ni intervención en VPS.

### Matriz de cobertura

| Sector / máquina | Formularios a contrastar con publicación y concesión |
|---|---|
| Bobinas MP1 | P1-01, P1-02, P1-03 (receptor F3), P1-04 (Registro de consumo de fibra), P1-06 |
| Bobinas MP3 | MP3-01, P1-03, P1-04, P1-06, P1-31; P1-02 únicamente si la versión publicada y política lo permiten |
| Rebobinado BELOIT, OVER, COPASA | P1-07, P1-10 |
| Rebobinado PERICHUN | P1-10, P1-30 |
| Rebobinado TUBETERA | P1-10, P1-29 |
| Conversión GAMBINI, SINCRO_II, SINCRO_III | P1-11 v5, P1-12 v4, P1-16 v4 |
| Conversión OMET_I, OMET_II, 8_2, 8_5, 8002, SERV_4, WALLY, PANUELERA | P1-13 v6, P1-16 v4 |
| Calidad MP1/MP3 (por máquina) | P1-18/22/26/27 y P1-32 v2 (este último requiere OT vigente, no bobina) |
| Calidad MP1/MP3 (por bobina) | P1-19/20/21/24/25/28 |

No reactivar P1-05: la política lo retira de la oferta operativa actual aunque su
definición histórica permanezca. El catálogo de producción y la preparación
offline comparten el motor de elegibilidad; una oferta no equivale a autoridad
de captura. Mantener los controles de OT/línea iniciada, vigencia, versión,
usuario/dispositivo, concesiones y validación del receptor.

### Brechas corregidas

- Los tres editores de Operación ahora reciben nombre de formulario y etiquetas de
  campos/grupos del registro publicado, dentro del contenido de referencia firmado.
  No cambian las claves, opciones, obligatoriedad, unidades, captura ni persistencia.
  P1-07 conserva la presentación Cortes para la clave histórica formato_3.
- P1-19 usa Control de humedad también sin catálogo en memoria.
- Los normalizadores genéricos rechazan texto obligatorio compuesto solo de
  espacios, fechas inexistentes y decimales de más de 40 caracteres antes de poner
  en cola; los opcionales vacíos se omiten. Cero conserva su valor.
- Los paquetes firmados anteriores a este cambio siguen siendo legibles mediante
  fallback de presentación; no se reescriben ni se eliminan pendientes. Preparar
  nuevamente con conexión tras instalar el release para obtener las nuevas etiquetas.

### Verificación

- Node: matriz de 16 definiciones de producción del seed (incluida la histórica P1-05),
  navegación por máquina, round-trip de normalización con y sin etiquetas, regresiones
  de valores, y título de Calidad: 20 pruebas. El seed no sustituye las versiones
  migradas P1-11 v5/P1-13 v6.
- PG17: se amplía la prueba de corte RPROD03A existente después de 0043 para verificar
  el catálogo real de las 18 máquinas, primero sin permisos y luego con concesiones
  explícitas, comparando las ofertas online/offline y sus nombres/versiones;
  además, los campos y grupos publicados contra las referencias offline
  (en Conversión, la definición; los paquetes P1-11/P1-13 se ensayan en el corte
  v4/v5/v6 ya existente). Contrastadas también las políticas Calidad por máquina
  y por bobina con el mapa de autoridad offline. Resultado sujeto a CI.
- QA con cliente pendiente: entrada única con clave local, preparar en red, cortar
  conexión, abrir cada formulario autorizado, guardar/recargar, sincronizar una vez,
  cambiar OT y turno (incluido cruce de medianoche), verificar exclusión de formularios
  sin concesión y conservación de pendientes, móvil y escritorio. Probar P1-11
  v5 con tres posiciones y UM de receta, P1-13 v6 sin bobina y consumos en UN.
  No se certifica captura/sincronización real de todos los formularios solo por
  verificar el catálogo o las definiciones; esta matriz guía el QA posterior.

Mantener el despliegue único del incremento completo; no mezclar correcciones
adicionales de producción ni ejecutar migraciones fuera del preflight autorizado.

### OFFOP-FIX-02 — corrección CI

- SHA b8b7b883ab6812e195a7227dda30b6eb9ab2bd7b: 26/27 workflows PASS; único fallo FOFF-02 consolidated build and security tests (run 51436194379, job 158941491935), dos pruebas en test_foff03_references.py.
- La conexión de prueba devolvía solo fetchone para las nuevas consultas de etiquetas; el campo simulado no tenía ID. Se completa el doble de PostgreSQL con las consultas y filas reales del contrato de presentación, sin cambiar el código productivo ni relajar la validación de firmas, recetas, pesos o versiones.
- Se verifican nombres y etiquetas exactas, digest canónico determinista y que cambiar exclusivamente una etiqueta cambie el digest. CI integral del nuevo SHA pendiente. Sin migraciones ni despliegue.


## Preparación del despliegue único — OFFOP-RBE-DEPLOY-01

CI: 27/27 workflows exitosos sobre `31f2aca12889e1357a0887475af78cd795bdeab0`.
El código funcional de ese candidato se conserva. El ajuste de OPS descrito abajo
requiere su propio gate antes de construir el artefacto principal del HEAD final.

### Ancestralidad y recuperación

- Último SHA productivo reportado: `53527ec5d8bb93980798377ece725bc4f626794a`, 0041.
  Es ancestro del candidato, no hay regresión a main. PR #292 apunta a
  `feature/rpb01-reporte-produccion-bobinas-20261210`; no retargetear a main.
- Recuperación verificada por GitHub: `f6c7868fbf2ea1b9a0dce8a9202c2fcfbdc104e7`
  (25/25 workflows PASS, ancestro del principal inmediatamente anterior a OFFOP-01).
  Conserva P1-13 v6, P1-11 v5, correcciones previas de Bobinas/Rebobinado,
  selección histórica de PV, reportes y los receptores de captura. Retorna a la
  entrada/preparación por sector y no contiene la mejora general de etiquetas de
  OFFOP-FIX-02; es recuperación **acotada a incidencias de acceso unificado /
  presentación**, no resuelve defectos compartidos del backend o de otro módulo.
- Comparación de inventario por blob: los 43 SQL del principal y recuperación son
  idénticos. Dependencias fijadas idénticas (Starlette 1.11.2). Verificadores de
  paquetes firmados por sector idénticos, receptores sin diferencias en la
  comparación; los parsers anteriores ignoran etiquetas de presentación adicionales.
  La compatibilidad operativa, incluido el replay de un paquete nuevo, se debe
  ratificar contra copia aislada antes de migrar producción.
- Nuevas exclusivamente respecto de 0041:
  - `0042_operation_offline_review_forms.sql`: SHA-256 lógico
    `ad7a2b2268f67a61059fe123bc32fe7844558705a4df100b4f36c31d86827536`.
  - `0043_p113_optional_coil_v6.sql`: SHA-256 lógico
    `ba9eb9b46133fb06bb37ae3736b3ba9fc1d2d5281424a444eb6b3b87c74f1552`.
  Conservan versiones/capturas históricas. No activar 53527ec5 ni 32428422 ni
  ningún release previo a 0043 una vez aplicado el esquema nuevo.

### RPROD-T02 — activación con recuperación compatible (OPS)

Hallazgo: deploy.sh comprobaba esquema solo del candidato y luego podía
restaurar automáticamente el symlink de la versión anterior incompatible;
rollback.sh version tampoco verificaba el esquema. Se corrige en GitHub:
`CONFIRM=yes bash deploy.sh activate <principal-sha> <recovery-sha>`.
Ambos releases se preparan y se prueba su esquema antes de la conmutación.
La ruta explícita se registra en .previous-release-path (no se usa como entrada
implícita de recuperación). Tras fallo de healthcheck, se vuelve a comprobar
esquema de la recuperación y el gate D2 antes de conmutar; si no pasa, se
bloquea, no se arranca código antiguo. El comando devuelve error incluso
cuando recupera exitosamente. `rollback.sh version <sha>` valida esquema
de destino bajo el mismo candado antes de mover current. No aplica ni revierte SQL.

Prueba local aislada real de las funciones Bash sobre symlinks temporales con
DB/systemctl/HTTP simulados: 18 pruebas D2, 5 escenarios de activación compatible
(nueva migración, éxito con SHA explícito, healthcheck fallido y recuperación,
drift del esquema antes del fallback, rollback manual incompatible/compatible),
5 healthchecks fail-closed; todas PASS. No representa un ensayo VPS real.
Conservar el gate existente, y comprobar en CI el ajuste OPS. Restauración ante
incidente común a ambos releases: detener escrituras afectadas y escalar;
no restaurar un dump ni descartar colas sin autorización.

### Puertas de corte

1. CI integral/relevante del HEAD final exacto y merge del PR al branch real
   solo tras PASS; verificar árbol equivalente si merge commit difiere.
2. Workflow canónico E2-D2, rama de ejecución main, target_sha exacto principal y
   recuperación en dos ejecuciones independientes. Mismo dominio del piloto.
   TAR + manifiesto de cada ZIP, hashes obtenidos de manifiestos y comprobados
   contra TAR al transferir. No compilar en VPS.
3. Claude verifica salud y SHA activo, permisos/flags sin cambios, contador y
   checksums de migraciones, aislamiento del proyecto. Avisar operadores;
   sincronizar colas antes del corte si pueden y conservar pendientes.
4. Preparar ambos releases (dependencias fijadas; frontend del SHA respectivo).
   En copia restaurada y aislada aplicar 0042/0043, verificar idempotencia,
   v5/v6, revisión form_version_changed, referencias nuevas/anteriores, arranque
   HTTP de ambos y recuperación simulada de fallo sin activar un SHA incompatible.
5. **OPS:** verificar que los scripts instalados coincidan con la base revisada
   o identificar divergencias antes de sustituir; respaldar los scripts y
   conservar su ruta, dueño, permisos, configuración y candado. Instalar solo
   deploy.sh, rollback.sh y lib_common.sh aprobados del SHA final; bash -n y
   pruebas aisladas de D2/health/recuperación. No reemplazar .env ni otros scripts.
6. Respaldo final consistente con servicios detenidos, restauración verificada,
   solo 0042/0043, verificar --check con ambos releases y arrancar/probar el
   candidato. Activar una sola vez con recovery-sha explícito. Healthchecks
   backend, DB, frontend, Nginx y rutas protegidas; evidencias y conteos.
   Recuperación se instala **inactiva**; solo activarla ante incidente.
7. QA cliente pendiente: preparar conexión en los dispositivos, verificar
   acceso único y claves anteriores, todos los formularios autorizados/OT
   vigente, cola/idempotencia y transición de turno/OT; P1-13 v6 sin bobina,
   P1-11 UM y tres posiciones, PV histórico y crías realmente elegibles,
   regresión de reportes/Calidad. RPROD-T04 pendiente de decisión con negocio,
   Excel diferido. No declarar QA funcional PASS por despliegue técnico.

No ejecutar el despliegue desde ChatGPT. Transferencia y ejecución por
PowerShell/Claude conforme a docs/METODOLOGIA-DE-TRABAJO.md.

### LOGIN-01 y cierre CI previo al despliegue único (28/12/2026)

- E1-08: 2547 pruebas, una falla nueva en la prueba antigua de rollback que prohibía cualquier comprobación de esquema. Se sustituye la expectativa obsoleta: el rollback exige el check de solo lectura del release objetivo antes del cambio de current, rechaza esquema incompatible, permite compatible y no aplica/revierte migraciones ni reinicia servicios durante el check. Se conserva el gate RPROD-T02 y las pruebas reales de activación/recuperación del shell. RBE-04 falló antes de ejecutar pruebas por descarga de postgres:17 desde Docker Hub; repetir CI del nuevo SHA sin modificar la lógica RBE ni omitir pruebas.
- Cliente: el diálogo nativo del navegador precede al login VINTO y vuelve en su envío. Compatible con HTTP Basic del proxy; `/api/auth/me` y `/api/auth/login` de VINTO verifican cookie/credenciales propias y deben responder 401 JSON sin desafío Basic cuando no hay autenticación válida. Se añaden aserciones regresivas; no se modifican cookies, sesiones, permisos, contraseñas ni frontend de login. En la plantilla exclusiva de Nginx se explicita `auth_basic off`, conservando allow/deny. La plantilla HTTP NO reemplaza el vhost TLS real.
- **Gate VPS por Claude, en el mismo corte, sin desplegar desde ChatGPT:** antes de cambios, inspeccionar solo el vhost HTTPS de vinto-mvp.baltrekservices.com y sus includes efectivos (`nginx -T`, sin volcar secretos), contrastar 401/WWW-Authenticate del proxy y backend en loopback para raíz, API me y login. Identificar el origen del desafío; si no es Nginx Basic o existe otra capa (proxy/CDN) o un endpoint interno sin control equivalente, detener y comunicar. Confirmar los controles de sesión, TLS, perfiles, ACL de red autorizadas, limitación de solicitudes si existe, y rutas internas/administrativas. No abrir ningún puerto ni alterar otro vhost, TVC, Comercial, flags o backend.env. Hacer respaldo con propietario/permisos/checksum del archivo real y de los includes que deban tocarse; modificar exclusivamente las directivas Basic efectivas para el front y la API VINTO (cancelar herencia/override, no ocultar WWW-Authenticate globalmente), sin sustituir el vhost por la plantilla. Validar nginx -t y activar/reload solo en el corte autorizado. Si falla, restaurar copia exacta y validar/reload; no tocar credenciales, htpasswd, certificados ni otros servicios. Confirmar con sesión limpia y sin Authorization que raíz y estáticos son 200, me y rutas protegidas 401 JSON sin desafío Basic, login inválido 401 sin desafío (un intento con identidad sintética/no existente, preferir ensayo), y que aplicación sigue rechazando operaciones sin sesión/permisos. Login autorizado real y logout debe validarlo QA en navegador privado/escritorio/móvil, más acceso offline con clave local (no eliminar clave offline). Si no se puede verificar causa/control, no declarar LOGIN-01 PASS.
- No hay migración adicional. Recuperación de aplicación sigue compatible con 0042/0043; configuración Nginx tiene su respaldo y rollback independiente, no reasignar auth a un release antiguo. CI del SHA nuevo, artefacto exacto y ensayo aislado pendientes. Un único despliegue junto con OFFOP/RBE y pendientes RPROD; QA funcional posterior.
