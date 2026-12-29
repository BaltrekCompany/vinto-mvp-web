# OPS-02 — pruebas de activación y rollback con privilegios reales

Se integra la suite histórica de 52 casos al workflow existente E2-D2 B2-OPS y se añaden cuatro casos de recuperación compatible y gate D2 (56 en total). El código de despliegue, aplicación, migraciones, configuración y permisos productivos no cambia en este incremento.

## Aislamiento y ejecución

La suite crea dos usuarios reales dentro de un contenedor desechable, configura sudo y escribe unidades de prueba en el sistema de archivos del contenedor. Nunca ejecutarla en el host ni en la VPS. Las validaciones Bash, permisos, symlinks, flock y señales son reales. Se simulan las fronteras externas Python/PostgreSQL, systemctl y HTTP; las regresiones reales de PostgreSQL y el gate de healthchecks se mantienen en sus jobs separados.

El workflow ejecuta estos comandos (desde la raíz de la copia de código):

```bash
docker build --file deploy/mvp/scripts/tests/Dockerfile.activate-hardening \
  --tag vinto-activate-hardening:ci deploy/mvp/scripts
docker run --rm --init --network none \
  --env VINTO_ACTIVATE_TEST_CONTAINER=1 vinto-activate-hardening:ci
```

No se monta el workspace, el socket Docker ni directorios del host; no se pasan credenciales. La compilación de la imagen instala las dependencias de prueba de Ubuntu; la ejecución no tiene red. La suite rechaza su ejecución fuera de un contenedor explícitamente habilitado y devuelve error si no pasan los 56 casos. Las trazas de casos fallidos muestran únicamente datos sintéticos.

## Actualización de las regresiones

- Se distinguen los resultados del chequeo de esquema y el preflight D2, sin sustituir sus funciones Bash.
- Se prueba la elección explícita del recovery-sha, el bloqueo si el anterior no es compatible y no hay recuperación explícita, la recuperación tras fallo de healthcheck y la revalidación inmediatamente antes del rollback automático.
- Se prueba que un rechazo D2 deja el enlace de activación y servicios intactos.
- Las pruebas de señales dirigen la intervención al proceso real que posee el candado; se verifica el resultado de salida y aviso, no únicamente que un envoltorio terminó.
- No se altera ni se simula el resultado de sudo, flock o los enlaces de activación.

**Criterio:** CI del HEAD exacto aprobado, incluido el nuevo job con `56 PASS, 0 FAIL`. No equivale a un despliegue ni a QA funcional. Integrar en el release consolidado solo tras la revisión de checks y autorización del despliegue.
