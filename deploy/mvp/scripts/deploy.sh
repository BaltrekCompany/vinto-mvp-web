#!/usr/bin/env bash
# VINTO MVP WEB — despliegue controlado (CLOUD-DEP-02A: preparado aquí; SE EJECUTA EN DEP-02B,
# tras autorización explícita de quien administra el VPS; NUNCA en este incremento).
# Corregido en CLOUD-DEP-02A.2 (DEP55-02/04) y en CLOUD-DEP-02A.2-R2 (punto 1 de la 3ª auditoría)
# tras las auditorías del PR #55.
#
# CLOUD-DEP-02A.2-R2, punto 1: "migrate" solo aplicaba con autorización explícita, pero nada
# impedía que "postgres-grants" o el primer arranque ("systemd-install") se ejecutaran igual
# aunque el esquema no estuviera migrado (si se saltaban fases fuera de orden). Ahora
# "postgres-grants", "systemd-install" y el reinicio dentro de "activate" verifican primero
# (lib_common.sh::assert_schema_migrated, "migrate.py --check") y se detienen con un mensaje claro
# si el esquema no está completo — la aprobación para APLICAR migraciones sigue siendo manual y
# explícita ("deploy.sh migrate"), esto solo IMPIDE continuar sin haberlo hecho.
#
# Principios de este script:
#   - Nunca toca nginx (eso es un paso separado y posterior — ver deploy/mvp/nginx/README más abajo
#     y Fase 5 de CLOUD-DEP-02A).
#   - Nunca toca TVC: ningún comando aquí nombra postgres-vinto, vinto-web.service, /opt/vinto-web
#     ni vinto_default.
#   - Nunca genera ni imprime contraseñas: exige que el operador ya haya creado
#     backend/.env (en deploy/mvp/env/shared, ver más abajo) y deploy/mvp/docker/.env a partir de
#     las plantillas .example, con las contraseñas reales puestas a mano.
#   - Cada fase se confirma por separado (variable CONFIRM=yes) para que un operador pueda
#     ejecutarlo fase por fase, revisando el resultado de cada una antes de seguir.
#   - No crea el rol vinto_test_admin en ningún momento (no se ejecuta backend/roles/00b_*.sql).
#   - Cada paso que modifica PostgreSQL queda limitado a vinto_piloto/vinto-mvp-postgres: ninguno
#     nombra postgres-vinto ni ninguna base de TVC (DEP55-02).
#
# Versionado por "releases" (DEP55-04): cada "checkout" clona en releases/<sha-completo>/, nunca
# reutiliza ni sobrescribe un release existente. "activate" conmuta atómicamente el symlink
# "current" a un release ya compilado, conservando siempre la referencia a la versión anterior
# (.previous-release-path) y dejando sus archivos intactos para poder revertir con
# rollback.sh version <sha-anterior> sin usar git en absoluto.
#
#   /opt/vinto-mvp-web/
#     shared/backend.env        <- el .env real, con contraseñas, fuera de cualquier release
#     releases/<sha>/           <- un checkout + venv + build completo por versión desplegada
#     current -> releases/<sha> <- symlink activo; lo referencian los units de systemd
#
# CLOUD-DEP-02B.1-C.1 ("build externo + runtime Node aislado"): el frontend ya NO se compila en
# el VPS. "install-frontend-artifact" instala un .tar.gz ya construido en Linux x86_64
# (deploy/mvp/scripts/build-frontend-artifact.sh, ejecutado fuera del VPS) tras verificar, ANTES
# de extraer nada, el commit del manifiesto, el checksum del .tar.gz y cada entrada dentro de él
# (CLOUD-DEP-02B.1-C.2, DEP56-01: ninguna fuera de "standalone/", ningún enlace ni dispositivo).
# "install-node-runtime" instala Node OFICIAL bajo $APP_DIR/runtime/ (nunca /usr/bin, nunca apt,
# nunca el PATH global) tras verificar su checksum contra env/node-runtime-checksums.txt, un
# archivo VERSIONADO en este repositorio (DEP56-02: nunca contra un SHASUMS256.txt suministrado
# junto al tarball en el momento de instalar — eso no demuestra procedencia). "validate-compose"
# resuelve el YAML de Postgres con el comando Compose disponible (plugin "docker compose" o
# binario "docker-compose", el que exista en el host — ver lib_common.sh::detect_compose_cmd) en
# modo silencioso (DEP56-03: nunca imprime la configuración resuelta, que contendría contraseñas),
# sin levantar ningún contenedor.
#
# Uso previsto (en el VPS, por fases, en este orden). DEP55-R2-02: el preflight ya no es un paso
# único — "preflight" cubre infraestructura/coexistencia, "preflight-build-deps" dependencias de
# compilación (repetir tras 'user-and-dirs', una vez existe el usuario de servicio) y
# "preflight-startup" justo antes de activar/arrancar:
#   CONFIRM=yes bash deploy.sh preflight
#   CONFIRM=yes bash deploy.sh user-and-dirs
#   bash deploy.sh preflight-build-deps
#   CONFIRM=yes bash deploy.sh install-node-runtime <version> <tarball>
#   CONFIRM=yes AUTHORIZED_COMMIT=<sha> bash deploy.sh checkout <sha>
#   CONFIRM=yes bash deploy.sh link-backend-env <sha>  (solo si 'checkout' avisó que
#     shared/backend.env todavía no existía; ver CLOUD-DEP-02B.2-C más abajo — normalmente
#     'checkout' ya crea este enlace por sí solo y este paso no hace falta)
#   CONFIRM=yes bash deploy.sh python-venv <sha>
#   CONFIRM=yes bash deploy.sh install-frontend-artifact <sha> <tar.gz> <manifiesto>
#   bash deploy.sh preflight-startup
#   (ACTUALIZACIÓN de un release nuevo sobre un esquema ya instalado, MF-13-03B PR-C: ANTES de 'activate')
#   bash deploy.sh check-release <sha>                                  (solo lectura: ¿basta el esquema para ese release?)
#   CONFIRM=yes AUTHORIZED_COMMIT=<sha> bash deploy.sh migrate-release <sha>  (aplica lo que falte; no activa nada)
#   CONFIRM=yes bash deploy.sh activate <sha> [recovery-sha]
#   CONFIRM=yes TVC_BACKUP_CONFIRMED=yes bash deploy.sh postgres-up
#   CONFIRM=yes bash deploy.sh postgres-bootstrap-db
#   CONFIRM=yes bash deploy.sh postgres-roles
#   CONFIRM=yes bash deploy.sh migrate
#   CONFIRM=yes bash deploy.sh postgres-grants
#   CONFIRM=yes bash deploy.sh import-reference
#   CONFIRM=yes bash deploy.sh systemd-install
#   CONFIRM=yes bash deploy.sh healthcheck

set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/BaltrekCompany/vinto-mvp-web.git}"
SERVICE_USER=vinto-mvp
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=./lib_common.sh
source "$SCRIPT_DIR/lib_common.sh"
APP_DIR="$MVP_APP_DIR"

require_full_sha() {
  local commit="$1"
  if ! [[ "$commit" =~ ^[0-9a-f]{40}$ ]]; then
    echo "FALLA: '$commit' no es un SHA completo de 40 caracteres hexadecimales. Nunca se acepta una rama o un tag como commit a desplegar: podrían moverse después de autorizarse. Usar 'git rev-parse <ref>' para resolverlo primero." >&2
    exit 1
  fi
}

phase_preflight() {
  bash "$SCRIPT_DIR/preflight.sh" infra
}

phase_preflight_build_deps() {
  bash "$SCRIPT_DIR/preflight.sh" build-deps
}

phase_preflight_startup() {
  bash "$SCRIPT_DIR/preflight.sh" startup
}

phase_user_and_dirs() {
  require_confirm
  assert_service_user_is_ours "$SERVICE_USER"
  if id "$SERVICE_USER" >/dev/null 2>&1; then
    echo "El usuario $SERVICE_USER ya existe; no se recrea." >&2
  else
    sudo useradd --system --no-create-home --shell /usr/sbin/nologin "$SERVICE_USER"
    echo "Usuario de servicio $SERVICE_USER creado (sin login, sin home, aislado de 'ubuntu')."
  fi
  sudo mkdir -p "$APP_DIR/releases" "$APP_DIR/shared"
  sudo chown -R "$SERVICE_USER:$SERVICE_USER" "$APP_DIR"
  sudo chmod 750 "$APP_DIR" "$APP_DIR/releases" "$APP_DIR/shared"
  echo "Comprobando que $SERVICE_USER NO tiene acceso a los directorios de TVC (aislamiento, DEP55-04):"
  for path in "$TVC_APP_DIR" "$TVC_ETL_DIR"; do
    if sudo -u "$SERVICE_USER" test -r "$path" 2>/dev/null; then
      echo "FALLA: $SERVICE_USER puede leer $path. Esto no debería ser posible; revisar permisos antes de continuar." >&2
      exit 1
    else
      echo "  OK: $SERVICE_USER no puede leer $path."
    fi
  done
  if ! mvp_test -f "$APP_DIR/shared/backend.env"; then
    echo "AVISO: $APP_DIR/shared/backend.env todavía no existe. Copiarlo de deploy/mvp/env/backend.env.example, completar con contraseñas reales y dejarlo con permisos 600, propietario $SERVICE_USER, antes de 'python-venv'." >&2
  fi
}

