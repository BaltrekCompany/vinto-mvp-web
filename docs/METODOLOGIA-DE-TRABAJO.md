# VINTO — METODOLOGIA DE TRABAJO
## Procedimiento definitivo de desarrollo, CI, artefactos, transferencia, despliegue y QA

**Vigencia:** 07/12/2026. **Carácter:** referencia operativa canónica para los nuevos chats de VINTO. **Repositorio:** BaltrekCompany/vinto-mvp-web.

> **Instrucción de continuidad para cualquier asistente:** al recibir “continuemos VINTO”, “revisa la metodología de trabajo” o una referencia a este documento, leer esta guía y el expediente del PR activo **antes de proponer cambios técnicos o de despliegue**. Consultar GitHub en vivo para conocer el HEAD, checks, artefactos y rama vigentes. No confiar en SHA, estado de producción, nombres de ZIP, flags o versiones históricos sin verificarlos. Si el nuevo chat no puede leer GitHub, el usuario debe compartir el enlace o contenido; no afirmar que se leyó sin acceso.

### 1. Propósito y alcance

Repetir de forma consistente el método aprendido en Calidad Offline v7, Conversión Offline, Rebobinado Offline y Bobinas Offline. El proyecto utiliza datos ficticios y todavía no está en uso industrial oficial según los acuerdos históricos; esto habilita QA controlado directamente en producción **sin eliminar los controles mínimos de integridad y rollback**. Si cambia el uso productivo real, reevaluar el riesgo antes de desplegar.

No confundir **CI PASS**, **despliegue técnico PASS** y **QA funcional PASS**. Son tres puertas de salida separadas.

### 2. Responsabilidades: quién hace qué

| Responsable | Trabajo |
| --- | --- |
| **ChatGPT** | Inspeccionar GitHub; auditar y desarrollar código; mantener un PR funcional consolidado; arreglar errores de GitHub Actions, builds y tests; validar los checks del HEAD exacto; verificar el artefacto cuando el usuario lo entregue; mantener documentación; preparar PowerShell y prompt preciso para Claude. |
| **GitHub Actions** | Lint, TypeScript, pruebas backend y frontend, seguridad, migraciones PostgreSQL 17 y regresiones, según workflows existentes; construcción portátil del frontend desde SHA inmutable. |
| **Usuario** | Autorizar cambios de negocio o riesgos altos, ejecutar la descarga final y la transferencia por PowerShell, realizar o coordinar QA. No debe tener que preparar ramas, arreglar CI, ejecutar suites técnicas ni repetir aprobaciones operativas ya concedidas. |
| **Claude Code en VPS** | Inspección productiva mínima; verificar integridad y compatibilidad; respaldo restaurable; aplicar solo migraciones pendientes; instalar el frontend portátil y backend del mismo SHA; healthcheck; activación, rollback y evidencia VPS. |
| **Testers** | QA de interfaz, OT, máquina, permisos, capturas offline, autoguardado, cierre/reapertura, reconexión, idempotencia y verificación funcional en móvil. |

**Separación obligatoria:** ChatGPT no debe saltar directamente a modificar el VPS; Claude no debe introducir fixes permanentes solo en la VPS que no queden reproducidos en GitHub. Nunca pedir contraseñas, claves privadas ni secretos para el chat.

### 3. Método de desarrollo y CI

1. **Auditar antes de tocar.** Revisar la rama/base y el release realmente activo, expediente de la fase, formularios, permisos, contratos, migraciones y regresiones relevantes. No asumir que main contiene necesariamente todos los cambios productivos; comprobar ancestralidad y compatibilidad.
2. **Un PR funcional por incremento**, con correcciones, tests y documentación en ese PR. Evitar PR de trabajo duplicados, PR solo para generar artefactos, migraciones repetidas, nuevos workflows innecesarios y fragmentación por microtareas.
3. Implementar de manera **completa, no solo por archivos aislados**: un componente debe quedar importado/montado en la navegación real, integrado a la máquina/OT/usuario y disponible desde el flujo de UI existente. No crear una segunda interfaz paralela ni reemplazar diseños originales sin decisión funcional.
4. Formularios offline solo por **máquina, OT/línea y permisos efectivos** del servidor; se ocultan formularios de OTs anteriores de la vista actual sin borrar borradores/colas históricos cifrados. Preparar dos veces no debe producir tarjetas duplicadas. Los formularios se definen por versiones y paquetes firmados, nunca por concesiones inventadas en el cliente.
5. Mantener clave local por dispositivo (no sustituye login), firma de preparación y captura, cifrado de borradores y cola, reconexión y sincronización bajo el **autor original**, estados y reintentos idempotentes. Proteger operaciones especializadas F3/P1-03, P1-07 y sus efectos transaccionales/Calidad.
6. **Antes de ejecutar jobs PostgreSQL largos**, revisar los nombres, orden y checksums de las migraciones nuevas contra tests estáticos que enumeran migraciones; corregir listas/fixtures de CI cuando corresponda, sin modificar migraciones ya aplicadas. Usar pruebas rápidas para diagnosticar fallos antes de repetir CI completo.
7. Comprobar CI sobre el **HEAD exacto del PR**. Leer logs fallidos y corregir el código/workflow hasta PASS; nunca declarar PASS basándose en otro SHA o en “checks pendientes”. El operador no dispara manualmente tests comunes para suplir trabajo de ChatGPT.
8. **Gate obligatorio de accesibilidad:** tests que demuestren que los nuevos workspaces, botones y preparación están realmente montados/importados en los puntos de entrada de la app. Gate de arranque backend con HTTP real sobre /health (pip check por sí solo no basta). Mantener dependencias Python reproducibles/fijadas.
9. Solo tras checks pertinentes PASS y compatibilidad confirmada se prepara el artefacto. Mantener un único expediente con causa, diagnóstico, cambios, pruebas, checks, hashes y pendientes.

### 4. Workflow único habitual para artefactos frontend