# Clona el commit EXACTO en un directorio de release nuevo, propio e inmutable. Nunca toca
# "current" (eso lo hace únicamente "activate", tras compilar con éxito) ni un release existente.
phase_checkout() {
  require_confirm
  local commit="${1:?Uso: deploy.sh checkout <commit-sha-40-caracteres>}"
  require_full_sha "$commit"
  if [ "${AUTHORIZED_COMMIT:-}" != "$commit" ]; then
    echo "FALLA: definir AUTHORIZED_COMMIT=$commit (exactamente igual al commit pedido) para confirmar de forma deliberada que ESTE commit concreto está autorizado a desplegarse. No hay valor por defecto ni atajo." >&2
    exit 1
  fi
  assert_service_user_is_ours "$SERVICE_USER"
  assert_can_read_mvp_private_paths
  local release_dir="$APP_DIR/releases/$commit"
  if mvp_test -e "$release_dir"; then
    echo "FALLA: ya existe $release_dir. Un release nunca se sobrescribe; si ya se compiló, usar 'activate $commit' directamente. Si está corrupto, revisar y borrar a mano tras confirmar que no es la versión activa." >&2
    exit 1
  fi
  sudo -u "$SERVICE_USER" mkdir -p "$APP_DIR/releases"
  sudo -u "$SERVICE_USER" git clone --quiet "$REPO_URL" "$release_dir"
  local actual_origin
  actual_origin="$(sudo -u "$SERVICE_USER" git -C "$release_dir" remote get-url origin)"
  if [ "$actual_origin" != "$REPO_URL" ]; then
    echo "FALLA: el origin clonado ('$actual_origin') no coincide con REPO_URL ('$REPO_URL'). No se usa este checkout." >&2
    sudo rm -rf "$release_dir"
    exit 1
  fi
  if ! sudo -u "$SERVICE_USER" git -C "$release_dir" cat-file -e "${commit}^{commit}" 2>/dev/null; then
    echo "FALLA: el commit $commit no existe en $REPO_URL. No se usa este checkout." >&2
    sudo rm -rf "$release_dir"
    exit 1
  fi
  # Checkout fresco en un directorio recién clonado y vacío: nunca hay cambios locales que
  # pudieran perderse, así que no se necesita (ni se usa) reset --hard/clean -f/checkout -- .
  sudo -u "$SERVICE_USER" git -C "$release_dir" checkout --quiet "$commit"
  local actual_head
  actual_head="$(sudo -u "$SERVICE_USER" git -C "$release_dir" rev-parse HEAD)"
  if [ "$actual_head" != "$commit" ]; then
    echo "FALLA: HEAD tras el checkout ($actual_head) no coincide con el commit pedido ($commit)." >&2
    exit 1
  fi
  echo "Checkout de $actual_head confirmado en $release_dir (origin verificado, commit autorizado explícitamente)."
  if mvp_test -f "$APP_DIR/shared/backend.env"; then
    sudo -u "$SERVICE_USER" mkdir -p "$release_dir/backend"
    sudo -u "$SERVICE_USER" ln -s ../../../shared/backend.env "$release_dir/backend/.env"
  else
    echo "AVISO: $APP_DIR/shared/backend.env no existe todavía; crearlo antes de 'python-venv $commit'." >&2
  fi
  if mvp_test -e "$APP_DIR/current"; then
    mvp_readlink_f "$APP_DIR/current" | sudo -u "$SERVICE_USER" tee "$release_dir/.previous-release-path" >/dev/null
    echo "Referencia a la versión anterior guardada (no se activa todavía)."
  fi
}

# CLOUD-DEP-02B.2-C: 'checkout' solo crea backend/.env -> shared/backend.env EN EL MOMENTO del
# clonado, si shared/backend.env ya existe entonces (ver phase_checkout más arriba); un release
# clonado ANTES de que shared/backend.env existiera queda sin ese enlace para siempre, y
# 'checkout' nunca se repite sobre un release ya existente (DEP55-04). Esta fase cierra ese hueco
# SIN repetir checkout ni python-venv: crea (o confirma que ya existe) exactamente ese mismo
# enlace relativo, sobre un release que ya está en disco.
#
# Idempotente por diseño: una segunda ejecución con el enlace ya correcto no hace nada (exit 0).
# Nunca sobrescribe algo inesperado: un archivo regular, un directorio, o un enlace que apunte a
# otro destino se rechazan sin tocarlos. Deliberadamente se comprueba "-L" ANTES de "-e": "-e"
# sigue el enlace hasta su destino final, así que un enlace ROTO (el destino no existe en este
# instante) haría que "-e" reportara "no existe" — un falso negativo que llevaría a intentar
# "ln -s" sobre un enlace que, de hecho, ya está ahí (fallaría con un error de "ln" confuso en vez
# de un mensaje claro). "-L" detecta la presencia del enlace en sí, resuelva o no.
#
# DEP60-01 (auditoría del PR #60): "shared/backend.env" debe ser un ARCHIVO REGULAR, nunca un
# enlace simbólico, INCLUSO si ese enlace resolviera a un archivo válido con permisos/propietario
# correctos. Antes, "mvp_test -f" seguía un enlace hasta su destino y lo aceptaría en ese caso —
# un enlace introduce una segunda ruta de control sobre el contenido real (quien pueda reescribir
# el DESTINO del enlace cambia efectivamente las credenciales sin tocar nunca
# "shared/backend.env" en sí) que esta fase no puede verificar de forma fiable con un chequeo de
# permisos/propietario sobre el enlace. Se rechaza explícitamente ANTES de cualquier otra
# comprobación. Una vez descartado ese caso, "stat" sin "-L" sobre el propio archivo (ya
# confirmado regular, nunca un enlace) es equivalente a "stat -L" y evita la inconsistencia previa
# entre el chequeo de propietario (sin "-L") y el de permisos (con "-L"). Además, tras crear (o
# confirmar) el enlace backend/.env, se verifica que resuelve EXACTAMENTE al mismo
# "shared/backend.env" real (comparando "readlink -f" de ambos), no solo que el texto del enlace
# es el esperado.
phase_link_backend_env() {
  require_confirm
  local commit="${1:?Uso: deploy.sh link-backend-env <commit-sha>}"
  require_full_sha "$commit"
  assert_service_user_is_ours "$SERVICE_USER"
  assert_can_read_mvp_private_paths
  local release_dir="$APP_DIR/releases/$commit"
  if ! mvp_test -d "$release_dir"; then
    echo "FALLA: $release_dir no existe. Ejecutar 'checkout $commit' primero (esta fase nunca clona ni hace checkout)." >&2
    exit 1
  fi
  if mvp_test -L "$APP_DIR/shared/backend.env"; then
    echo "FALLA: $APP_DIR/shared/backend.env es un enlace simbólico. Debe ser un archivo regular, incluso si el enlace resuelve a un archivo válido (DEP60-01): un enlace añade una segunda ruta de control sobre el contenido que esta fase no puede verificar de forma fiable. Reemplazarlo por el archivo real antes de continuar." >&2
    exit 1
  fi
  if ! mvp_test -f "$APP_DIR/shared/backend.env"; then
    echo "FALLA: $APP_DIR/shared/backend.env no existe todavía. Crearlo (ver env/backend.env.example), con permisos 600 y propietario $SERVICE_USER, antes de continuar." >&2
    exit 1
  fi
  local owner
  owner="$(mvp_stat '%U' "$APP_DIR/shared/backend.env")"
  if [ "$owner" != "$SERVICE_USER" ]; then
    echo "FALLA: $APP_DIR/shared/backend.env pertenece a '$owner', debe pertenecer a $SERVICE_USER. Corregir (chown) antes de continuar; no se crea ningún enlace hacia un archivo con propietario incorrecto." >&2
    exit 1
  fi
  local perms
  # Ya se confirmó arriba que NO es un enlace (DEP60-01): "stat" sin "-L" sobre el propio archivo
  # regular es equivalente a "stat -L" aquí, sin la inconsistencia previa entre este chequeo y el
  # de propietario de arriba (que tampoco usaba "-L").
  perms="$(mvp_stat '%a' "$APP_DIR/shared/backend.env")"
  if [ "$perms" != "600" ]; then
    echo "FALLA: $APP_DIR/shared/backend.env tiene permisos $perms, deben ser 600. Corregir a mano y reintentar." >&2
    exit 1
  fi
  local link_path="$release_dir/backend/.env"
  local expected_target="../../../shared/backend.env"
  local resolved_backend_env
  resolved_backend_env="$(mvp_readlink_f "$APP_DIR/shared/backend.env")"
  if mvp_test -L "$link_path"; then
    local existing_target
    existing_target="$(sudo -u "$SERVICE_USER" readlink "$link_path")"
    if [ "$existing_target" != "$expected_target" ]; then
      echo "FALLA: $link_path ya es un enlace simbólico, pero apunta a '$existing_target', no a '$expected_target'. No se sobrescribe un enlace ajeno ni roto hacia otro destino." >&2
      exit 1
    fi
    # Requisito 4 (DEP60-01): el texto del enlace coincide, pero confirmar TAMBIÉN que resuelve
    # exactamente al shared/backend.env real -- no basta con comparar cadenas de texto.
    local resolved_link
    resolved_link="$(mvp_readlink_f "$link_path")"
    if [ "$resolved_link" != "$resolved_backend_env" ]; then
      echo "FALLA: $link_path tiene el texto de enlace esperado, pero resuelve a '$resolved_link', no a '$resolved_backend_env' (shared/backend.env real). No se continúa sin entender la discrepancia." >&2
      exit 1
    fi
    echo "$link_path ya es el enlace esperado -> shared/backend.env (resuelve exactamente a $resolved_backend_env); operación idempotente, nada que cambiar."
    return 0
  fi
  if mvp_test -e "$link_path"; then
    echo "FALLA: $link_path ya existe y no es un enlace simbólico (archivo regular o directorio). No se sobrescribe." >&2
    exit 1
  fi
  sudo -u "$SERVICE_USER" mkdir -p "$release_dir/backend"
  sudo -u "$SERVICE_USER" ln -s "$expected_target" "$link_path"
  local resolved_new_link
  resolved_new_link="$(mvp_readlink_f "$link_path")"
  if [ "$resolved_new_link" != "$resolved_backend_env" ]; then
    echo "FALLA: el enlace recién creado en $link_path resuelve a '$resolved_new_link', no a '$resolved_backend_env' (shared/backend.env real). No se confirma la operación como exitosa; revisar a mano." >&2
    exit 1
  fi
  echo "Enlace creado: $link_path -> shared/backend.env (resuelve exactamente a $resolved_backend_env; release $commit ya existente, no se repitió checkout)."
}

phase_python_venv() {
  require_confirm
  assert_can_read_mvp_private_paths
  local commit="${1:?Uso: deploy.sh python-venv <commit-sha>}"
  require_full_sha "$commit"
  local release_dir="$APP_DIR/releases/$commit"
  if ! mvp_test -d "$release_dir"; then
    echo "FALLA: $release_dir no existe. Ejecutar 'checkout $commit' primero." >&2
    exit 1
  fi
  if ! mvp_test -f "$release_dir/backend/.env"; then
    echo "FALTA $release_dir/backend/.env (enlace a shared/backend.env, creado por 'checkout' si shared/backend.env ya existía). No se continúa." >&2
    exit 1
  fi
  local perms
  # "-L" para resolver el enlace hasta shared/backend.env real: son SUS permisos los que importan.
  perms="$(sudo -u "$SERVICE_USER" stat -L -c '%a' "$release_dir/backend/.env")"
  if [ "$perms" != "600" ]; then
    echo "$APP_DIR/shared/backend.env tiene permisos $perms, deben ser 600. Corregir a mano y reintentar." >&2
    exit 1
  fi
  sudo -u "$SERVICE_USER" python3.12 -m venv "$release_dir/backend/.venv"
  sudo -u "$SERVICE_USER" "$release_dir/backend/.venv/bin/pip" install --no-cache-dir -r "$release_dir/backend/requirements.txt"
}

# CLOUD-DEP-02B.1-C.1: el frontend YA NO se compila en el VPS (eso exigiría Node/Corepack/pnpm
# instalados allí, aunque fuera de forma aislada, con todo el peso de un toolchain de build). Se
# compila fuera (deploy/mvp/scripts/build-frontend-artifact.sh, en Linux x86_64, igual arquitectura
# que el VPS) y el resultado — un .tar.gz de dist/standalone/ + un manifiesto de texto con el
# commit, la versión de Node usada y el checksum SHA-256 — se transfiere al VPS por el canal que
# decida el operador (scp/rsync; fuera del alcance de este script) ANTES de llamar a esta fase.
#
# Esta fase NUNCA confía en el nombre de archivo ni en la ruta: valida que el manifiesto declara
# EXACTAMENTE el commit pedido y que el checksum del artefacto coincide con el del manifiesto,
# ANTES de extraer nada. Si cualquiera de las dos cosas no coincide, rechaza el artefacto sin
# tocar el release. Nunca sobrescribe un "dist/" ya instalado en ese release.
phase_install_frontend_artifact() {
  require_confirm
  assert_can_read_mvp_private_paths
  local commit="${1:?Uso: deploy.sh install-frontend-artifact <sha> <artefacto.tar.gz> <manifiesto>}"
  require_full_sha "$commit"
  local artifact="${2:?Uso: deploy.sh install-frontend-artifact <sha> <artefacto.tar.gz> <manifiesto>}"
  local manifest="${3:?Uso: deploy.sh install-frontend-artifact <sha> <artefacto.tar.gz> <manifiesto>}"
  local release_dir="$APP_DIR/releases/$commit"
  if ! mvp_test -d "$release_dir"; then
    echo "FALLA: $release_dir no existe. Ejecutar 'checkout $commit' primero." >&2
    exit 1
  fi
  if [ ! -f "$artifact" ]; then
    echo "FALLA: no existe el artefacto $artifact." >&2
    exit 1
  fi
  if [ ! -f "$manifest" ]; then
    echo "FALLA: no existe el manifiesto $manifest." >&2
    exit 1
  fi
  local manifest_commit manifest_sha256
  manifest_commit="$(env_value "$manifest" VINTO_MVP_ARTIFACT_COMMIT)" || {
    echo "FALLA: el manifiesto no declara VINTO_MVP_ARTIFACT_COMMIT (ver mensaje anterior). Artefacto rechazado." >&2
    exit 1
  }
  manifest_sha256="$(env_value "$manifest" VINTO_MVP_ARTIFACT_SHA256)" || {
    echo "FALLA: el manifiesto no declara VINTO_MVP_ARTIFACT_SHA256 (ver mensaje anterior). Artefacto rechazado." >&2
    exit 1
  }
  if [ "$manifest_commit" != "$commit" ]; then
    echo "FALLA: el manifiesto declara el commit '$manifest_commit', no coincide con el commit pedido '$commit'. Artefacto rechazado, no se instala nada." >&2
    exit 1
  fi
  local actual_sha256
  actual_sha256="$(sha256sum "$artifact" | awk '{print $1}')" || true
  if [ "$actual_sha256" != "$manifest_sha256" ]; then
    echo "FALLA: el checksum del artefacto ($actual_sha256) no coincide con el declarado en el manifiesto ($manifest_sha256). Artefacto rechazado, no se instala nada." >&2
    exit 1
  fi
  if mvp_test -e "$release_dir/dist"; then
    echo "FALLA: $release_dir/dist ya existe. Nunca se sobrescribe un artefacto ya instalado en este release." >&2
    exit 1
  fi

  # CLOUD-DEP-02B.1-C.2, DEP56-01: el commit/checksum ya verificados arriba demuestran que el
  # .tar.gz es EL QUE SE ESPERABA, pero no dicen nada sobre lo que hay DENTRO de cada entrada —
  # un artefacto con esas dos cosas correctas podría igual contener una ruta absoluta, un
  # recorrido "../", un enlace simbólico que escape del destino, o un dispositivo. Se valida cada
  # entrada ANTES de extraer (todas deben vivir bajo "standalone/", ninguna puede ser un enlace ni
  # un tipo especial) y se usa el filtro endurecido "data" de tarfile (Python 3.12, PEP 706) como
  # segunda barrera, nunca solo una de las dos. Se extrae en un STAGING propio, nunca directamente
  # sobre el release: solo si TODO resulta íntegro se mueve (mv, no copia parcial) al destino
  # final. El staging se borra en cualquier salida de esta fase (trap EXIT), nunca queda basura
  # propia ni se toca ninguna ruta ajena al staging/release de este commit.
  local staging_parent="$APP_DIR/.artifact-staging"
  sudo -u "$SERVICE_USER" mkdir -p "$staging_parent"
  local staging_dir
  staging_dir="$(sudo -u "$SERVICE_USER" mktemp -d "$staging_parent/XXXXXXXX")" || {
    echo "FALLA: no se pudo crear un directorio de staging." >&2
    exit 1
  }
  # shellcheck disable=SC2064 # se expande AHORA: la ruta exacta de ESTE staging.
  trap "sudo -u '$SERVICE_USER' rm -rf '$staging_dir' >/dev/null 2>&1" EXIT

  if ! sudo -u "$SERVICE_USER" python3.12 - "$artifact" "$staging_dir" <<'PYEOF'
import sys
import tarfile

artifact_path, staging_dir = sys.argv[1], sys.argv[2]
try:
    with tarfile.open(artifact_path, "r:gz") as tar:
        for member in tar.getmembers():
            name = member.name
            if name.startswith("/") or name.startswith("\\"):
                print(f"FALLA: ruta absoluta no permitida: {name}", file=sys.stderr)
                sys.exit(1)
            # Comprobación por COMPONENTE (no solo el prefijo de texto): "standalone/../../x"
            # empieza literalmente por "standalone/" pero sale del destino igualmente — se
            # rechaza aquí por nombre, y el filtro "data" de abajo es además la segunda barrera
            # real (confirmado: es quien efectivamente detiene un recorrido así).
            parts = name.split("/")
            if ".." in parts or "." in parts:
                print(f"FALLA: la entrada contiene un componente '..' o '.': {name}", file=sys.stderr)
                sys.exit(1)
            if parts[0] != "standalone":
                print(f"FALLA: entrada fuera de 'standalone/': {name}", file=sys.stderr)
                sys.exit(1)
            if member.issym() or member.islnk():
                print(f"FALLA: entrada de tipo enlace no permitida: {name}", file=sys.stderr)
                sys.exit(1)
            if not (member.isfile() or member.isdir()):
                print(f"FALLA: entrada de tipo no permitido ({member.type!r}): {name}", file=sys.stderr)
                sys.exit(1)
        # El filtro "data" (PEP 706, Python >= 3.12) es la segunda barrera: rechaza además rutas
        # absolutas, recorridos "..", y cualquier enlace/dispositivo que esta validación propia
        # hubiera dejado pasar por error.
        tar.extractall(path=staging_dir, filter="data")
except Exception as exc:  # noqa: BLE001 - cualquier excepción de tarfile es un rechazo, no un bug.
    print(f"FALLA: artefacto rechazado por tarfile: {exc}", file=sys.stderr)
    sys.exit(1)
PYEOF
  then
    echo "FALLA: el artefacto contiene entradas no permitidas (fuera de standalone/, enlaces, dispositivos, u otra violación detectada por el filtro 'data'). Rechazado, no se instaló nada." >&2
    exit 1
  fi

  if ! mvp_test -f "$staging_dir/standalone/server.js"; then
    echo "FALLA: el artefacto extraído (en staging) no contiene standalone/server.js. No se mueve nada al release." >&2
    exit 1
  fi

  sudo -u "$SERVICE_USER" mkdir -p "$release_dir/dist"
  sudo -u "$SERVICE_USER" mv -T "$staging_dir/standalone" "$release_dir/dist/standalone"
  trap - EXIT
  sudo -u "$SERVICE_USER" rm -rf "$staging_dir"
  echo "Artefacto frontend instalado y verificado para $commit (commit y checksum coinciden con el manifiesto: $actual_sha256; contenido del tar validado entrada por entrada antes de extraer)."
}