**Usar como predeterminado:** [VINTO E2-D2 portable frontend artifact](https://github.com/BaltrekCompany/vinto-mvp-web/actions/workflows/e2d2-frontend-artifact.yml).

- En GitHub Actions seleccionar **Run workflow**; rama **main** como rama desde la que se ejecuta el workflow (esto no cambia el código que se compila).
- **target_sha:** SHA inmutable, completo (40 caracteres), del commit **aprobado**, no el valor default ni un SHA de otro PR.
- **domain:** vinto-mvp.baltrekservices.com.
- El workflow hace checkout explícito del target_sha, Node 22.18.0, pnpm 11.25.0, build y prueba de arranque aislado con el script deploy/mvp/scripts/build-frontend-artifact.sh, y verifica el TAR/manifiesto.
- Descargar desde **Artifacts** el ZIP con nombre vinto-mvp-frontend-e2d2-<SHA>.zip. En su interior deben estar vinto-mvp-frontend-<SHA>.tar.gz y vinto-mvp-frontend-<SHA>.manifest.
- **No cambiar sin motivo** al workflow histórico B3, ni compilar frontend en la VPS. Si E2-D2 no está disponible, auditar y justificar una excepción antes de utilizar otro.
- El archivo portable es **solo frontend**: Claude obtiene/instala el backend del mismo SHA desde el repositorio con requirements fijados.

### 5. Transferencia Windows PowerShell → VPS: plantilla oficial

**Parámetros históricos confirmados en el piloto (verificar si cambia la infraestructura):**
- Usuario SSH: ubuntu
- Host: 51.79.65.225
- Puerto SSH: **1724**; ssh -p y scp -P (son distintos)
- Autenticación: contraseña SSH introducida interactivamente, sin escribirla en scripts ni en el chat.
- Carpeta local: Downloads del usuario; nombre ZIP E2-D2 exacto.
- Carpeta remota por release: /home/ubuntu/vinto-offline-<SHA> (o ruta específica de incremento ya acordada, informada a Claude).
- **No copiar el ZIP a la VPS**: extraer en Windows y subir TAR + MANIFEST.

**Regla del asistente al entregar código:** reemplazar la variable SHA por el commit CI PASS y conservar **la misma estructura** de esta plantilla. Si el archivo fue adjuntado en el chat, leer el ZIP y comprobar contenido/tamaño/hash cuando sea posible. No inventar un hash: obtenerlo del manifiesto, compararlo con el TAR y, si el adjunto es accesible, comprobarlo antes de enviar el script. Los PASS finales solo se imprimen al haber terminado realmente las tres etapas locales, SCP y verificación SSH remota.

~~~powershell
$ErrorActionPreference = "Stop"

# VINTO: cambiar solo este SHA por el commit de release validado en CI
$SHA = "REEMPLAZAR_POR_SHA_COMPLETO_DE_40_CARACTERES"

$VPS = "ubuntu@51.79.65.225"
$PORT = 1724
$ZIP = Join-Path $HOME "Downloads\vinto-mvp-frontend-e2d2-$SHA.zip"
$LOCAL = Join-Path $env:TEMP "VINTO-TRANSFER-$SHA"
$REMOTE = "/home/ubuntu/vinto-offline-$SHA"
$NAME = "vinto-mvp-frontend-$SHA"
$TAR = Join-Path $LOCAL "$NAME.tar.gz"
$MANIFEST = Join-Path $LOCAL "$NAME.manifest"

if ($SHA -notmatch '^[0-9a-f]{40}$') { throw "SHA_INVALID" }
if (!(Test-Path -LiteralPath $ZIP)) { throw "ZIP_NOT_FOUND: $ZIP" }

New-Item -ItemType Directory -Force -Path $LOCAL | Out-Null
Expand-Archive -LiteralPath $ZIP -DestinationPath $LOCAL -Force

if (!(Test-Path -LiteralPath $TAR)) { throw "TAR_NOT_FOUND" }
if (!(Test-Path -LiteralPath $MANIFEST)) { throw "MANIFEST_NOT_FOUND" }

$INFO = Get-Content -LiteralPath $MANIFEST -Raw
$MATCH = [regex]::Match($INFO, '(?m)^VINTO_MVP_ARTIFACT_SHA256=([a-fA-F0-9]{64})\r?$')
if (!$MATCH.Success) { throw "MANIFEST_SHA_MISSING" }
$HASH = $MATCH.Groups[1].Value.ToLower()
$ACTUAL = (Get-FileHash -LiteralPath $TAR -Algorithm SHA256).Hash.ToLower()

if ($ACTUAL -ne $HASH) { throw "LOCAL_SHA256_FAIL" }
if (!$INFO.Contains("VINTO_MVP_ARTIFACT_COMMIT=$SHA")) { throw "MANIFEST_COMMIT_FAIL" }
Write-Host "LOCAL_ARTIFACT=PASS" -ForegroundColor Green

# SSH solicita la contrasena en cada conexion. Verificar fingerprint si es primera conexion.
& ssh -p $PORT $VPS "mkdir -p '$REMOTE' && chmod 700 '$REMOTE'"
if ($LASTEXITCODE -ne 0) { throw "REMOTE_DIRECTORY_FAIL" }

& scp -P $PORT "$TAR" "$MANIFEST" "$($VPS):$REMOTE/"
if ($LASTEXITCODE -ne 0) { throw "UPLOAD_FAIL" }
Write-Host "UPLOAD=PASS" -ForegroundColor Green

$CHECK = "cd '$REMOTE' && printf '%s  %s\n' '$HASH' '$NAME.tar.gz' | sha256sum -c - && grep -Fx 'VINTO_MVP_ARTIFACT_COMMIT=$SHA' '$NAME.manifest' && grep -Fx 'VINTO_MVP_ARTIFACT_SHA256=$HASH' '$NAME.manifest'"
& ssh -p $PORT $VPS $CHECK
if ($LASTEXITCODE -ne 0) { throw "REMOTE_INTEGRITY_FAIL" }

Write-Host "VINTO_TRANSFER=PASS" -ForegroundColor Green
Write-Host "REMOTE_INTEGRITY=PASS" -ForegroundColor Green
Write-Host "READY_FOR_CLAUDE=YES" -ForegroundColor Green
Write-Host "Ruta: $REMOTE"
~~~

**Interpretación de errores:** "Connection refused/reset" o REMOTE_INTEGRITY_FAIL significa **no verificado**, incluso si el TAR quizá llegó completo. Nunca ejecutar manualmente los Write-Host de éxito. Claude puede volver a verificar el TAR/manifiesto directamente en VPS, pero no puede declarar descarga íntegra sin comprobarlo. No confundir puerto SSH 1724 con el 22 predeterminado.

**Privacidad y seguridad:** verificar la huella SSH al conectarse por primera vez o si cambia; no desactivar host-key checking ni insertar contraseñas en el código.

### 6. Prompt habitual para Claude Code (generado para cada SHA)

Después de READY_FOR_CLAUDE=YES (o verificación íntegra independiente de Claude), entregar un prompt completo que contenga:

1. Nombre del incremento y objetivo acotado; repositorio, PR, SHA exacto **y** commit productivo anterior reportado.
2. Carpeta remota que imprimió PowerShell; nombre TAR y MANIFEST; hash extraído del manifiesto o verificado.
3. Preflight **mínimo**: verificar commit actual/ancestralidad, salud backend+frontend+PostgreSQL+Nginx, identidad del código y artefacto, migraciones aplicadas vs pendientes, flags, respaldo verificable y rollback. No repetir suites CI/PG17 ni levantar entornos QA auxiliares.
4. Respaldo PostgreSQL verificable/restaurable; proteger secretos/colas/IndexedDB y conservar release anterior. Aplicar **solo migraciones pendientes**. No modificar migraciones históricas ni recrear esquemas sin necesidad.
5. Instalar backend **del mismo SHA**, con dependencias declaradas por el repo, y el frontend TAR compilado de ese SHA. Comprobar un /health HTTP real **antes y después** de activar; verificar /api/health y endpoints protegidos. En correcciones frontend-only no inventar nuevas migraciones.
6. Activar flags únicamente según autorización y estado real de protección, sin alterar flags de otros módulos.
7. Verificación técnica mínima: UI montada y bundle servido, accesos protegidos, no errores nuevos; evitar declarar que se probó móvil si solo hubo validación estática.
8. Ante fallo: detener, rollback versionado seguro y evidencia; no forzar despliegue ni omitir healthchecks.
9. Informe **PASS / PARTIAL / BLOCKED** con SHA previo/nuevo, respaldo, hashes, migraciones, flags, endpoints, observaciones, rollback y QA pendiente. **No pedir microautorizaciones** para acciones ya aprobadas; sí escalar riesgos reales o cambios de alcance.

### 7. QA en producción controlada — aceptación funcional

- Testers y usuario prueban con **OT vigente iniciada por Supervisión**, máquina asignada, sesión auténtica y formularios efectivamente concedidos por backend. No cambiar OT, fechas o concesiones para hacer pasar una prueba.
- Iniciar online y descargar/preparar paquetes firmados, con clave local de Operación, luego desconectar y abrir el front Offline en el **mismo dispositivo/navegador**; comprobar formulario real y etiquetas legibles.
- Llenar, autoguardar, cerrar/reabrir, producir más de una captura cuando esté permitido, conservar borradores y cola cifrada; al volver Internet comprobar sync con autor original y ACK/registro final.
- Preparar dos veces la misma OT: cero duplicados. Cambiar de OT: no mostrar formularios de OT anterior como vigentes; conservar históricos y pendientes para conciliación.
- Revisar casos 201/200/202, permisos revocados y 401/403/409/422; **202 es revisión, no captura operativa exitosa**. Validar idempotencia y efectos de F3 (una bobina y un estado Calidad) y P1-07 (crías si aplica).
- Regresión representativa de Calidad Offline v7, Conversión, Rebobinado, Bobinas, reportes RBE y Tubetes. Documentar defectos en el expediente del PR activo; ChatGPT los corrige y repite el circuito de release cuando haga falta.
- **Sin uso oficial industrial hasta autorización específica**; no confundir pruebas ficticias con certificación de planta.

### 8. Aprendizajes que no deben repetirse

- FOFF07_DEPLOY01: código de workspace y preparación presente pero **no importado/montado**; CI PASS sin prueba del punto de entrada. Solución: prueba obligatoria del montaje y del selector visible.
- FOFF07_DEPLOY02: FastAPI 0.142.2 con opentelemetry-api 1.46.0 dio HTTP 500 en /health por incompatibilidad de firma de get_logger; rollback automático a release sano. Solución: fijar opentelemetry-api==1.45.3 en backend/requirements.txt y ejecutar probe HTTP real; no parchear solo el venv de VPS.
- FOFF07_DEPLOY03: PASS técnico reportado el 04/12/2026 para commit 264048706b85bbb2e11a76a7bea39bdead4d7918; 0036 aplicada y flags ON. **QA real de Bobinas seguía pendiente** porque no había OT vigente al cierre. Estos valores son históricos; verificar el estado real al retomar.
- FOFF05/06: errores de CI al mantener inventarios estáticos de migraciones; preparar migraciones y checksums antes de jobs largos.
- Conversión: formularios fallidos en GAMBINI/OMET_I y descripciones faltantes; no inventar catálogos ni enseñar OTs antiguas como vigentes.
- Procedimiento: no sustituir sin razón el workflow E2-D2 por el B3; no cambiar el estilo de PowerShell entre chats; no hacer que el usuario repita tareas de GitHub, permisos ni pruebas que le corresponden al asistente. No presentar un PASS cuando hay pruebas pendientes o checks de otro SHA.

### 9. Protocolo de inicio de un chat nuevo

1. Usuario puede escribir: **“Seguimos VINTO. Primero revisa docs/METODOLOGIA-DE-TRABAJO.md en main y el expediente del último PR activo; conserva el workflow E2-D2 y el PowerShell habitual.”**
2. ChatGPT lee esta guía y el expediente GitHub más reciente, identifica PR/HEAD/checks, release en VPS **solo según evidencia disponible** y la próxima tarea.
3. Presenta una síntesis muy corta de lo que está PASS, PARTIAL, BLOCKED o pendiente, y **continúa trabajando en GitHub** cuando la solicitud lo autorice.
4. No pregunta nuevamente por decisiones ya documentadas. No inventa acceso VPS ni declara un despliegue hecho sin informe de Claude.
5. Si cambia una decisión operativa, actualizar esta guía **en lugar de crear una segunda metodología**. Mantener links y plantilla PowerShell actualizados.

### 10. Referencias de origen

- docs/VINTO-CALIDAD-OFFLINE-MEMORIA-INTEGRAL-2026-11-26.md
- docs/VINTO-FOFF-METODO-CONSOLIDACION-2026-11-27.md (método histórico; este archivo es ahora la referencia canónica)
- docs/VINTO-FOFF05-DEPLOY02-CIERRE-Y-HALLAZGOS-2026-12-02.md (protocolo ratificado 02/12/2026)
- docs/VINTO-FOFF07-BOBINAS-OFFLINE-CONSOLIDADO-2026-12-03.md (incidentes y cierre técnico)
- .github/workflows/e2d2-frontend-artifact.yml
- deploy/mvp/scripts/build-frontend-artifact.sh

**Regla final:** automatizar trabajo técnico donde corresponda, conservar una sola fuente de verdad, y no sacrificar seguridad mínima ni la verificación visible y funcional por obtener simplemente “checks verdes”.