# Instala una versión de Node AISLADA bajo $APP_DIR/runtime/, nunca en /usr/bin ni vía apt (nunca
# toca el PATH global, compartido con TVC/ETL).
#
# CLOUD-DEP-02B.1-C.2, DEP56-02: comparar el tarball contra un SHASUMS256.txt que viaja JUNTO a
# él (pasado como argumento, controlado por el mismo operador que el tarball) NO demuestra
# procedencia — quien pueda sustituir uno puede sustituir el otro. El checksum esperado se lee
# AHORA de env/node-runtime-checksums.txt, un archivo VERSIONADO en este repositorio cuyos valores
# se obtuvieron de forma independiente directamente desde nodejs.org y cuyo cambio exige un commit
# y una revisión de PR — nunca de un archivo suministrado en el momento de instalar. Si la versión
# pedida no está en esa lista, se rechaza: aprobarla es un cambio de código, no una decisión del
# operador en el momento del despliegue. Verificado ANTES de extraer nada; "runtime/active" nunca
# cambia si cualquier validación falla. Nunca borra una versión anterior: cada versión vive en su
# propio directorio (node-v<version>-linux-x64/) y "active" es un symlink que se conmuta
# atómicamente, igual que "current" para los releases de código.
#
# CLOUD-DEP-02B.1-D.1 (defecto real encontrado en el VPS, DEP-02B.1-D): $APP_DIR es 750, propiedad
# de $SERVICE_USER — el operador que invoca deploy.sh (en el VPS real, "ubuntu", que NUNCA ejecuta
# este script completo como root/sudo) no puede ver nada dentro de ese árbol. Las comprobaciones
# de existencia/ejecutabilidad sobre una ruta DENTRO de $APP_DIR se hacían como ese operador, así
# que SIEMPRE fallaban con un "FALLA" que en realidad era un "permission denied" disfrazado —
# incluso cuando la extracción (que sí usaba "sudo -u") había funcionado perfectamente. Ahora toda
# lectura dentro de $APP_DIR/runtime se hace explícitamente "sudo -u $SERVICE_USER"; el checksum
# del tarball de entrada sigue calculándose SIN sudo (el operador debe poder verificarlo por sí
# mismo, y el tarball debe vivir en una ruta legible para él, nunca en un árbol exclusivo de
# $SERVICE_USER). Además de comprobar que "bin/node" existe y es ejecutable, ahora se comprueba la
# VERSIÓN real que reporta ("node --version", como $SERVICE_USER) contra la pedida: un directorio
# con el nombre correcto pero contenido parcial, corrupto o de otra versión ya no se acepta como
# "instalación existente" — se rechaza explícitamente, sin sobrescribirlo ni borrarlo nunca de
# forma automática (eso exigiría intervención manual deliberada). Si "runtime/active" ya apunta a
# exactamente este runtime_dir, la operación es idempotente (no vuelve a escribir INSTALLED.log).
phase_install_node_runtime() {
  require_confirm
  local version="${1:?Uso: deploy.sh install-node-runtime <version> <tarball.tar.xz>}"
  local tarball="${2:?Uso: deploy.sh install-node-runtime <version> <tarball.tar.xz>}"
  local checksums_file="$SCRIPT_DIR/../env/node-runtime-checksums.txt"
  if ! [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    echo "FALLA: '$version' no tiene forma de versión (X.Y.Z)." >&2
    exit 1
  fi
  local tarball_name="node-v${version}-linux-x64.tar.xz"
  if [ "$(basename "$tarball")" != "$tarball_name" ]; then
    echo "FALLA: el tarball se llama '$(basename "$tarball")', se esperaba exactamente '$tarball_name'. Rechazado." >&2
    exit 1
  fi
  if [ ! -f "$checksums_file" ]; then
    echo "FALLA: no existe $checksums_file. No se puede instalar ninguna versión de Node sin un checksum aprobado y versionado en el repositorio." >&2
    exit 1
  fi
  local expected_sha256
  expected_sha256="$(grep -E "^${version} " "$checksums_file" | awk '{print $2}')" || true
  if [ -z "$expected_sha256" ]; then
    echo "FALLA: la versión '$version' no está en $checksums_file (no fue aprobada para este proyecto). Añadirla allí mediante una revisión de PR, con un checksum obtenido independientemente de nodejs.org, antes de poder instalarla." >&2
    exit 1
  fi
  # El checksum se calcula SIN sudo, como el propio operador que invoca este script: el tarball
  # debe vivir en una ruta que ESE usuario pueda leer directamente (p. ej. un directorio temporal
  # neutral, legible también por $SERVICE_USER para la extracción de más abajo), nunca dentro de
  # un árbol exclusivo de $SERVICE_USER — ahí el operador no podría ni siquiera comprobar que el
  # tarball es el que cree que es.
  if [ ! -r "$tarball" ]; then
    echo "FALLA: '$tarball' no existe o no se puede leer con los permisos de quien invoca este script. Colocar el tarball en una ruta legible tanto para este operador como para $SERVICE_USER (que lo necesitará para extraerlo) ANTES de reintentar; nunca dentro de un árbol exclusivo de $SERVICE_USER." >&2
    exit 1
  fi
  local actual_sha256
  actual_sha256="$(sha256sum "$tarball" | awk '{print $1}')" || true
  if [ "$actual_sha256" != "$expected_sha256" ]; then
    echo "FALLA: el checksum del tarball ($actual_sha256) no coincide con el aprobado en el repositorio ($expected_sha256) — posible archivo corrupto o manipulado. Rechazado, no se instala; 'runtime/active' no se modifica." >&2
    exit 1
  fi

  # Identidad efectiva: toda comprobación/escritura DENTRO de $APP_DIR debe hacerse como
  # $SERVICE_USER, nunca como el operador que invoca este script (ver nota arriba). Si
  # "sudo -u $SERVICE_USER" no funciona en absoluto desde este invocador (sudoers mal configurado,
  # usuario inexistente, etc.), detenerse aquí, ANTES de intentar ninguna extracción — nunca dejar
  # que un "mkdir"/"tar" a medio camino sea lo que revele el problema de permisos.
  assert_service_user_is_ours "$SERVICE_USER"
  if ! sudo -u "$SERVICE_USER" true 2>/dev/null; then
    echo "FALLA: no se puede ejecutar 'sudo -u $SERVICE_USER' desde este invocador. Revisar la configuración de sudoers antes de reintentar; no se intenta ninguna extracción." >&2
    exit 1
  fi

  local runtime_dir="$APP_DIR/runtime/node-v${version}-linux-x64"
  local expected_node_version="v${version}"

  # node_runtime_version <dir> -- "" si no hay un bin/node ejecutable (como $SERVICE_USER) en ese
  # directorio, o la versión que reporta (p. ej. "v22.18.0") si lo hay.
  node_runtime_version() {
    local dir="$1"
    if sudo -u "$SERVICE_USER" test -x "$dir/bin/node"; then
      sudo -u "$SERVICE_USER" "$dir/bin/node" --version 2>/dev/null || true
    fi
  }

  if sudo -u "$SERVICE_USER" test -e "$runtime_dir"; then
    local existing_version
    existing_version="$(node_runtime_version "$runtime_dir")"
    if [ "$existing_version" != "$expected_node_version" ]; then
      echo "FALLA: $runtime_dir ya existe pero no contiene un Node $expected_node_version ejecutable y válido (versión detectada, como $SERVICE_USER: '${existing_version:-ninguna}'). Puede estar parcial, corrupto, o ser una versión distinta bajo el mismo nombre de directorio. No se sobrescribe ni se borra automáticamente: revisar a mano (como $SERVICE_USER) antes de reintentar." >&2
      exit 1
    fi
    echo "$runtime_dir ya existe y contiene un Node $expected_node_version ejecutable y válido (verificado como $SERVICE_USER); no se reinstala ni se sobrescribe."
  else
    sudo -u "$SERVICE_USER" mkdir -p "$APP_DIR/runtime"
    sudo -u "$SERVICE_USER" tar -xJf "$tarball" -C "$APP_DIR/runtime"
    local extracted_version
    extracted_version="$(node_runtime_version "$runtime_dir")"
    if [ "$extracted_version" != "$expected_node_version" ]; then
      echo "FALLA: tras extraer, $runtime_dir/bin/node no es un Node $expected_node_version ejecutable y válido (versión detectada, como $SERVICE_USER: '${extracted_version:-ninguna}'). Abortando sin activar." >&2
      exit 1
    fi
  fi

  # Idempotente: si "active" ya apunta exactamente a este runtime_dir, no hay nada que conmutar ni
  # que registrar de nuevo en INSTALLED.log.
  local current_active="" resolved_runtime_dir
  if sudo -u "$SERVICE_USER" test -L "$APP_DIR/runtime/active"; then
    current_active="$(sudo -u "$SERVICE_USER" readlink -f "$APP_DIR/runtime/active")" || true
  fi
  resolved_runtime_dir="$(sudo -u "$SERVICE_USER" readlink -f "$runtime_dir")" || true
  if [ -n "$resolved_runtime_dir" ] && [ "$current_active" = "$resolved_runtime_dir" ]; then
    echo "runtime/active ya apunta a $runtime_dir; operación idempotente, nada que cambiar."
    return 0
  fi

  sudo -u "$SERVICE_USER" ln -sfn "$runtime_dir" "$APP_DIR/runtime/active.tmp"
  sudo -u "$SERVICE_USER" mv -T "$APP_DIR/runtime/active.tmp" "$APP_DIR/runtime/active"
  sudo -u "$SERVICE_USER" sh -c "printf 'INSTALLED_AT=%s VERSION=%s SHA256=%s\n' \"\$(date -u +%Y-%m-%dT%H:%M:%SZ)\" '$version' '$actual_sha256' >> '$APP_DIR/runtime/INSTALLED.log'"
  echo "Runtime Node $version activo (runtime/active -> $runtime_dir). Checksum verificado: $actual_sha256."
}

# Valida el YAML de docker-compose.postgres.yml con el comando Compose realmente disponible en
# este host (lib_common.sh::detect_compose_cmd), SIN levantar ningún contenedor ni red
# persistente — "config" solo resuelve y muestra la configuración final.
# CLOUD-DEP-02B.1-C.3, DEP56-R2-01: la versión anterior pasaba la contraseña como ARGUMENTO de un
# proceso Python para redactarla de un log de error — un argumento de línea de comandos es visible
# en la lista de procesos del host mientras ese proceso corre (/proc/<pid>/cmdline, "ps aux"),
# exactamente el mismo problema que PG54-03 ya corrigió para las conexiones a PostgreSQL. La
# redacción, además, exigía CONSERVAR el detalle del error en algún sitio (aunque fuera
# temporalmente) para poder reescribirlo — un riesgo innecesario.
#
# Diseño nuevo, completamente silencioso y fail-closed: nunca se lee ni se pasa ningún secreto a
# esta función en absoluto (no hace falta conocer la contraseña para decidir si el YAML es
# válido). "config --quiet" ya no imprime nada en el camino exitoso; en el camino de error, el
# detalle de "${COMPOSE_CMD[@]} config" NUNCA se captura, nunca se imprime y nunca se escribe en
# ningún archivo — ni siquiera con permisos restrictivos (podría, en teoría, citar un valor
# interpolado) — solo se informa que la validación falló, un mensaje genérico, sin detalle.
phase_validate_compose() {
  detect_compose_cmd
  local compose_dir="$SCRIPT_DIR/../docker"
  # CLOUD-DEP-02B.2-D.1: contrato de seguridad completo (archivo regular, propietario, 600, nunca
  # legible por vinto-mvp) ANTES de pasárselo a Compose — ver lib_common.sh::docker_env_contract_check.
  assert_docker_env_contract "$compose_dir/.env"
  # "-q/--quiet" ("Only validate the configuration, don't print anything") es obligatorio: si el
  # comando disponible no la soporta, se rechaza validar en vez de caer a un modo que sí
  # imprimiría la configuración resuelta (y las contraseñas que contiene).
  if ! "${COMPOSE_CMD[@]}" config --help 2>&1 | grep -qE '(^|[^-])(-q|--quiet)([^a-zA-Z-]|$)'; then
    echo "FALLA: '${COMPOSE_CMD[*]} config' no ofrece una opción de validación silenciosa (-q/--quiet) en este host. No se valida, para no arriesgar imprimir secretos resueltos." >&2
    exit 1
  fi
  # Redirigido a /dev/null, nunca capturado: si la validación falla, no queda ningún detalle en
  # ningún sitio que pudiera citar un valor interpolado — ni stdout, ni stderr, ni un archivo.
  if "${COMPOSE_CMD[@]}" -f "$compose_dir/docker-compose.postgres.yml" --env-file "$compose_dir/.env" \
      config --quiet >/dev/null 2>/dev/null; then
    echo "Compose command detectado: ${COMPOSE_CMD[*]}"
    echo "YAML válido (validación silenciosa con --quiet: no se imprimió ninguna configuración ni contraseña)."
    return 0
  fi
  echo "FALLA: el YAML de PostgreSQL no es válido con ${COMPOSE_CMD[*]}. El detalle no se muestra aquí deliberadamente (podría citar un valor interpolado del .env); para depurar, ejecutar manualmente '${COMPOSE_CMD[*]} -f docker-compose.postgres.yml --env-file .env config --quiet' y revisar su salida usted mismo, sabiendo que puede contener datos sensibles." >&2
  exit 1
}

# Conmuta "current" al release ya compilado. Es la ÚNICA fase que mueve el symlink para una
# activación normal: hasta este punto, cualquier fallo en checkout/python-venv/frontend-build deja
# "current" intacto apuntando a la versión previa en servicio (DEP55-04: "preparar versiones
# separadas para permitir rollback").
#
# DEP55-R2-04 ("recuperación de la versión anterior cuando una activación falla", "health checks
# después de reiniciar"): si los servicios YA estaban instalados, esta fase reinicia ambos y
# comprueba el healthcheck; si falla, revierte "current" automáticamente a la versión anterior y
# reinicia de nuevo, dejando el sistema en el último estado conocido-bueno en vez de a medio
# camino. Esta fase NUNCA toca PostgreSQL (ni esquema ni datos): revertir código y revertir un
# esquema de base de datos son operaciones independientes — un rollback de código nunca implica,
# por sí solo, deshacer una migración (ver backend/migrations/README.md para el procedimiento,
# aparte, de revertir una migración si alguna vez hiciera falta).
phase_activate() {
  require_confirm
  assert_can_read_mvp_private_paths
  local commit="${1:?Uso: deploy.sh activate <commit-sha> [recovery-sha]}"
  local recovery_commit="${2:-}"
  require_full_sha "$commit"
  if [ -n "$recovery_commit" ]; then
    require_full_sha "$recovery_commit"
    if [ "$recovery_commit" = "$commit" ]; then
      echo "FALLA: recuperación debe ser un SHA distinto del candidato." >&2
      exit 1
    fi
  fi
  # CLOUD-DEP-02B.2-G.12-B4-P3-H2: candado exclusivo compartido con "rollback.sh version" lo más
  # cerca posible del principio de la fase, ANTES de cualquier lectura/escritura sobre 'current'
  # -- impide que una activación y una reversión concurrentes (o dos activaciones concurrentes)
  # se pisen la conmutación de 'current' entre sí. Ver lib_common.sh para el diseño completo.
  acquire_activate_lock
  local release_dir="$APP_DIR/releases/$commit"
  if ! mvp_test -x "$release_dir/backend/.venv/bin/uvicorn"; then
    echo "FALLA: $release_dir no tiene un venv con uvicorn instalado. Ejecutar 'python-venv $commit' primero." >&2
    exit 1
  fi
  if ! mvp_test -f "$release_dir/dist/standalone/server.js"; then
    echo "FALLA: $release_dir no tiene el build del frontend. Ejecutar 'frontend-build $commit' primero." >&2
    exit 1
  fi

  local units_installed=0
  if [ -f /etc/systemd/system/vinto-mvp-backend.service ] && [ -f /etc/systemd/system/vinto-mvp-frontend.service ]; then
    units_installed=1
  fi

  # CLOUD-DEP-02B.2-G.12-B4-P3-H1: TODAS las validaciones que todavía pueden abortar esta fase se
  # agrupan ANTES de tocar 'current' en absoluto (antes corrían DESPUÉS de conmutar el symlink).
  # El incidente real que motivó este cambio: un fallo aquí (assert_unit_is_ours por un falso
  # negativo de permisos) dejaba 'current' apuntando al release nuevo mientras los servicios
  # seguían ejecutando — sin reiniciar nunca — el release anterior, sin que nada hubiera pasado
  # por el healthcheck. Reordenado así, cualquier fallo de esta sección nunca llega a tocar
  # 'current': no hay nada que revertir porque nunca cambió.
  assert_service_user_is_ours "$SERVICE_USER"
  if [ "$units_installed" -eq 1 ]; then
    # CLOUD-DEP-02A.2-R2-2, punto 1: no reiniciar (ni arrancar por primera vez) sobre un esquema
    # incompleto. Solo verifica (--check); aplicar migraciones sigue exigiendo su propia fase y
    # confirmación explícita ("deploy.sh migrate").
    # MF-13-03B PR-C (OBS-2): se comprueba el release que se VA A ACTIVAR (antes: 'current', el anterior).
    assert_schema_migrated "$release_dir"
    for unit in vinto-mvp-backend.service vinto-mvp-frontend.service; do
      assert_unit_is_ours "$unit"
    done
  fi

  # E2-D2-B2-OPS: validate the exact live DB state before changing
  # current, even when the candidate is a rollback/older checkout.
  if ! d2_ops_gate activate "$release_dir"; then
    echo "FALLA D2: la activación queda bloqueada; current intacto." >&2
    exit 1
  fi

  # RPROD-T02: an installed prior release is not necessarily compatible
  # after an additive migration. Explicit recovery replaces the old path,
  # never inferred from a previously saved pointer. Validate BEFORE switching.
  local previous_target=""
  if mvp_test -e "$APP_DIR/current"; then
    previous_target="$(mvp_readlink_f "$APP_DIR/current")"
  fi
  if [ -n "$recovery_commit" ]; then
    previous_target="$APP_DIR/releases/$recovery_commit"
  fi
  if [ -n "$previous_target" ]; then
    local recovery_basename="${previous_target##*/}"
    if [[ ! "$recovery_basename" =~ ^[0-9a-f]{40}$ ]] ||
       [ "$previous_target" != "$APP_DIR/releases/$recovery_basename" ] ||
       ! mvp_test -x "$previous_target/backend/.venv/bin/uvicorn" ||
       ! mvp_test -f "$previous_target/dist/standalone/server.js"; then
      echo "FALLA: recuperación incompleta o fuera del árbol de releases. current intacto." >&2
      exit 1
    fi
    if [ "$units_installed" -eq 1 ]; then
      if ! (assert_schema_migrated "$previous_target"); then
        echo "FALLA: recuperación incompatible con el esquema vigente. Indicar un recovery-sha compatible; current intacto." >&2
        exit 1
      fi
      if ! d2_ops_gate rollback "$previous_target"; then
        echo "FALLA D2: recuperación no autorizada; current intacto." >&2
        exit 1
      fi
    fi
    printf '%s\n' "$previous_target" | sudo -u "$SERVICE_USER" tee "$APP_DIR/.previous-release-path" >/dev/null
  fi

  # CLOUD-DEP-02B.2-G.12-B4-P3-H1-R1: la ventana protegida por el trap se amplía a TODA la fase
  # posterior a la conmutación (reinicio, healthcheck, y el propio rollback automático con su
  # reinicio/healthcheck), no solo al primer reinicio — un fallo durante el rollback automático
  # mismo (p. ej. la reversión del symlink) quedaba antes sin ningún trato especial. El manejador
  # se autodesarma como PRIMERA acción ("trap '' INT TERM") para que una SEGUNDA señal mientras
  # corre no lo reentre ni lo interrumpa a mitad de camino.
  #
  # Límite real, confirmado empíricamente (no asumido): bash NUNCA entrega una señal con trap
  # mientras está bloqueado en un comando externo en primer plano (systemctl/sleep/curl) — el
  # trap solo se atiende al volver al bucle de comandos, es decir, en las PAUSAS entre comandos
  # (p. ej. justo después de "mv -T", antes de que empiece "systemctl restart"). Confirmado con
  # una prueba directa: una señal enviada 1s después de iniciar un "sleep 10" en primer plano NO
  # dispara el trap hasta el segundo 10 (cuando el "sleep" termina por su cuenta), nunca antes. Un
  # patrón de "comando en segundo plano + wait" SÍ permite que esa espera concreta se interrumpa
  # de inmediato (confirmado también), pero el propio CALLBACK del trap deja de ejecutarse de
  # forma fiable en cuanto ese patrón se envuelve en una función — por lo que una protección
  # realmente a prueba de señales DURANTE "systemctl restart"/"sleep"/el healthcheck exigiría
  # comprobar el código de salida (128+señal) en cada una de esas llamadas individualmente, en vez
  # de depender del callback del trap. Eso es un cambio más amplio, repartido en varios puntos de
  # esta función — se documenta aquí como limitación conocida y se propone para una ronda aparte
  # (CLOUD-DEP-02B.2-G.12-B4-P3-H1-R1, informe), en vez de implementarse sin una revisión previa.
  on_activate_interrupt() {
    trap '' INT TERM
    echo "" >&2
    echo "AVISO: señal de interrupción recibida durante la activación (tras conmutar 'current'). Intentando reiniciar los servicios contra el 'current' actual como medida de contención (mejor esfuerzo; esto NO protege contra pérdida de energía ni SIGKILL, ni contra una señal que llegue mientras este propio script está bloqueado dentro de 'systemctl restart'/'sleep'/el healthcheck — ver comentario de diseño arriba)." >&2
    run_with_lock_fd_closed sudo systemctl restart vinto-mvp-backend.service vinto-mvp-frontend.service 2>&1 || true
    echo "FALLA: activación interrumpida. Revisar manualmente el estado de 'current' y de los servicios antes de cualquier otra operación." >&2
    exit 130
  }
  trap on_activate_interrupt INT TERM

  # CLOUD-DEP-02B.2-G.12-B4-P3-H1-R1: "set -e" ya evitaba que un "mv -T" fallido hiciera continuar
  # el script como si hubiera tenido éxito, pero el mensaje habría sido el genérico de "set -e"
  # (sin explicar qué pasó ni que 'current' en sí no debería haber cambiado). Los "if ! cmd" de
  # abajo están exentos de "set -e" (están dentro de una condición) y dan un mensaje honesto.
  if ! run_with_lock_fd_closed sudo -u "$SERVICE_USER" ln -sfn "$release_dir" "$APP_DIR/current.tmp"; then
    trap - INT TERM
    echo "FALLA: no se pudo preparar la conmutación de 'current' (ln -sfn). 'current' NO se tocó." >&2
    exit 1
  fi
  if ! run_with_lock_fd_closed sudo -u "$SERVICE_USER" mv -T "$APP_DIR/current.tmp" "$APP_DIR/current"; then
    trap - INT TERM
    echo "FALLA: no se pudo completar la conmutación de 'current' (mv -T). Revisar manualmente: puede haber quedado 'current.tmp' sin aplicar; 'current' en sí no debería haber cambiado." >&2
    exit 1
  fi
  echo "'current' -> $release_dir."

  if [ "$units_installed" -ne 1 ]; then
    trap - INT TERM
    echo "Los units de systemd no están instalados todavía: nada que reiniciar. Continuar con 'systemd-install' para la primera activación."
    return 0
  fi

  # CLOUD-DEP-02B.2-G.12-B4-P3-H1, punto 9/15: antes, el código de salida de "systemctl restart"
  # se ignoraba por completo — un fallo aquí nunca se veía, quedaba oculto detrás del healthcheck
  # (que de todos modos lo detectaría, pero sin decir nunca POR QUÉ). Ahora se registra de forma
  # explícita, sin cambiar el camino de recuperación: el healthcheck de abajo sigue siendo quien
  # decide si hace falta revertir, tanto si el restart "tuvo éxito" como si no.
  local restart_rc=0
  run_with_lock_fd_closed sudo systemctl restart vinto-mvp-backend.service vinto-mvp-frontend.service || restart_rc=$?
  if [ "$restart_rc" -ne 0 ]; then
    echo "AVISO: 'systemctl restart' devolvió el código $restart_rc tras conmutar a $commit; continuando hacia el healthcheck, que decidirá si hace falta revertir." >&2
  fi
  echo "Servicios reiniciados con $commit. Verificando healthcheck..."
  sleep 2
  # Archivo único por ejecución (CLOUD-DEP-02A.2-R2-2, punto 3): nunca un nombre fijo compartido
  # entre invocaciones concurrentes o consecutivas; se borra en todos los caminos de salida.
  local hc_log
  hc_log="$(mktemp)"
  if run_with_lock_fd_closed mvp_healthcheck >"$hc_log" 2>&1; then
    cat "$hc_log"
    rm -f "$hc_log"
    echo "Healthcheck OK tras activar $commit."
    trap - INT TERM
    return 0
  fi
  echo "FALLA: el healthcheck no pasó tras activar $commit:" >&2
  cat "$hc_log" >&2
  rm -f "$hc_log"
  if [ -n "$previous_target" ] && mvp_test -d "$previous_target"; then
    # Repeat the schema check at the actual point of recovery. On failure
    # NEVER start a backend whose migration inventory differs from live DB.
    if ! (assert_schema_migrated "$previous_target"); then
      trap - INT TERM
      echo "FALLA: recuperación automática bloqueada por esquema incompatible; current queda en $commit. Intervención manual requerida." >&2
      exit 1
    fi
    echo "Revirtiendo 'current' automáticamente a la recuperación compatible ($previous_target)..." >&2
    # A new D2 handoff may have appeared during restart/healthcheck. Do NOT
    # auto-downgrade to an older backend unless the live DB is still clear.
    # On NO-GO leave the new current unchanged and fail for manual recovery.
    if ! d2_ops_gate rollback "$previous_target"; then
      trap - INT TERM
      echo "FALLA D2: rollback automático bloqueado. current queda en $commit; investigar el servicio y recuperar el relevo sin borrar datos." >&2
      exit 1
    fi
    # CLOUD-DEP-02B.2-G.12-B4-P3-H1-R1, puntos 4/6/9: si la PROPIA reversión no logra conmutar el
    # symlink, antes "set -e" terminaba el script en silencio, sin un mensaje que diga que ni
    # siquiera se puede garantizar un estado consistente. Ahora se detecta explícitamente y se
    # sale con un error claro, en vez de dejar que un fallo aquí quede oculto.
    if ! run_with_lock_fd_closed sudo -u "$SERVICE_USER" ln -sfn "$previous_target" "$APP_DIR/current.tmp" \
        || ! run_with_lock_fd_closed sudo -u "$SERVICE_USER" mv -T "$APP_DIR/current.tmp" "$APP_DIR/current"; then
      trap - INT TERM
      echo "FALLA: no se pudo revertir 'current' a $previous_target (la propia conmutación de la reversión falló). No se puede garantizar un estado consistente: intervención manual requerida de inmediato." >&2
      exit 1
    fi
    local revert_restart_rc=0
    run_with_lock_fd_closed sudo systemctl restart vinto-mvp-backend.service vinto-mvp-frontend.service || revert_restart_rc=$?
    if [ "$revert_restart_rc" -ne 0 ]; then
      echo "AVISO: 'systemctl restart' devolvió el código $revert_restart_rc al revertir a $previous_target; continuando hacia el healthcheck de la reversión." >&2
    fi
    # CLOUD-DEP-02A.2-R2-2, punto 2: no afirmar que la recuperación fue exitosa sin comprobarlo.
    sleep 2
    local revert_hc_log
    revert_hc_log="$(mktemp)"
    if run_with_lock_fd_closed mvp_healthcheck >"$revert_hc_log" 2>&1; then
      rm -f "$revert_hc_log"
      echo "'current' revertido a $previous_target; healthcheck de la versión anterior OK tras reiniciar. $commit queda sin activar; investigar antes de reintentar." >&2
    else
      echo "'current' revertido a $previous_target, pero el healthcheck SIGUE SIN pasar tras reiniciar con la versión anterior (no se confirma que la recuperación automática haya funcionado):" >&2
      cat "$revert_hc_log" >&2
      rm -f "$revert_hc_log"
      echo "Intervención manual requerida de inmediato: ni $commit ni $previous_target responden al healthcheck." >&2
    fi
  else
    echo "No había una versión anterior a la que revertir automáticamente (primera activación real). Los servicios siguen apuntando a $commit, que no pasó el healthcheck: intervención manual requerida." >&2
  fi
  trap - INT TERM
  exit 1
}

phase_postgres_up() {
  require_confirm
  if [ "${TVC_BACKUP_CONFIRMED:-}" != "yes" ]; then
    echo "FALLA: esta fase crea/arranca PostgreSQL del MVP en el mismo host que TVC. Requiere TVC_BACKUP_CONFIRMED=yes (atestación explícita de que el backup de postgres-vinto existe y está verificado) antes de continuar." >&2
    exit 1
  fi
  local compose_dir="$SCRIPT_DIR/../docker"
  # CLOUD-DEP-02B.2-D.1: mismo contrato de seguridad que validate-compose, ANTES de levantar nada.
  assert_docker_env_contract "$compose_dir/.env"
  assert_container_is_ours "$MVP_POSTGRES_CONTAINER"
  assert_network_is_ours "$MVP_NETWORK"
  local pgdata_dir
  pgdata_dir="$(env_value "$compose_dir/.env" VINTO_MVP_PGDATA_DIR)"
  assert_path_not_shared_with_other_containers "$pgdata_dir"
  sudo mkdir -p "$pgdata_dir"
  sudo chown 999:999 "$pgdata_dir"  # UID/GID del rol postgres dentro de la imagen oficial
  detect_compose_cmd
  "${COMPOSE_CMD[@]}" -f "$compose_dir/docker-compose.postgres.yml" --env-file "$compose_dir/.env" up -d
  "${COMPOSE_CMD[@]}" -f "$compose_dir/docker-compose.postgres.yml" --env-file "$compose_dir/.env" ps
}

# Crea la base de negocio "vinto_piloto" dentro del contenedor del MVP (el contenedor arranca
# solo con la base de arranque POSTGRES_BOOTSTRAP_DB; "vinto_piloto" es la que usan la app y las
# migraciones, y no existe hasta esta fase). Operación de administrador del clúster, separada de
# las identidades de aplicación (DEP55-02).
phase_postgres_bootstrap_db() {
  require_confirm
  local compose_dir="$SCRIPT_DIR/../docker"
  # CLOUD-DEP-02B.2-D.1: antes de leer ningún valor de docker/.env, exigir el mismo contrato de
  # seguridad que validate-compose/postgres-up (antes, esta fase no comprobaba nada en absoluto).
  assert_docker_env_contract "$compose_dir/.env"
  local bootstrap_db bootstrap_user bootstrap_password
  bootstrap_db="$(env_value "$compose_dir/.env" POSTGRES_BOOTSTRAP_DB)"
  bootstrap_user="$(env_value "$compose_dir/.env" POSTGRES_BOOTSTRAP_USER)"
  bootstrap_password="$(env_value "$compose_dir/.env" POSTGRES_BOOTSTRAP_PASSWORD)"
  local exists
  exists="$(pg_run_sql_inline "$bootstrap_user" "$bootstrap_password" "$bootstrap_db" \
    "SELECT 1 FROM pg_database WHERE datname = 'vinto_piloto';")"
  if [ "$exists" = "1" ]; then
    echo "La base vinto_piloto ya existe; no se recrea."
  else
    pg_run_sql_inline "$bootstrap_user" "$bootstrap_password" "$bootstrap_db" \
      "CREATE DATABASE vinto_piloto OWNER ${bootstrap_user};"
    echo "Base vinto_piloto creada (propietaria: $bootstrap_user, el administrador del clúster; los 6 esquemas de dentro serán de vinto_migrator tras 'migrate')."
  fi
}

# Ejecuta 00_create_roles.sql y 01_database_grants.sql contra vinto_piloto, EXACTAMENTE en el
# orden de backend/roles/README.md, usando el release activo como fuente de los .sql y las
# contraseñas ya puestas en shared/backend.env (nunca se piden ni se imprimen de nuevo).
# Deliberadamente NO ejecuta 00b_create_test_admin_role.sql: vinto_test_admin nunca se crea aquí.
phase_postgres_roles() {
  require_confirm
  assert_can_read_mvp_private_paths
  local compose_dir="$SCRIPT_DIR/../docker"
  # CLOUD-DEP-02B.2-D.1: mismo contrato antes de leer docker/.env (antes, esta fase tampoco
  # comprobaba nada).
  assert_docker_env_contract "$compose_dir/.env"
  local roles_dir="$APP_DIR/current/backend/roles"
  local backend_env="$APP_DIR/current/backend/.env"
  if ! mvp_test -d "$roles_dir"; then
    echo "FALLA: $roles_dir no existe. Ejecutar 'activate <sha>' primero." >&2
    exit 1
  fi
  local bootstrap_db bootstrap_user bootstrap_password
  bootstrap_db="$(env_value "$compose_dir/.env" POSTGRES_BOOTSTRAP_DB)"
  bootstrap_user="$(env_value "$compose_dir/.env" POSTGRES_BOOTSTRAP_USER)"
  bootstrap_password="$(env_value "$compose_dir/.env" POSTGRES_BOOTSTRAP_PASSWORD)"
  local app_url migrator_url reference_url app_pw migrator_pw reference_pw
  app_url="$(mvp_env_value "$backend_env" DATABASE_URL)"
  migrator_url="$(mvp_env_value "$backend_env" MIGRATOR_DATABASE_URL)"
  reference_url="$(mvp_env_value "$backend_env" REFERENCE_DATABASE_URL)"
  app_pw="$(password_from_pg_url "$app_url")"
  migrator_pw="$(password_from_pg_url "$migrator_url")"
  reference_pw="$(password_from_pg_url "$reference_url")"
  echo "Ejecutando 00_create_roles.sql (idempotente) contra vinto_piloto, como $bootstrap_user..."
  pg_run_sql_file "$bootstrap_user" "$bootstrap_password" vinto_piloto "$roles_dir/00_create_roles.sql" \
    "APP_PASSWORD=$app_pw" "MIGRATOR_PASSWORD=$migrator_pw" "REFERENCE_PASSWORD=$reference_pw"
  echo "Ejecutando 01_database_grants.sql contra vinto_piloto, como $bootstrap_user..."
  pg_run_sql_file "$bootstrap_user" "$bootstrap_password" vinto_piloto "$roles_dir/01_database_grants.sql" \
    "DBNAME=vinto_piloto"
  echo "Roles y privilegios de base creados. Deliberadamente NO se ejecutó 00b_create_test_admin_role.sql."
  echo "Siguiente paso: 'migrate' (crea los esquemas como vinto_migrator), luego 'postgres-grants' (02-06)."
}

phase_migrate() {
  require_confirm
  assert_can_read_mvp_private_paths
  local release_dir="$APP_DIR/current"
  if ! mvp_test -d "$release_dir/backend"; then
    echo "FALLA: $release_dir/backend no existe. Ejecutar 'activate <sha>' primero." >&2
    exit 1
  fi
  # "cd" al propio invocador (ubuntu) fallaría aquí: $release_dir/backend está dentro de
  # $APP_DIR (750, exclusivo de $SERVICE_USER). "cd" y la invocación de Python deben ocurrir en
  # el MISMO proceso con sudo -u, nunca "cd" suelto seguido de un "sudo -u" aparte — el "cd" por
  # sí solo ya requeriría el permiso que no se tiene.
  # migrate.py lee backend/.env directamente (pydantic-settings, env_file=BACKEND_DIR/".env") y,
  # en PG_PRIVILEGE_MODE=hardened, usa MIGRATOR_DATABASE_URL (nunca la cuenta de la API): ver
  # resolve_role_url en backend/app/db_guard.py.
  sudo -u "$SERVICE_USER" bash -c 'cd "$1" && exec "$1/.venv/bin/python" migrate.py --target dev --check' -- "$release_dir/backend"
  echo "Si el --check anterior muestra pendientes, ejecutar 'migrate.py --target dev' (sin --check) solo tras revisar la salida."
  echo "Para actualizar un release NUEVO usar 'check-release <sha>' y 'migrate-release <sha>' ANTES de 'activate': esta fase comprueba el release que YA está en 'current'."
}

# MF-13-01D.3B.1 / D.3B.4: 03_table_grants.sql concede a vinto_app SELECT, INSERT, UPDATE sobre profile, machine y sector (D.3B.1 se los estrecha después con 03b) y el DML de
# identidad sobre user, user_profile, user_sector, credential, session y auth_event (D.3B.4 se lo retira con 03d). Si cualquiera de las dos fases ya está aplicada, ejecutar 03 sola
# restauraría en silencio los privilegios retirados. Este guardián, de SOLO LECTURA, se ejecuta ANTES de cualquier GRANT y cuenta, con una sola consulta:
#   d3b1 = tablas de D.3B.1 donde vinto_app TIENE SELECT pero ya no tiene INSERT o UPDATE de tabla
#   d3b4 = tablas de D.3B.4 donde vinto_app ya no tiene INSERT de tabla, SIEMPRE que conserve SELECT sobre vinto_auth.session (prueba de que 03 se ejecutó alguna vez)
# La condición «tiene SELECT» es imprescindible: en el PRIMER aprovisionamiento vinto_app aún no tiene NINGÚN privilegio y eso NO es «endurecido». Un rol inexistente da 0 0.
#   0 0      -> ninguna fase aplicada: el despliegue sigue EXACTAMENTE igual que antes de MF-13-01D.3B.
#   otro     -> alguna fase aplicada (total o parcialmente): FALLA CERRADO sin ejecutar nada, indicando el procedimiento.
#   ilegible -> no se pudo determinar: también falla cerrado (nunca se asume «no aplicado»).
# NUNCA aplica 03b, 03d ni sus reversiones: aplicar esas fases en un entorno es una decisión manual y separada.
assert_identity_hardening_not_reverted_by_03() {
  local migrator_pw="$1" state d3b1 d3b4
  if ! state="$(pg_run_sql_inline vinto_migrator "$migrator_pw" vinto_piloto \
    "SELECT (SELECT count(*) FROM unnest(ARRAY['vinto_master.profile', 'vinto_master.machine', 'vinto_master.sector']) AS t(tbl) WHERE has_table_privilege(to_regrole('vinto_app'), t.tbl, 'SELECT') AND (NOT has_table_privilege(to_regrole('vinto_app'), t.tbl, 'INSERT') OR NOT has_table_privilege(to_regrole('vinto_app'), t.tbl, 'UPDATE'))) || ' ' || (SELECT count(*) FROM unnest(ARRAY['vinto_master.user', 'vinto_master.user_profile', 'vinto_master.user_sector', 'vinto_auth.credential', 'vinto_auth.session', 'vinto_auth.auth_event']) AS t(tbl) WHERE has_table_privilege(to_regrole('vinto_app'), 'vinto_auth.session', 'SELECT') AND NOT has_table_privilege(to_regrole('vinto_app'), t.tbl, 'INSERT'));")"; then
    echo "FALLA CERRADA: no se pudo determinar si MF-13-01D.3B.1 / D.3B.4 están aplicados en vinto_piloto (la consulta de solo lectura falló). No se ejecutó ningún GRANT." >&2
    exit 1
  fi
  state="$(printf '%s' "$state" | tr -s '[:space:]' ' ' | sed -e 's/^ //' -e 's/ $//')"
  if ! printf '%s' "$state" | grep -qE '^[0-9]+ [0-9]+$'; then
    echo "FALLA CERRADA: respuesta inesperada al comprobar MF-13-01D.3B.1 / D.3B.4 en vinto_piloto. No se ejecutó ningún GRANT." >&2
    exit 1
  fi
  d3b1="${state%% *}"
  d3b4="${state##* }"
  if [ "$d3b1" = "0" ] && [ "$d3b4" = "0" ]; then
    return 0
  fi
  echo "FALLA CERRADA: hay endurecimiento de privilegios aplicado en vinto_piloto (D.3B.1: $d3b1 de 3 tablas; D.3B.4: $d3b4 de 6 tablas)." >&2
  echo "03_table_grants.sql restauraría esos privilegios. No se ejecutó ningún GRANT y esta fase NO aplica ni revierte ninguna fase por su cuenta." >&2
  cat >&2 <<EOF
Procedimiento correcto (backend/roles/README.md, secciones 'D.3B.1' y 'D.3B.4'):
  - Reaprovisionar un entorno endurecido: NO ejecutar 03 sola. Si solo hace falta 02 o 04..06, ejecutarlos a mano sin 03.
    Si hace falta 03, ejecutar a mano, como vinto_migrator y en este orden: 03_table_grants.sql, 03b_d3b1_restrict_catalog_writes.sql
    y, si D.3B.4 estaba aplicado, 03d_d3b4_cut_identity_dml.sql (con su aprobación independiente), y comprobar 07_verification_queries.sql
    (d3b1_compliant y d3b4_compliant = true).
  - Revertir D.3B.4: ejecutar a mano backend/roles/rollback/ROLLBACK_D3B4.sql ANTES de quitar IDENTITY_DATABASE_URL.
  - Revertir D.3B.1: ejecutar a mano backend/roles/rollback/ROLLBACK_D3B1.sql. Después esta fase vuelve a funcionar sin cambios.
EOF
  exit 1
}

# Ejecuta 02_schema_grants.sql .. 06_public_and_meta_protection.sql contra vinto_piloto, como
# vinto_migrator (ya es propietario de los 6 esquemas tras 'migrate'), exactamente en el orden de
# backend/roles/README.md.
phase_postgres_grants() {
  require_confirm
  assert_can_read_mvp_private_paths
  local roles_dir="$APP_DIR/current/backend/roles"
  local backend_env="$APP_DIR/current/backend/.env"
  if ! mvp_test -d "$roles_dir"; then
    echo "FALLA: $roles_dir no existe. Ejecutar 'activate <sha>' primero." >&2
    exit 1
  fi
  # CLOUD-DEP-02A.2-R2-2, punto 1: 02..06 otorgan privilegios SOBRE objetos que "migrate" crea;
  # sin el esquema migrado, estos GRANT fallarían contra objetos inexistentes o (peor) quedarían
  # aplicados de forma incompleta. Nunca continuar sin confirmar primero que el esquema está.
  assert_schema_migrated
  local migrator_url migrator_pw
  migrator_url="$(mvp_env_value "$backend_env" MIGRATOR_DATABASE_URL)"
  migrator_pw="$(password_from_pg_url "$migrator_url")"
  assert_identity_hardening_not_reverted_by_03 "$migrator_pw"
  for step in 02_schema_grants 03_table_grants 04_function_grants 05_no_default_privileges 06_public_and_meta_protection; do
    echo "Ejecutando $step.sql contra vinto_piloto, como vinto_migrator..."
    pg_run_sql_file vinto_migrator "$migrator_pw" vinto_piloto "$roles_dir/$step.sql"
  done
  echo "02..06 aplicados. Ejecutar 07_verification_queries.sql a mano (solo lectura) para confirmar el modelo."
}

# Importa el catálogo OFICIAL (backend/seed_data) en vinto_piloto, como vinto_reference. Nunca un
# bundle candidato: import_reference.py ya rechaza --target dev --apply con un bundle distinto del
# oficial o marcado scope.candidate (ver backend/import_reference.py), coherente con un piloto
# cerrado que no ensaya catálogos no aprobados.
phase_import_reference() {
  require_confirm
  assert_can_read_mvp_private_paths
  local release_dir="$APP_DIR/current"
  if ! mvp_test -d "$release_dir/backend"; then
    echo "FALLA: $release_dir/backend no existe. Ejecutar 'activate <sha>' primero." >&2
    exit 1
  fi
  # Ver nota de phase_migrate: "cd" y la invocación de Python deben ocurrir en el MISMO proceso
  # con sudo -u, nunca un "cd" suelto como el invocador seguido de un "sudo -u" aparte.
  sudo -u "$SERVICE_USER" bash -c 'cd "$1" && exec "$1/.venv/bin/python" import_reference.py --target dev' -- "$release_dir/backend"
  echo "Dry-run anterior sin --apply: revisar la salida (crear=.../ya_presentes=...) antes de aplicar."
  echo "Para aplicar de verdad: CONFIRM=yes bash deploy.sh import-reference-apply"
}

phase_import_reference_apply() {
  require_confirm
  local release_dir="$APP_DIR/current"
  # Sin comprobación de existencia aquí, igual que la versión original: esta fase asume que el
  # dry-run de "import-reference" ya se ejecutó con éxito justo antes. Ver nota de phase_migrate:
  # "cd" y la invocación de Python deben ocurrir en el MISMO proceso con sudo -u.
  sudo -u "$SERVICE_USER" bash -c 'cd "$1" && exec "$1/.venv/bin/python" import_reference.py --target dev --apply' -- "$release_dir/backend"
}

phase_systemd_install() {
  require_confirm
  # CLOUD-DEP-02A.2-R2-2, punto 1: "impedir que ... el arranque continúen si el esquema requerido
  # no está migrado". El primer arranque del backend contra un esquema incompleto fallaría en
  # tiempo de ejecución; verificarlo aquí, antes de instalar/arrancar, evita ese fallo tardío.
  assert_schema_migrated
  for unit in vinto-mvp-backend.service vinto-mvp-frontend.service; do
    assert_unit_is_ours "$unit"
  done
  sudo cp "$SCRIPT_DIR/../systemd/vinto-mvp-backend.service" /etc/systemd/system/vinto-mvp-backend.service
  sudo cp "$SCRIPT_DIR/../systemd/vinto-mvp-frontend.service" /etc/systemd/system/vinto-mvp-frontend.service
  sudo systemctl daemon-reload
  sudo systemctl enable --now vinto-mvp-backend.service vinto-mvp-frontend.service
  sudo systemctl status --no-pager vinto-mvp-backend.service vinto-mvp-frontend.service
}

# ---------------------------------------------------------------------------------------------------
# MF-13-03B PR-C (OBS-2): migraciones de un release NUEVO ANTES de activarlo.
#
# Hallazgo: 'migrate' corre desde 'current' (el release que YA está activo) y solo hace --check; y la
# guarda de 'activate' (assert_schema_migrated) comprobaba también 'current', es decir, el release
# ANTERIOR. Resultado: un release nuevo con migraciones sin aplicar pasaba la guarda y se activaba
# sobre un esquema insuficiente. Estas dos fases usan el código y los archivos de migración del PROPIO
# release (releases/<sha>/backend), con el venv de ese release, como el usuario de servicio, y NUNCA
# tocan 'current', systemd, el frontend ni el backend en ejecución.
#   check-release <sha>    SOLO LECTURA (sin CONFIRM): ¿el esquema de vinto_piloto basta para ese release?
#                          exit 0 = suficiente; 2 = faltan migraciones (se listan); 1 = error o historial divergente
#   migrate-release <sha>  APLICA lo que falte (CONFIRM=yes y AUTHORIZED_COMMIT=<sha>), con candado compartido
#                          con activate/rollback, y vuelve a verificar al terminar.
# Mecanismo de privilegios: el mismo que 'migrate' (sudo -u $SERVICE_USER + backend/.env; en
# PG_PRIVILEGE_MODE=hardened migrate.py usa MIGRATOR_DATABASE_URL, nunca la cuenta de la API).
# ---------------------------------------------------------------------------------------------------

# Valida que el release esté PREPARADO como para activarse (mismas condiciones que 'activate'), ANTES
# de tocar la base: nunca se migra para un release que no podría activarse de todos modos.
# Deja la ruta en RELEASE_DIR.
require_prepared_release() {
  local commit="$1"
  RELEASE_DIR="$APP_DIR/releases/$commit"
  if ! mvp_test -d "$RELEASE_DIR/backend/migrations"; then
    echo "FALLA: $RELEASE_DIR no es un release preparado (falta backend/migrations). Ejecutar 'checkout $commit' primero. No se tocó la base." >&2
    exit 1
  fi
  if ! mvp_test -f "$RELEASE_DIR/backend/migrate.py"; then
    echo "FALLA: $RELEASE_DIR/backend/migrate.py no existe. No se tocó la base." >&2
    exit 1
  fi
  if ! mvp_test -x "$RELEASE_DIR/backend/.venv/bin/python" || ! mvp_test -x "$RELEASE_DIR/backend/.venv/bin/uvicorn"; then
    echo "FALLA: $RELEASE_DIR no tiene su venv instalado. Ejecutar 'python-venv $commit' primero. No se tocó la base." >&2
    exit 1
  fi
  if ! mvp_test -f "$RELEASE_DIR/dist/standalone/server.js"; then
    echo "FALLA: $RELEASE_DIR no tiene el build del frontend. Ejecutar 'install-frontend-artifact $commit ...' primero. No se tocó la base." >&2
    exit 1
  fi
  if ! mvp_test -e "$RELEASE_DIR/backend/.env"; then
    echo "FALLA: $RELEASE_DIR/backend/.env no existe (enlace a shared/backend.env). Ejecutar 'link-backend-env $commit'. No se tocó la base." >&2
    exit 1
  fi
}

# release_migrate_py <log> <argumentos de migrate.py...>: corre migrate.py DEL RELEASE, con su propio
# venv, desde su propio directorio y como el usuario de servicio. Devuelve su código de salida.
release_migrate_py() {
  local log="$1"; shift
  run_with_lock_fd_closed sudo -u "$SERVICE_USER" bash -c 'cd "$1" && exec "$1/.venv/bin/python" migrate.py --target dev "${@:2}"' -- "$RELEASE_DIR/backend" "$@" >"$log" 2>&1
}

# Diagnóstico de SOLO LECTURA (migrate.py --status): imprime el estado. Devuelve 0 si el esquema basta
# (nada pendiente), 2 si hay pendientes, 1 si hubo un error o el historial diverge (modificadas,
# huecos, o más migraciones aplicadas que las del release). Nunca escribe en la base.
release_schema_report() {
  local log pending
  log="$(mktemp)"
  if ! release_migrate_py "$log" --status; then
    echo "FALLA: no se pudo verificar el historial de migraciones con el código de $RELEASE_DIR (migrate.py --status):" >&2
    cat "$log" >&2
    rm -f "$log"
    echo "Causas posibles: migración aplicada con checksum distinto o ausente de este release (¿es un release MÁS VIEJO que la base? para volver atrás usar 'rollback.sh version <sha>'), base inaccesible o rol sin permiso. No se modificó nada." >&2
    return 1
  fi
  cat "$log"
  pending="$(grep -c ': pendiente$' "$log" || true)"
  rm -f "$log"
  if [ "$pending" -gt 0 ]; then
    echo "Migraciones pendientes para este release: $pending."
    return 2
  fi
  echo "El esquema ya incluye todas las migraciones de este release."
  return 0
}

phase_check_release() {
  assert_can_read_mvp_private_paths
  local commit="${1:?Uso: deploy.sh check-release <commit-sha>}"
  require_full_sha "$commit"
  require_prepared_release "$commit"
  local rc=0
  release_schema_report || rc=$?
  if [ "$rc" -eq 2 ]; then
    echo "Siguiente paso (con autorización): CONFIRM=yes AUTHORIZED_COMMIT=$commit bash deploy.sh migrate-release $commit"
  fi
  exit "$rc"
}

phase_migrate_release() {
  require_confirm
  local commit="${1:?Uso: deploy.sh migrate-release <commit-sha>}"
  require_full_sha "$commit"
  if [ "${AUTHORIZED_COMMIT:-}" != "$commit" ]; then
    echo "FALLA: definir AUTHORIZED_COMMIT=$commit (exactamente igual al commit pedido) para confirmar de forma deliberada que las migraciones de ESTE release concreto están autorizadas. No se tocó la base." >&2
    exit 1
  fi
  assert_service_user_is_ours "$SERVICE_USER"
  assert_can_read_mvp_private_paths
  # Mismo candado que activate/rollback: ninguna migración mientras otra activación o reversión conmuta 'current'.
  acquire_activate_lock
  require_prepared_release "$commit"
  local rc=0
  release_schema_report || rc=$?
  if [ "$rc" -eq 1 ]; then
    echo "Detenido: no se aplicó nada." >&2
    exit 1
  fi
  local log
  if [ "$rc" -eq 0 ]; then
    echo "Nada que aplicar (ejecución idempotente). Verificando de nuevo con --check..."
  else
    echo "Aplicando las migraciones pendientes de $commit (cada una en su propia transacción; migrate.py usa un candado advisory contra ejecuciones concurrentes)..."
    log="$(mktemp)"
    if ! release_migrate_py "$log"; then
      echo "FALLA: la migración se detuvo (la migración en curso se revirtió entera; las anteriores YA aplicadas permanecen):" >&2
      cat "$log" >&2
      rm -f "$log"
      echo "No se activó nada y 'current' NO cambió. Estado actual: 'bash deploy.sh check-release $commit'. Tras corregir la causa, repetir este mismo comando: solo aplica lo que falte." >&2
      exit 1
    fi
    cat "$log"
    rm -f "$log"
  fi
  log="$(mktemp)"
  if ! release_migrate_py "$log" --check; then
    echo "FALLA: la verificación posterior (migrate.py --check) no pasó:" >&2
    cat "$log" >&2
    rm -f "$log"
    echo "No activar $commit. 'current' NO cambió." >&2
    exit 1
  fi
  rm -f "$log"
  local current_target="(sin 'current')"
  if mvp_test -e "$APP_DIR/current"; then
    current_target="$(mvp_readlink_f "$APP_DIR/current")"
  fi
  echo "OK: el esquema es suficiente para $commit. 'current' sigue en $current_target; no se reinició ningún servicio ni se activó nada."
  echo "Siguiente paso: bash deploy.sh preflight-startup && CONFIRM=yes bash deploy.sh activate $commit"
}

phase_d2_gate() {
  # Read-only mandatory preflight before an operator-approved flag change.
  # This command intentionally NEVER edits backend.env or restarts services.
  # There must be no flag-off "escape hatch" around persisted handoffs.
  local action="${1:?Uso: deploy.sh d2-gate <enable|disable|rollback>}"
  case "$action" in enable|disable|rollback) ;; *)
    echo "D2_OPS_GATE_INVALID_OPERATION" >&2; exit 2 ;;
  esac
  acquire_activate_lock
  d2_ops_gate "$action" "$APP_DIR/current"
}

phase_healthcheck() {
  # Un solo criterio para operador, activate y rollback: no permitir que el
  # frontend sano oculte fallas del backend o de PostgreSQL. mvp_healthcheck
  # valida los tres endpoints con una cadena && y devuelve falla si falta uno.
  # Reintentos acotados cubren el arranque asincrono tras reiniciar systemd.
  local attempt
  for attempt in 1 2 3 4 5 6; do
    if mvp_healthcheck; then
      echo "backend /health: OK"
      echo "backend /api/health (database): OK"
      echo "frontend OK (127.0.0.1:3100)"
      return 0
    fi
    if [ "$attempt" -lt 6 ]; then
      sleep 2
    fi
  done
  echo "FALLA: healthcheck MVP incompleto tras 6 intentos (backend, base de datos o frontend)." >&2
  return 1
}

case "${1:-}" in
  preflight) phase_preflight ;;
  preflight-build-deps) phase_preflight_build_deps ;;
  preflight-startup) phase_preflight_startup ;;
  user-and-dirs) phase_user_and_dirs ;;
  checkout) phase_checkout "${2:-}" ;;
  link-backend-env) phase_link_backend_env "${2:-}" ;;
  python-venv) phase_python_venv "${2:-}" ;;
  install-frontend-artifact) phase_install_frontend_artifact "${2:-}" "${3:-}" "${4:-}" ;;
  install-node-runtime) phase_install_node_runtime "${2:-}" "${3:-}" ;;
  validate-compose) phase_validate_compose ;;
  activate) phase_activate "${2:-}" "${3:-}" ;;
  postgres-up) phase_postgres_up ;;
  postgres-bootstrap-db) phase_postgres_bootstrap_db ;;
  postgres-roles) phase_postgres_roles ;;
  migrate) phase_migrate ;;
  check-release) phase_check_release "${2:-}" ;;
  migrate-release) phase_migrate_release "${2:-}" ;;
  postgres-grants) phase_postgres_grants ;;
  import-reference) phase_import_reference ;;
  import-reference-apply) phase_import_reference_apply ;;
  systemd-install) phase_systemd_install ;;
  d2-gate) phase_d2_gate "${2:-}" ;;
  healthcheck) phase_healthcheck ;;
  *)
    echo "Uso: deploy.sh {preflight|preflight-build-deps|preflight-startup|user-and-dirs|checkout <sha>|link-backend-env <sha>|python-venv <sha>|install-frontend-artifact <sha> <tar.gz> <manifiesto>|install-node-runtime <version> <tarball>|validate-compose|activate <sha> [recovery-sha]|postgres-up|postgres-bootstrap-db|postgres-roles|migrate|check-release <sha>|migrate-release <sha>|postgres-grants|import-reference|import-reference-apply|systemd-install|d2-gate <enable|disable|rollback>|healthcheck}" >&2
    exit 1
    ;;
esac
