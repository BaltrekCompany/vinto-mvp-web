#!/usr/bin/env bash
# Disposable synthetic tests; never run on a host. Real sudo, flock and symlinks;
# simulated service, HTTP and database probes. See README for the CI command.

set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export SCRIPT_DIR

LOCK_FILE="$SCRIPT_DIR/.activate.lock"

PASS=0
FAILED=0
report() {
  if [ "$2" -eq 0 ]; then
    printf 'PASS  %s\n' "$1"; PASS=$((PASS + 1))
  else
    printf 'FAIL  %s\n' "$1"; FAILED=$((FAILED + 1))
  fi
}

if [ "$(id -u)" -ne 0 ] || { [ ! -f /.dockerenv ] && [ ! -f /run/.containerenv ]; } || [ "${VINTO_ACTIVATE_TEST_CONTAINER:-}" != "1" ]; then
  echo "Esta suite necesita ejecutarse como root DENTRO de un contenedor descartable (crea usuarios y escribe en /etc/systemd/system de ESE contenedor, nunca de la VPS real ni del host)." >&2
  exit 2
fi

OP_USER="testop"      # equivalente a "ubuntu": invocador, con sudo sin contraseña.
SVC_USER="testsvc"    # equivalente a "vinto-mvp": propietario exclusivo del sandbox, sin login.
NEW_SHA="000000000000000000000000000000000000001a"
OLD_SHA="000000000000000000000000000000000000002b"
REC_SHA="000000000000000000000000000000000000003c"

MOCK_SYSTEMCTL_LOG=/tmp/.mock-systemctl-calls.log
MOCK_SYSTEMCTL_EXIT_FILE=/tmp/.mock-systemctl-exit

setup_users_once() {
  getent passwd "$SVC_USER" >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin "$SVC_USER"
  getent passwd "$OP_USER" >/dev/null 2>&1 || useradd --create-home --shell /bin/bash "$OP_USER"
  echo "$OP_USER ALL=(ALL) NOPASSWD:ALL" > "/etc/sudoers.d/90-$OP_USER-test"
  chmod 440 "/etc/sudoers.d/90-$OP_USER-test"
  case "$SCRIPT_DIR" in
    /*/scripts) chown -R "$OP_USER:$OP_USER" "$SCRIPT_DIR" 2>/dev/null || true ;;
    *) echo "setup_users_once: SCRIPT_DIR ('$SCRIPT_DIR') no tiene la forma esperada ('/.../scripts'); no se recursa chown sobre él. Abortando la suite." >&2; exit 2 ;;
  esac
  sudo -u "$OP_USER" bash -c "exec 9>'$LOCK_FILE'; chmod 600 '$LOCK_FILE'" 2>/dev/null || true
  cat > /usr/local/bin/systemctl <<'SYSTEMCTL_MOCK'
#!/bin/sh
echo "$@" >> /tmp/.mock-systemctl-calls.log
if [ "$1" = "restart" ]; then
  sleep 30 &
  child=$!
  sleep 0.2
  if ls -la "/proc/$child/fd/" 2>/dev/null | grep -qi 'activate\.lock'; then
    echo "INHERITED" >> /tmp/.mock-systemctl-fdcheck.log
  else
    echo "NOT-INHERITED" >> /tmp/.mock-systemctl-fdcheck.log
  fi
  kill "$child" 2>/dev/null
  wait "$child" 2>/dev/null
  exit "$(cat /tmp/.mock-systemctl-exit 2>/dev/null || echo 0)"
fi
exit 0
SYSTEMCTL_MOCK
  chmod 755 /usr/local/bin/systemctl
}
setup_users_once

reset_systemctl_mock() {
  rm -f "$MOCK_SYSTEMCTL_LOG" "$MOCK_SYSTEMCTL_EXIT_FILE"
  printf '%s' "${1:-0}" > "$MOCK_SYSTEMCTL_EXIT_FILE"
}

make_sandbox() {
  local schema_exit="${1:-0}"
  local schema_sleep="${2:-0}"
  local dir
  dir="$(mktemp -d /tmp/sandbox-XXXXXX)"
  for sha in "$OLD_SHA" "$NEW_SHA" "$REC_SHA"; do
    mkdir -p "$dir/releases/$sha/backend/.venv/bin" "$dir/releases/$sha/dist/standalone" \
      "$dir/releases/$sha/backend/app/work_orders"
    : > "$dir/releases/$sha/backend/app/work_orders/handoff_rollout_cli.py"
    printf '#!/bin/sh\nexit 0\n' > "$dir/releases/$sha/backend/.venv/bin/uvicorn"
    chmod +x "$dir/releases/$sha/backend/.venv/bin/uvicorn"
    : > "$dir/releases/$sha/dist/standalone/server.js"
    mkdir -p "$dir/releases/$sha/backend"
    : > "$dir/releases/$sha/backend/migrate.py"
    local this_exit=0 this_sleep=0
    if [ "$sha" = "$NEW_SHA" ]; then
      this_exit="$schema_exit"
      this_sleep="$schema_sleep"
    fi
    cat > "$dir/releases/$sha/backend/.venv/bin/python" <<EOF
#!/bin/sh
if [ "\$1" = "-m" ]; then
  [ "\$2" = "app.work_orders.handoff_rollout_cli" ] && [ "\$3" = "rollback" ] || exit 3
  [ ! -e "\$(dirname "\$0")/d2-blocked" ] || exit 2
  exit 0
fi
[ "\$#" -eq 4 ] && [ "\$2" = "--target" ] && [ "\$3" = "dev" ] && [ "\$4" = "--check" ] || exit 3
[ ! -e "\$(dirname "\$0")/schema-invalid" ] || exit 1
sleep $this_sleep
exit $this_exit
EOF
    chmod +x "$dir/releases/$sha/backend/.venv/bin/python"
  done
  ln -sfn "$dir/releases/$OLD_SHA" "$dir/current"
  chown -R "$SVC_USER:$SVC_USER" "$dir"
  chmod 750 "$dir"
  printf '%s' "$dir"
}

wait_for_lock_held() {
  local max_wait="${1:-50}" waited=0
  while [ "$waited" -lt "$max_wait" ]; do
    if ! ( exec 9>"$LOCK_FILE"; flock -n 9 ) 2>/dev/null; then
      return 0
    fi
    sleep 0.1; waited=$((waited + 1))
  done
  return 1
}
wait_for_lock_released() {
  local max_wait="${1:-50}" waited=0
  while [ "$waited" -lt "$max_wait" ]; do
    if ( exec 9>"$LOCK_FILE"; flock -n 9 ) 2>/dev/null; then
      return 0
    fi
    sleep 0.1; waited=$((waited + 1))
  done
  return 1
}

UNIT_B=/etc/systemd/system/vinto-mvp-backend.service
UNIT_F=/etc/systemd/system/vinto-mvp-frontend.service

write_legit_units() {
  local app_dir="$1"
  for u in "$UNIT_B" "$UNIT_F"; do
    cat > "$u" <<EOF
[Service]
WorkingDirectory=$app_dir/current/backend
ExecStart=$app_dir/current/backend/.venv/bin/uvicorn
EOF
    chown root:root "$u"
    chmod 600 "$u"
  done
}

write_foreign_units() {
  for u in "$UNIT_B" "$UNIT_F"; do
    cat > "$u" <<'EOF'
[Service]
WorkingDirectory=/opt/otro-proyecto/current/backend
ExecStart=/opt/otro-proyecto/current/backend/.venv/bin/uvicorn
EOF
    chown root:root "$u"
    chmod 600 "$u"
  done
}

remove_units() { rm -f "$UNIT_B" "$UNIT_F"; }

run_as_op() {
  local app_dir="$1"; shift
  sudo -u "$OP_USER" --preserve-env=SCRIPT_DIR,MVP_APP_DIR,MVP_SERVICE_USER,MOCK_SCHEMA_EXIT,MOCK_SYSTEMCTL_EXIT,MOCK_HEALTHCHECK_OK,MOCK_SEND_SIGNAL \
    env MVP_APP_DIR="$app_dir" MVP_SERVICE_USER="$SVC_USER" CONFIRM=yes \
    bash -c "$1" bash "${@:2}"
}

ASSERT_UNIT_SNIPPET='
  set -uo pipefail
  source "$SCRIPT_DIR/lib_common.sh"
  assert_unit_is_ours "$1"
'

test_unidad_legitima_600_root() {
  local app_dir; app_dir="$(make_sandbox)"
  write_legit_units "$app_dir"
  local rc=0
  run_as_op "$app_dir" "$ASSERT_UNIT_SNIPPET" "vinto-mvp-backend.service" >/tmp/tah1.out 2>&1 || rc=$?
  remove_units; rm -rf "$app_dir"
  [ "$rc" -eq 0 ]
}

test_unidad_ajena_rechazada() {
  local app_dir; app_dir="$(make_sandbox)"
  write_foreign_units
  local rc=0
  run_as_op "$app_dir" "$ASSERT_UNIT_SNIPPET" "vinto-mvp-backend.service" >/tmp/tah2.out 2>&1 || rc=$?
  remove_units; rm -rf "$app_dir"
  [ "$rc" -eq 1 ] && grep -q "FALLA DE IDENTIDAD" /tmp/tah2.out
}

test_unidad_ilegible_incluso_con_privilegio() {
  local app_dir; app_dir="$(make_sandbox)"
  write_legit_units "$app_dir"
  rm -f "/etc/sudoers.d/90-$OP_USER-test"
  local rc=0
  run_as_op "$app_dir" "$ASSERT_UNIT_SNIPPET" "vinto-mvp-backend.service" >/tmp/tah3.out 2>&1 || rc=$?
  echo "$OP_USER ALL=(ALL) NOPASSWD:ALL" > "/etc/sudoers.d/90-$OP_USER-test"
  chmod 440 "/etc/sudoers.d/90-$OP_USER-test"
  remove_units; rm -rf "$app_dir"
  [ "$rc" -eq 1 ] && grep -q "no se pudo leer" /tmp/tah3.out && ! grep -q "FALLA DE IDENTIDAD" /tmp/tah3.out
}

test_unidad_ausente() {
  local app_dir; app_dir="$(make_sandbox)"
  remove_units
  local rc=0
  run_as_op "$app_dir" "$ASSERT_UNIT_SNIPPET" "vinto-mvp-backend.service" >/tmp/tah4.out 2>&1 || rc=$?
  rm -rf "$app_dir"
  [ "$rc" -eq 0 ]
}

ACTIVATE_PRELUDE='
  set -uo pipefail
  curl() {
    [ "${MOCK_HEALTHCHECK_OK:-1}" = "1" ] && return 0
    return 7
  }
  exit() { return 0; }
  source "$SCRIPT_DIR/lib_common.sh"
  source "$SCRIPT_DIR/deploy.sh"
  source "$SCRIPT_DIR/rollback.sh"
  unset -f exit
  set -e
  SERVICE_USER="$MVP_SERVICE_USER"
'

test_prevalidacion_fallida_current_no_cambia() {
  local app_dir; app_dir="$(make_sandbox)"
  write_foreign_units
  local before after rc=0
  before="$(readlink "$app_dir/current")"
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'
    phase_activate "'"$NEW_SHA"'"
  ' >/tmp/tah5.out 2>&1 || rc=$?
  after="$(readlink "$app_dir/current")"
  remove_units; rm -rf "$app_dir"
  [ "$rc" -eq 1 ] && [ "$before" = "$after" ] && grep -q "FALLA DE IDENTIDAD" /tmp/tah5.out
}

test_esquema_no_migrado_current_no_cambia() {
  local app_dir; app_dir="$(make_sandbox 1)"
  write_legit_units "$app_dir"
  local before after rc=0
  before="$(readlink "$app_dir/current")"
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'
    phase_activate "'"$NEW_SHA"'"
  ' >/tmp/tah6.out 2>&1 || rc=$?
  after="$(readlink "$app_dir/current")"
  remove_units; rm -rf "$app_dir"
  [ "$rc" -eq 1 ] && [ "$before" = "$after" ] && grep -q "esquema de vinto_piloto no está completamente migrado" /tmp/tah6.out
}

test_identidad_invalida_actor_current_no_cambia() {
  local app_dir; app_dir="$(make_sandbox)"
  write_legit_units "$app_dir"
  rm -f "/etc/sudoers.d/90-$OP_USER-test"
  local before after rc=0
  before="$(readlink "$app_dir/current")"
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'
    phase_activate "'"$NEW_SHA"'"
  ' >/tmp/tah7.out 2>&1 || rc=$?
  after="$(readlink "$app_dir/current")"
  echo "$OP_USER ALL=(ALL) NOPASSWD:ALL" > "/etc/sudoers.d/90-$OP_USER-test"
  chmod 440 "/etc/sudoers.d/90-$OP_USER-test"
  remove_units; rm -rf "$app_dir"
  [ "$rc" -eq 1 ] && [ "$before" = "$after" ]
}

test_activacion_exitosa_conmuta_y_reinicia() {
  local app_dir; app_dir="$(make_sandbox)"
  write_legit_units "$app_dir"
  reset_systemctl_mock 0
  local after rc=0
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'
    phase_activate "'"$NEW_SHA"'"
  ' >/tmp/tah8.out 2>&1 || rc=$?
  after="$(readlink "$app_dir/current")"
  remove_units; rm -rf "$app_dir"
  [ "$rc" -eq 0 ] && [ "$after" = "$app_dir/releases/$NEW_SHA" ] \
    && grep -q "restart vinto-mvp-backend.service vinto-mvp-frontend.service" "$MOCK_SYSTEMCTL_LOG"
}

test_fallo_reinicio_backend_dispara_rollback_automatico() {
  local app_dir; app_dir="$(make_sandbox)"
  write_legit_units "$app_dir"
  reset_systemctl_mock 1
  local after rc=0
  MOCK_HEALTHCHECK_OK=0 run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'
    phase_activate "'"$NEW_SHA"'"
  ' >/tmp/tah9.out 2>&1 || rc=$?
  after="$(readlink "$app_dir/current")"
  remove_units; rm -rf "$app_dir"
  [ "$rc" -eq 1 ] && [ "$after" = "$app_dir/releases/$OLD_SHA" ] && grep -q "revertido a" /tmp/tah9.out
}

test_fallo_reinicio_frontend_tratado_igual() {
  local app_dir; app_dir="$(make_sandbox)"
  write_legit_units "$app_dir"
  reset_systemctl_mock 1
  local rc=0
  MOCK_HEALTHCHECK_OK=1 run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'
    phase_activate "'"$NEW_SHA"'"
  ' >/tmp/tah10.out 2>&1 || rc=$?
  remove_units; rm -rf "$app_dir"
  [ "$rc" -eq 0 ] && grep -q "AVISO: 'systemctl restart' devolvió el código 1" /tmp/tah10.out
}

test_fallo_healthcheck_dispara_rollback() {
  local app_dir; app_dir="$(make_sandbox)"
  write_legit_units "$app_dir"
  reset_systemctl_mock 0
  local after rc=0
  MOCK_HEALTHCHECK_OK=0 run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'
    phase_activate "'"$NEW_SHA"'"
  ' >/tmp/tah11.out 2>&1 || rc=$?
  after="$(readlink "$app_dir/current")"
  remove_units; rm -rf "$app_dir"
  [ "$rc" -eq 1 ] && [ "$after" = "$app_dir/releases/$OLD_SHA" ]
}

test_rollback_automatico_exitoso() {
  local app_dir; app_dir="$(make_sandbox)"
  write_legit_units "$app_dir"
  reset_systemctl_mock 0
  local rc=0
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'
    CURL_CALLS=0
    curl() {
      CURL_CALLS=$((CURL_CALLS + 1))
      [ "$CURL_CALLS" -le 1 ] && return 7
      return 0
    }
    phase_activate "'"$NEW_SHA"'"
  ' >/tmp/tah12.out 2>&1 || rc=$?
  local after; after="$(readlink "$app_dir/current")"
  remove_units; rm -rf "$app_dir"
  [ "$rc" -eq 1 ] && [ "$after" = "$app_dir/releases/$OLD_SHA" ] && grep -q "healthcheck de la versión anterior OK" /tmp/tah12.out
}

test_rollback_automatico_fallido_error_explicito() {
  local app_dir; app_dir="$(make_sandbox)"
  write_legit_units "$app_dir"
  reset_systemctl_mock 0
  local rc=0
  MOCK_HEALTHCHECK_OK=0 run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'
    phase_activate "'"$NEW_SHA"'"
  ' >/tmp/tah13.out 2>&1 || rc=$?
  remove_units; rm -rf "$app_dir"
  [ "$rc" -eq 1 ] && grep -q "Intervención manual requerida de inmediato" /tmp/tah13.out
}

test_senal_interrupcion_controlable() {
  local app_dir; app_dir="$(make_sandbox)"
  write_legit_units "$app_dir"
  reset_systemctl_mock 0
  rm -f /tmp/tah14.realpid
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'
    echo $$ > /tmp/tah14.realpid
    phase_activate "'"$NEW_SHA"'"
  ' >/tmp/tah14.out 2>&1 &
  local wrapper_pid=$! waited=0 real_pid rc=0 sent=0 after lock_free=0
  while [ "$waited" -lt 100 ]; do
    [ "$(readlink -f "$app_dir/current" 2>/dev/null)" = "$app_dir/releases/$NEW_SHA" ] && break
    sleep 0.1; waited=$((waited + 1))
  done
  real_pid="$(cat /tmp/tah14.realpid 2>/dev/null || true)"
  if [ "$waited" -lt 100 ] && [ -n "$real_pid" ] && kill -TERM "$real_pid" 2>/dev/null; then sent=1; fi
  wait "$wrapper_pid" || rc=$?
  after="$(readlink -f "$app_dir/current")"
  wait_for_lock_released 100 && lock_free=1
  remove_units; rm -rf "$app_dir" /tmp/tah14.realpid
  [ "$sent" -eq 1 ] && [ "$rc" -eq 130 ] && [ "$lock_free" -eq 1 ] \
    && [ "$after" = "$app_dir/releases/$NEW_SHA" ] \
    && grep -q "señal de interrupción recibida" /tmp/tah14.out
}

test_segundo_intento_tras_recuperacion_consistente() {
  local app_dir; app_dir="$(make_sandbox)"
  write_legit_units "$app_dir"
  reset_systemctl_mock 0
  local rc1=0 rc2=0
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'phase_activate "'"$NEW_SHA"'"' >/tmp/tah15a.out 2>&1 || rc1=$?
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'phase_activate "'"$NEW_SHA"'"' >/tmp/tah15b.out 2>&1 || rc2=$?
  local after; after="$(readlink "$app_dir/current")"
  remove_units; rm -rf "$app_dir"
  [ "$rc1" -eq 0 ] && [ "$rc2" -eq 0 ] && [ "$after" = "$app_dir/releases/$NEW_SHA" ]
}

test_rollback_manual_hacia_release_anterior() {
  local app_dir; app_dir="$(make_sandbox)"
  write_legit_units "$app_dir"
  reset_systemctl_mock 0
  ln -sfn "$app_dir/releases/$NEW_SHA" "$app_dir/current.tmp"
  mv -T "$app_dir/current.tmp" "$app_dir/current"
  chown -h "$SVC_USER:$SVC_USER" "$app_dir/current"
  local rc=0
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'
    MVP_APP_DIR="$MVP_APP_DIR" rollback_version "'"$OLD_SHA"'"
  ' >/tmp/tah16.out 2>&1 || rc=$?
  local after; after="$(readlink "$app_dir/current")"
  remove_units; rm -rf "$app_dir"
  [ "$rc" -eq 0 ] && [ "$after" = "$app_dir/releases/$OLD_SHA" ]
}

test_sin_cambios_sobre_releases_historicos() {
  local app_dir; app_dir="$(make_sandbox)"
  write_legit_units "$app_dir"
  local old_sum new_sum_before
  old_sum="$(find "$app_dir/releases/$OLD_SHA" -type f -exec sha256sum {} \; | sort)"
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'phase_activate "'"$NEW_SHA"'"' >/tmp/tah17.out 2>&1 || true
  local old_sum_after
  old_sum_after="$(find "$app_dir/releases/$OLD_SHA" -type f -exec sha256sum {} \; | sort)"
  remove_units; rm -rf "$app_dir"
  [ "$old_sum" = "$old_sum_after" ]
}

test_sin_operaciones_sobre_tvc_etl() {
  local app_dir; app_dir="$(make_sandbox)"
  write_legit_units "$app_dir"
  reset_systemctl_mock 0
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'phase_activate "'"$NEW_SHA"'"' >/tmp/tah18.out 2>&1 || true
  local rc=0
  grep -qi "tvc\|vinto-web\|vinto-etl" "$MOCK_SYSTEMCTL_LOG" 2>/dev/null && rc=1
  remove_units; rm -rf "$app_dir"
  [ "$rc" -eq 0 ]
}

test_idempotencia_sin_unidades_instaladas() {
  local app_dir; app_dir="$(make_sandbox)"
  remove_units
  reset_systemctl_mock 0
  local rc1=0 rc2=0
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'phase_activate "'"$NEW_SHA"'"' >/tmp/tah19a.out 2>&1 || rc1=$?
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'phase_activate "'"$NEW_SHA"'"' >/tmp/tah19b.out 2>&1 || rc2=$?
  local after; after="$(readlink "$app_dir/current")"
  rm -rf "$app_dir"
  [ "$rc1" -eq 0 ] && [ "$rc2" -eq 0 ] && [ "$after" = "$app_dir/releases/$NEW_SHA" ] \
    && grep -q "nada que reiniciar" /tmp/tah19a.out
}

test_regresion_activacion_simple_sigue_funcionando() {
  local app_dir; app_dir="$(make_sandbox)"
  write_legit_units "$app_dir"
  reset_systemctl_mock 0
  local rc=0
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'phase_activate "'"$NEW_SHA"'"' >/tmp/tah20.out 2>&1 || rc=$?
  local after; after="$(readlink "$app_dir/current")"
  remove_units; rm -rf "$app_dir"
  [ "$rc" -eq 0 ] && [ "$after" = "$app_dir/releases/$NEW_SHA" ] && grep -q "Healthcheck OK tras activar" /tmp/tah20.out
}


test_int_antes_de_conmutar_current_intacto() {
  local app_dir; app_dir="$(make_sandbox)"
  write_legit_units "$app_dir"
  reset_systemctl_mock 0
  local before; before="$(readlink "$app_dir/current")"
  local rc=0
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'
    kill -INT $$
    echo NO-DEBERIA-LLEGAR-AQUI
    phase_activate "'"$NEW_SHA"'"
  ' >/tmp/tah21.out 2>&1 || rc=$?
  local after; after="$(readlink "$app_dir/current")"
  local stray=0
  [ -e "$app_dir/current.tmp" ] && stray=1
  remove_units; rm -rf "$app_dir"
  [ "$before" = "$after" ] && [ "$stray" -eq 0 ] && ! grep -q "NO-DEBERIA-LLEGAR-AQUI" /tmp/tah21.out
}

test_fallo_conmutacion_symlink_primario() {
  local app_dir; app_dir="$(make_sandbox)"
  write_legit_units "$app_dir"
  reset_systemctl_mock 0
  touch "$app_dir/.previous-release-path"
  chown "$SVC_USER:$SVC_USER" "$app_dir/.previous-release-path"
  chmod 550 "$app_dir"
  local before; before="$(readlink "$app_dir/current")"
  local rc=0
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'phase_activate "'"$NEW_SHA"'"' >/tmp/tah22.out 2>&1 || rc=$?
  chmod 750 "$app_dir"
  local after; after="$(readlink "$app_dir/current")"
  remove_units; rm -rf "$app_dir"
  [ "$rc" -eq 1 ] && [ "$before" = "$after" ] && grep -q "no se pudo preparar la conmutación de 'current'" /tmp/tah22.out \
    && ! grep -q "'current' ->" /tmp/tah22.out
}

test_fallo_conmutacion_durante_rollback_automatico() {
  local app_dir; app_dir="$(make_sandbox)"
  write_legit_units "$app_dir"
  reset_systemctl_mock 0
  local rc=0
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'
    curl() {
      sudo chmod 550 "'"$app_dir"'" 2>/dev/null || true
      return 7
    }
    phase_activate "'"$NEW_SHA"'"
  ' >/tmp/tah23.out 2>&1 || rc=$?
  chmod 750 "$app_dir" 2>/dev/null || true
  remove_units; rm -rf "$app_dir"
  [ "$rc" -eq 1 ] && grep -qi "no se puede garantizar un estado consistente" /tmp/tah23.out
}

test_sin_trap_reentrante_con_senales_dobles() {
  local app_dir; app_dir="$(make_sandbox)"
  write_legit_units "$app_dir"
  reset_systemctl_mock 0
  rm -f /tmp/tah24.realpid
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'
    echo $$ > /tmp/tah24.realpid
    phase_activate "'"$NEW_SHA"'"
  ' >/tmp/tah24.out 2>&1 &
  local wrapper_pid=$! waited=0 real_pid rc=0 sent=0 avisos lock_free=0
  while [ "$waited" -lt 100 ]; do
    [ "$(readlink -f "$app_dir/current" 2>/dev/null)" = "$app_dir/releases/$NEW_SHA" ] && break
    sleep 0.1; waited=$((waited + 1))
  done
  real_pid="$(cat /tmp/tah24.realpid 2>/dev/null || true)"
  if [ "$waited" -lt 100 ] && [ -n "$real_pid" ] && kill -TERM "$real_pid" 2>/dev/null; then
    sent=1
    waited=0
    while [ "$waited" -lt 200 ] && ! grep -q "señal de interrupción recibida" /tmp/tah24.out; do
      sleep 0.02; waited=$((waited + 1))
    done
    if [ "$waited" -lt 200 ] && kill -TERM "$real_pid" 2>/dev/null; then sent=2; fi
  fi
  wait "$wrapper_pid" || rc=$?
  wait_for_lock_released 100 && lock_free=1
  remove_units; rm -rf "$app_dir" /tmp/tah24.realpid
  avisos="$(grep -c "señal de interrupción recibida" /tmp/tah24.out || true)"
  [ "$sent" -eq 2 ] && [ "$rc" -eq 130 ] && [ "$lock_free" -eq 1 ] && [ "$avisos" -eq 1 ]
}

test_senal_durante_restart_bloqueante_se_difiere_documentado() {
  local app_dir; app_dir="$(make_sandbox)"
  write_legit_units "$app_dir"
  cat > /usr/local/bin/systemctl <<'SLOW_SYSTEMCTL_MOCK'
#!/bin/sh
echo "$@" >> /tmp/.mock-systemctl-calls.log
if [ "$1" = "restart" ]; then
  sleep 3
  exit "$(cat /tmp/.mock-systemctl-exit 2>/dev/null || echo 0)"
fi
exit 0
SLOW_SYSTEMCTL_MOCK
  chmod 755 /usr/local/bin/systemctl
  reset_systemctl_mock 0
  rm -f /tmp/tah25.realpid
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'echo $$ > /tmp/tah25.realpid; phase_activate "'"$NEW_SHA"'"' >/tmp/tah25.out 2>&1 &
  local wrapper_pid=$! waited=0 real_pid sent=0 rc=0 lock_free=0
  while [ "$waited" -lt 100 ] && ! grep -q '^restart ' "$MOCK_SYSTEMCTL_LOG" 2>/dev/null; do
    sleep 0.05; waited=$((waited + 1))
  done
  real_pid="$(cat /tmp/tah25.realpid 2>/dev/null || true)"
  if [ "$waited" -lt 100 ] && [ -n "$real_pid" ] && kill -TERM "$real_pid" 2>/dev/null; then sent=1; fi
  sleep 1
  local avisos_tempranos; avisos_tempranos="$(grep -c "señal de interrupción recibida" /tmp/tah25.out || true)"
  wait "$wrapper_pid" || rc=$?
  wait_for_lock_released 150 && lock_free=1
  remove_units; rm -rf "$app_dir" /tmp/tah25.realpid
  cat > /usr/local/bin/systemctl <<'SYSTEMCTL_MOCK'
#!/bin/sh
echo "$@" >> /tmp/.mock-systemctl-calls.log
if [ "$1" = "restart" ]; then
  sleep 30 &
  child=$!
  sleep 0.2
  if ls -la "/proc/$child/fd/" 2>/dev/null | grep -qi 'activate\.lock'; then
    echo "INHERITED" >> /tmp/.mock-systemctl-fdcheck.log
  else
    echo "NOT-INHERITED" >> /tmp/.mock-systemctl-fdcheck.log
  fi
  kill "$child" 2>/dev/null
  wait "$child" 2>/dev/null
  exit "$(cat /tmp/.mock-systemctl-exit 2>/dev/null || echo 0)"
fi
exit 0
SYSTEMCTL_MOCK
  chmod 755 /usr/local/bin/systemctl
  [ "$sent" -eq 1 ] && [ "$rc" -eq 130 ] && [ "$lock_free" -eq 1 ] \
    && [ "${avisos_tempranos:-0}" -eq 0 ] && grep -q "señal de interrupción recibida" /tmp/tah25.out
}


test_activacion_individual_libera_candado_tras_exito() {
  local app_dir; app_dir="$(make_sandbox)"
  write_legit_units "$app_dir"
  reset_systemctl_mock 0
  local rc=0
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'phase_activate "'"$NEW_SHA"'"' >/tmp/tah26.out 2>&1 || rc=$?
  local after; after="$(readlink "$app_dir/current")"
  local lock_free=0; wait_for_lock_released 10 && lock_free=1
  remove_units; rm -rf "$app_dir"
  [ "$rc" -eq 0 ] && [ "$after" = "$app_dir/releases/$NEW_SHA" ] && [ "$lock_free" -eq 1 ] && [ -e "$LOCK_FILE" ]
}

test_reversion_individual_libera_candado_tras_exito() {
  local app_dir; app_dir="$(make_sandbox)"
  write_legit_units "$app_dir"
  reset_systemctl_mock 0
  local rc=0
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'rollback_version "'"$NEW_SHA"'"' >/tmp/tah27.out 2>&1 || rc=$?
  local after; after="$(readlink "$app_dir/current")"
  local lock_free=0; wait_for_lock_released 10 && lock_free=1
  remove_units; rm -rf "$app_dir"
  [ "$rc" -eq 0 ] && [ "$after" = "$app_dir/releases/$NEW_SHA" ] && [ "$lock_free" -eq 1 ] && [ -e "$LOCK_FILE" ]
}

test_dos_activaciones_simultaneas_al_mismo_commit_solo_una_gana() {
  local app_dir; app_dir="$(make_sandbox 0 3)"
  write_legit_units "$app_dir"
  reset_systemctl_mock 0
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'phase_activate "'"$NEW_SHA"'"' >/tmp/tah28a.out 2>&1 &
  local pid_a=$!
  local held=0; wait_for_lock_held 50 && held=1
  local mid_current mid_tmp_exists=0
  mid_current="$(readlink "$app_dir/current" 2>/dev/null)"
  [ -e "$app_dir/current.tmp" ] && mid_tmp_exists=1
  local rc_b=0
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'phase_activate "'"$NEW_SHA"'"' >/tmp/tah28b.out 2>&1 || rc_b=$?
  local rc_a=0
  wait "$pid_a" || rc_a=$?
  local after; after="$(readlink "$app_dir/current")"
  local final_tmp_exists=0; [ -e "$app_dir/current.tmp" ] && final_tmp_exists=1
  remove_units; rm -rf "$app_dir"
  [ "$held" -eq 1 ] && [ "$mid_current" = "$app_dir/releases/$OLD_SHA" ] && [ "$mid_tmp_exists" -eq 0 ] \
    && [ "$rc_b" -eq 1 ] && grep -q "otra activación o reversión ya está en curso" /tmp/tah28b.out \
    && ! grep -q "'current' ->" /tmp/tah28b.out \
    && [ "$rc_a" -eq 0 ] && [ "$after" = "$app_dir/releases/$NEW_SHA" ] && [ "$final_tmp_exists" -eq 0 ]
}

test_dos_reversiones_simultaneas_solo_una_gana() {
  local app_dir; app_dir="$(make_sandbox)"
  write_legit_units "$app_dir"
  reset_systemctl_mock 0
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'
    curl() { sleep 2; return 0; }
    rollback_version "'"$NEW_SHA"'"
  ' >/tmp/tah29a.out 2>&1 &
  local pid_a=$!
  local waited=0
  while [ "$waited" -lt 50 ]; do
    [ "$(readlink -f "$app_dir/current" 2>/dev/null)" = "$app_dir/releases/$NEW_SHA" ] && break
    sleep 0.1; waited=$((waited + 1))
  done
  local held=0; ( exec 9>"$LOCK_FILE"; flock -n 9 ) 2>/dev/null || held=1
  local mid_current; mid_current="$(readlink "$app_dir/current" 2>/dev/null)"
  local rc_b=0
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'rollback_version "'"$OLD_SHA"'"' >/tmp/tah29b.out 2>&1 || rc_b=$?
  local rc_a=0
  wait "$pid_a" || rc_a=$?
  local after; after="$(readlink "$app_dir/current")"
  remove_units; rm -rf "$app_dir"
  [ "$held" -eq 1 ] && [ "$mid_current" = "$app_dir/releases/$NEW_SHA" ] \
    && [ "$rc_b" -eq 1 ] && grep -q "otra activación o reversión ya está en curso" /tmp/tah29b.out \
    && [ "$rc_a" -eq 0 ] && [ "$after" = "$app_dir/releases/$NEW_SHA" ]
}

test_rollback_concurrente_con_activacion_en_curso_rechazado_durante_healthcheck() {
  local app_dir; app_dir="$(make_sandbox)"
  write_legit_units "$app_dir"
  reset_systemctl_mock 0
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'
    curl() { sleep 2; return 0; }
    phase_activate "'"$NEW_SHA"'"
  ' >/tmp/tah30a.out 2>&1 &
  local pid_a=$!
  local waited=0
  while [ "$waited" -lt 50 ]; do
    [ "$(readlink -f "$app_dir/current" 2>/dev/null)" = "$app_dir/releases/$NEW_SHA" ] && break
    sleep 0.1; waited=$((waited + 1))
  done
  local held=0; ( exec 9>"$LOCK_FILE"; flock -n 9 ) 2>/dev/null || held=1
  local mid_current; mid_current="$(readlink "$app_dir/current" 2>/dev/null)"
  local rc_b=0
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'rollback_version "'"$OLD_SHA"'"' >/tmp/tah30b.out 2>&1 || rc_b=$?
  local rc_a=0
  wait "$pid_a" || rc_a=$?
  local after; after="$(readlink "$app_dir/current")"
  remove_units; rm -rf "$app_dir"
  [ "$held" -eq 1 ] && [ "$mid_current" = "$app_dir/releases/$NEW_SHA" ] \
    && [ "$rc_b" -eq 1 ] && grep -q "otra activación o reversión ya está en curso" /tmp/tah30b.out \
    && [ "$rc_a" -eq 0 ] && [ "$after" = "$app_dir/releases/$NEW_SHA" ]
}

test_activacion_concurrente_con_reversion_en_curso_rechazada_durante_healthcheck() {
  local app_dir; app_dir="$(make_sandbox)"
  write_legit_units "$app_dir"
  reset_systemctl_mock 0
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'
    curl() { sleep 2; return 0; }
    rollback_version "'"$NEW_SHA"'"
  ' >/tmp/tah31a.out 2>&1 &
  local pid_a=$!
  local waited=0
  while [ "$waited" -lt 50 ]; do
    [ "$(readlink -f "$app_dir/current" 2>/dev/null)" = "$app_dir/releases/$NEW_SHA" ] && break
    sleep 0.1; waited=$((waited + 1))
  done
  local held=0; ( exec 9>"$LOCK_FILE"; flock -n 9 ) 2>/dev/null || held=1
  local mid_current; mid_current="$(readlink "$app_dir/current" 2>/dev/null)"
  local rc_b=0
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'phase_activate "'"$OLD_SHA"'"' >/tmp/tah31b.out 2>&1 || rc_b=$?
  local rc_a=0
  wait "$pid_a" || rc_a=$?
  local after; after="$(readlink "$app_dir/current")"
  remove_units; rm -rf "$app_dir"
  [ "$held" -eq 1 ] && [ "$mid_current" = "$app_dir/releases/$NEW_SHA" ] \
    && [ "$rc_b" -eq 1 ] && grep -q "otra activación o reversión ya está en curso" /tmp/tah31b.out \
    && [ "$rc_a" -eq 0 ] && [ "$after" = "$app_dir/releases/$NEW_SHA" ]
}

test_candado_se_libera_tras_fallo_de_prevalidacion() {
  local app_dir; app_dir="$(make_sandbox)"
  write_foreign_units
  local rc=0
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'phase_activate "'"$NEW_SHA"'"' >/tmp/tah32.out 2>&1 || rc=$?
  local lock_free=0; wait_for_lock_released 10 && lock_free=1
  remove_units; rm -rf "$app_dir"
  [ "$rc" -eq 1 ] && [ "$lock_free" -eq 1 ]
}

test_candado_se_libera_tras_senal_term_capturada() {
  rm -f /tmp/tah33.realpid
  local app_dir; app_dir="$(make_sandbox)"
  write_legit_units "$app_dir"
  reset_systemctl_mock 0
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'
    echo $$ > /tmp/tah33.realpid
    phase_activate "'"$NEW_SHA"'"
  ' >/tmp/tah33.out 2>&1 &
  local wrapper_pid=$!
  local waited=0
  while [ "$waited" -lt 50 ]; do
    [ "$(readlink -f "$app_dir/current" 2>/dev/null)" = "$app_dir/releases/$NEW_SHA" ] && break
    sleep 0.1; waited=$((waited + 1))
  done
  local real_pid; real_pid="$(cat /tmp/tah33.realpid 2>/dev/null || true)"
  [ -n "$real_pid" ] && kill -TERM "$real_pid" 2>/dev/null || true
  wait "$wrapper_pid" 2>/dev/null
  local lock_free=0; wait_for_lock_released 50 && lock_free=1
  remove_units; rm -rf "$app_dir" /tmp/tah33.realpid
  [ -n "$real_pid" ] && [ "$lock_free" -eq 1 ] && grep -q "señal de interrupción recibida" /tmp/tah33.out
}

test_candado_se_libera_tras_sigkill_sin_oportunidad_de_limpieza() {
  rm -f /tmp/tah34.realpid
  local app_dir; app_dir="$(make_sandbox 0 3)"
  write_legit_units "$app_dir"
  reset_systemctl_mock 0
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'
    echo $$ > /tmp/tah34.realpid
    phase_activate "'"$NEW_SHA"'"
  ' >/tmp/tah34.out 2>&1 &
  local wrapper_pid=$!
  local waited=0
  while [ "$waited" -lt 50 ] && [ ! -s /tmp/tah34.realpid ]; do sleep 0.1; waited=$((waited + 1)); done
  local real_pid; real_pid="$(cat /tmp/tah34.realpid 2>/dev/null || true)"
  local held=0; wait_for_lock_held 50 && held=1
  [ -n "$real_pid" ] && kill -KILL "$real_pid" 2>/dev/null || true
  wait "$wrapper_pid" 2>/dev/null
  local lock_free=0; wait_for_lock_released 50 && lock_free=1
  remove_units; rm -rf "$app_dir" /tmp/tah34.realpid
  [ -n "$real_pid" ] && [ "$held" -eq 1 ] && [ "$lock_free" -eq 1 ] \
    && ! grep -q "señal de interrupción recibida" /tmp/tah34.out
}

test_candado_sin_residuo_tras_rollback_automatico_completo() {
  local app_dir; app_dir="$(make_sandbox)"
  write_legit_units "$app_dir"
  reset_systemctl_mock 0
  local rc=0
  MOCK_HEALTHCHECK_OK=0 run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'phase_activate "'"$NEW_SHA"'"' >/tmp/tah35.out 2>&1 || rc=$?
  local after; after="$(readlink "$app_dir/current")"
  local lock_free=0; wait_for_lock_released 10 && lock_free=1
  remove_units; rm -rf "$app_dir"
  [ "$rc" -eq 1 ] && [ "$after" = "$app_dir/releases/$OLD_SHA" ] && [ "$lock_free" -eq 1 ]
}

test_archivo_de_candado_persiste_en_disco_tras_exito_y_tras_fallo() {
  rm -f "$LOCK_FILE"
  local app_dir; app_dir="$(make_sandbox)"
  write_legit_units "$app_dir"
  reset_systemctl_mock 0
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'phase_activate "'"$NEW_SHA"'"' >/tmp/tah36a.out 2>&1 || true
  local exists_after_success=0; [ -e "$LOCK_FILE" ] && exists_after_success=1
  remove_units
  local app_dir2; app_dir2="$(make_sandbox)"
  write_foreign_units
  run_as_op "$app_dir2" "$ACTIVATE_PRELUDE"'phase_activate "'"$NEW_SHA"'"' >/tmp/tah36b.out 2>&1 || true
  local exists_after_failure=0; [ -e "$LOCK_FILE" ] && exists_after_failure=1
  remove_units; rm -rf "$app_dir" "$app_dir2"
  [ "$exists_after_success" -eq 1 ] && [ "$exists_after_failure" -eq 1 ]
}

test_acquire_activate_lock_rechaza_symlink_en_lugar_del_candado() {
  rm -f "$LOCK_FILE"
  ln -s /etc/hostname "$LOCK_FILE"
  local app_dir; app_dir="$(make_sandbox)"
  write_legit_units "$app_dir"
  reset_systemctl_mock 0
  local before; before="$(readlink "$app_dir/current")"
  local rc=0
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'phase_activate "'"$NEW_SHA"'"' >/tmp/tah37.out 2>&1 || rc=$?
  local after; after="$(readlink "$app_dir/current")"
  local still_symlink=0; [ -L "$LOCK_FILE" ] && still_symlink=1
  rm -f "$LOCK_FILE"
  remove_units; rm -rf "$app_dir"
  [ "$rc" -eq 1 ] && [ "$before" = "$after" ] && grep -q "es un enlace simbólico" /tmp/tah37.out \
    && [ "$still_symlink" -eq 1 ]
}

test_archivo_de_candado_queda_con_permisos_600() {
  rm -f "$LOCK_FILE"
  local app_dir; app_dir="$(make_sandbox)"
  write_legit_units "$app_dir"
  reset_systemctl_mock 0
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'phase_activate "'"$NEW_SHA"'"' >/tmp/tah38.out 2>&1 || true
  local perms; perms="$(stat -c '%a' "$LOCK_FILE" 2>/dev/null || true)"
  remove_units; rm -rf "$app_dir"
  [ "$perms" = "600" ]
}

test_adquisicion_del_candado_no_usa_sudo() {
  local app_dir; app_dir="$(make_sandbox)"
  write_legit_units "$app_dir"
  reset_systemctl_mock 0
  local rc=0
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'phase_activate "'"$NEW_SHA"'"' >/tmp/tah39.out 2>&1 || rc=$?
  local restart_calls; restart_calls="$(grep -c '^restart ' "$MOCK_SYSTEMCTL_LOG" 2>/dev/null || true)"
  remove_units; rm -rf "$app_dir"
  [ "$rc" -eq 0 ] && [ "${restart_calls:-0}" -eq 1 ]
}

test_rollback_automatico_dentro_de_activate_no_se_autobloquea_con_su_propio_candado() {
  local app_dir; app_dir="$(make_sandbox)"
  write_legit_units "$app_dir"
  reset_systemctl_mock 0
  local rc=0
  timeout 15 sudo -u "$OP_USER" --preserve-env=SCRIPT_DIR,MVP_APP_DIR,MVP_SERVICE_USER,MOCK_SCHEMA_EXIT,MOCK_SYSTEMCTL_EXIT,MOCK_HEALTHCHECK_OK,MOCK_SEND_SIGNAL \
    env MVP_APP_DIR="$app_dir" MVP_SERVICE_USER="$SVC_USER" CONFIRM=yes MOCK_HEALTHCHECK_OK=0 \
    bash -c "$ACTIVATE_PRELUDE"'phase_activate "'"$NEW_SHA"'"' >/tmp/tah40.out 2>&1 || rc=$?
  remove_units; rm -rf "$app_dir"
  [ "$rc" -ne 124 ]
}

test_hijo_de_systemctl_no_hereda_el_descriptor_del_candado() {
  rm -f /tmp/.mock-systemctl-fdcheck.log
  local app_dir; app_dir="$(make_sandbox)"
  write_legit_units "$app_dir"
  reset_systemctl_mock 0
  local rc=0
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'phase_activate "'"$NEW_SHA"'"' >/tmp/tah41.out 2>&1 || rc=$?
  remove_units; rm -rf "$app_dir"
  [ "$rc" -eq 0 ] && [ -s /tmp/.mock-systemctl-fdcheck.log ] \
    && ! grep -qx "INHERITED" /tmp/.mock-systemctl-fdcheck.log \
    && grep -q "NOT-INHERITED" /tmp/.mock-systemctl-fdcheck.log
}

test_prevalidacion_fallida_libera_candado_para_el_siguiente_intento() {
  local app_dir; app_dir="$(make_sandbox)"
  write_foreign_units
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'phase_activate "'"$NEW_SHA"'"' >/tmp/tah42a.out 2>&1 || true
  write_legit_units "$app_dir"
  reset_systemctl_mock 0
  local rc=0
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'phase_activate "'"$NEW_SHA"'"' >/tmp/tah42b.out 2>&1 || rc=$?
  local after; after="$(readlink "$app_dir/current")"
  remove_units; rm -rf "$app_dir"
  [ "$rc" -eq 0 ] && [ "$after" = "$app_dir/releases/$NEW_SHA" ]
}

test_candado_se_recicla_correctamente_entre_ejecuciones_independientes_consecutivas() {
  local app_dir_1; app_dir_1="$(make_sandbox)"
  local app_dir_2; app_dir_2="$(make_sandbox)"
  write_legit_units "$app_dir_1"
  reset_systemctl_mock 0
  local rc1=0 rc2=0
  run_as_op "$app_dir_1" "$ACTIVATE_PRELUDE"'phase_activate "'"$NEW_SHA"'"' >/tmp/tah43a.out 2>&1 || rc1=$?
  remove_units
  write_legit_units "$app_dir_2"
  run_as_op "$app_dir_2" "$ACTIVATE_PRELUDE"'phase_activate "'"$NEW_SHA"'"' >/tmp/tah43b.out 2>&1 || rc2=$?
  local after1 after2
  after1="$(readlink "$app_dir_1/current")"; after2="$(readlink "$app_dir_2/current")"
  remove_units; rm -rf "$app_dir_1" "$app_dir_2"
  [ "$rc1" -eq 0 ] && [ "$rc2" -eq 0 ] \
    && [ "$after1" = "$app_dir_1/releases/$NEW_SHA" ] && [ "$after2" = "$app_dir_2/releases/$NEW_SHA" ]
}

test_archivo_de_candado_vive_en_script_dir_no_en_app_dir() {
  local app_dir; app_dir="$(make_sandbox)"
  write_legit_units "$app_dir"
  reset_systemctl_mock 0
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'phase_activate "'"$NEW_SHA"'"' >/tmp/tah44.out 2>&1 || true
  local in_script_dir=0 in_app_dir=0
  [ -e "$SCRIPT_DIR/.activate.lock" ] && in_script_dir=1
  [ -e "$app_dir/.activate.lock" ] && in_app_dir=1
  remove_units; rm -rf "$app_dir"
  [ "$in_script_dir" -eq 1 ] && [ "$in_app_dir" -eq 0 ]
}

test_rollback_systemd_no_toca_el_candado() {
  local app_dir; app_dir="$(make_sandbox)"
  write_legit_units "$app_dir"
  reset_systemctl_mock 0
  local rc=0
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'rollback_systemd' >/tmp/tah45.out 2>&1 || rc=$?
  local lock_free=0; wait_for_lock_released 5 && lock_free=1
  local units_gone=0
  [ ! -f "$UNIT_B" ] && [ ! -f "$UNIT_F" ] && units_gone=1
  rm -rf "$app_dir"
  [ "$rc" -eq 0 ] && [ "$lock_free" -eq 1 ] && [ "$units_gone" -eq 1 ]
}

MOCK_MIG_LOG=/tmp/.mock-migrate-calls.log

reset_migrate_mock() {   # $1 status-rc, $2 apply-rc, $3 check-rc, $4 texto de --status
  rm -f "$MOCK_MIG_LOG"
  printf '%s' "${1:-0}" > /tmp/.mock-migrate-status-rc
  printf '%s' "${2:-0}" > /tmp/.mock-migrate-apply-rc
  printf '%s' "${3:-0}" > /tmp/.mock-migrate-check-rc
  printf '%s\n' "${4:-0011_x.sql: aplicada}" > /tmp/.mock-migrate-status
  chmod 644 /tmp/.mock-migrate-status /tmp/.mock-migrate-*-rc
}

make_mig_sandbox() {
  local dir; dir="$(make_sandbox 0)"
  for sha in "$OLD_SHA" "$NEW_SHA"; do
    mkdir -p "$dir/releases/$sha/backend/migrations"
    : > "$dir/releases/$sha/backend/.env"
    cat > "$dir/releases/$sha/backend/.venv/bin/python" <<'MOCKPY'
#!/bin/sh
echo "$(id -un)|$PWD|$0|$*" >> /tmp/.mock-migrate-calls.log
case "$*" in
  *--status*) cat /tmp/.mock-migrate-status; exit "$(cat /tmp/.mock-migrate-status-rc)" ;;
  *--check*)  exit "$(cat /tmp/.mock-migrate-check-rc)" ;;
  *)          exit "$(cat /tmp/.mock-migrate-apply-rc)" ;;
esac
MOCKPY
    chmod +x "$dir/releases/$sha/backend/.venv/bin/python"
  done
  chown -R "$SVC_USER:$SVC_USER" "$dir"
  printf '%s' "$dir"
}

test_migrate_release_corre_como_servicio_desde_el_release_con_su_venv() {
  local app_dir; app_dir="$(make_mig_sandbox)"
  reset_migrate_mock 0 0 0 "0010_x.sql: pendiente"
  reset_systemctl_mock 0
  local rc=0 before after
  before="$(readlink "$app_dir/current")"
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'AUTHORIZED_COMMIT="'"$NEW_SHA"'"; phase_migrate_release "'"$NEW_SHA"'"' >/tmp/tprc1.out 2>&1 || rc=$?
  after="$(readlink "$app_dir/current")"
  local calls; calls="$(cat "$MOCK_MIG_LOG" 2>/dev/null)"
  local syscalls=0; [ -s "$MOCK_SYSTEMCTL_LOG" ] && syscalls=1
  rm -rf "$app_dir"
  [ "$rc" -eq 0 ] && [ "$before" = "$after" ] && [ "$syscalls" -eq 0 ] \
    && [ "$(printf '%s\n' "$calls" | wc -l)" -eq 3 ] \
    && printf '%s\n' "$calls" | grep -q "^$SVC_USER|.*/releases/$NEW_SHA/backend|.*/releases/$NEW_SHA/backend/.venv/bin/python|.*--status" \
    && printf '%s\n' "$calls" | sed -n 2p | grep -q "^$SVC_USER|.*/releases/$NEW_SHA/backend|.*python|migrate.py --target dev$" \
    && printf '%s\n' "$calls" | sed -n 3p | grep -q -- "--check" \
    && ! printf '%s\n' "$calls" | grep -q "/releases/$OLD_SHA"
}

test_migrate_release_sin_confirmacion_o_autorizacion_no_ejecuta_nada() {
  local app_dir; app_dir="$(make_mig_sandbox)"
  reset_migrate_mock 0 0 0 "0010_x.sql: pendiente"
  local rc1=0 rc2=0
  sudo -u "$OP_USER" env MVP_APP_DIR="$app_dir" MVP_SERVICE_USER="$SVC_USER" SCRIPT_DIR="$SCRIPT_DIR" bash "$SCRIPT_DIR/deploy.sh" migrate-release "$NEW_SHA" >/tmp/tprc2a.out 2>&1 || rc1=$?
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'phase_migrate_release "'"$NEW_SHA"'"' >/tmp/tprc2b.out 2>&1 || rc2=$?
  local ran=0; [ -s "$MOCK_MIG_LOG" ] && ran=1
  rm -rf "$app_dir"
  [ "$rc1" -eq 1 ] && [ "$rc2" -eq 1 ] && [ "$ran" -eq 0 ] && grep -q "CONFIRM=yes" /tmp/tprc2a.out && grep -q "AUTHORIZED_COMMIT" /tmp/tprc2b.out
}

test_migrate_release_historial_divergente_se_detiene_sin_aplicar() {
  local app_dir; app_dir="$(make_mig_sandbox)"
  reset_migrate_mock 1 0 0 "Migración detenida: Migración aplicada modificada: 0005_x.sql"
  local rc=0
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'AUTHORIZED_COMMIT="'"$NEW_SHA"'"; phase_migrate_release "'"$NEW_SHA"'"' >/tmp/tprc3.out 2>&1 || rc=$?
  local calls; calls="$(cat "$MOCK_MIG_LOG" 2>/dev/null)"
  rm -rf "$app_dir"
  [ "$rc" -eq 1 ] && [ "$(printf '%s\n' "$calls" | wc -l)" -eq 1 ] && printf '%s\n' "$calls" | grep -q -- "--status" \
    && grep -q "Detenido: no se aplicó nada" /tmp/tprc3.out
}

test_migrate_release_fallo_al_aplicar_no_activa_ni_verifica() {
  local app_dir; app_dir="$(make_mig_sandbox)"
  reset_migrate_mock 0 1 0 "0010_x.sql: pendiente"
  reset_systemctl_mock 0
  local rc=0 before after
  before="$(readlink "$app_dir/current")"
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'AUTHORIZED_COMMIT="'"$NEW_SHA"'"; phase_migrate_release "'"$NEW_SHA"'"' >/tmp/tprc4.out 2>&1 || rc=$?
  after="$(readlink "$app_dir/current")"
  local calls; calls="$(cat "$MOCK_MIG_LOG" 2>/dev/null)"
  local syscalls=0; [ -s "$MOCK_SYSTEMCTL_LOG" ] && syscalls=1
  rm -rf "$app_dir"
  [ "$rc" -eq 1 ] && [ "$before" = "$after" ] && [ "$syscalls" -eq 0 ] && [ "$(printf '%s\n' "$calls" | wc -l)" -eq 2 ] \
    && ! printf '%s\n' "$calls" | grep -q -- "--check" && grep -q "NO cambió" /tmp/tprc4.out
}

test_check_release_es_de_solo_lectura_y_no_pide_confirmacion() {
  local app_dir; app_dir="$(make_mig_sandbox)"
  reset_migrate_mock 0 0 0 "0010_x.sql: pendiente"
  local rc=0
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'unset CONFIRM; phase_check_release "'"$NEW_SHA"'"' >/tmp/tprc5.out 2>&1 || rc=$?
  local calls; calls="$(cat "$MOCK_MIG_LOG" 2>/dev/null)"
  rm -rf "$app_dir"
  [ "$rc" -eq 2 ] && [ "$(printf '%s\n' "$calls" | wc -l)" -eq 1 ] && printf '%s\n' "$calls" | grep -q -- "--status" \
    && ! printf '%s\n' "$calls" | grep -q "migrate.py --target dev$" && grep -q "migrate-release" /tmp/tprc5.out
}

test_activate_comprueba_el_release_destino_no_current() {
  local app_dir; app_dir="$(make_sandbox 0)"
  touch "$app_dir/releases/$OLD_SHA/backend/.venv/bin/schema-invalid"
  write_legit_units "$app_dir"
  reset_systemctl_mock 0
  local rc=0
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'phase_activate "'"$NEW_SHA"'" "'"$REC_SHA"'"' >/tmp/tprc6.out 2>&1 || rc=$?
  local after recovery
  after="$(readlink "$app_dir/current")"
  recovery="$(cat "$app_dir/.previous-release-path" 2>/dev/null || true)"
  remove_units; rm -rf "$app_dir"
  [ "$rc" -eq 0 ] && [ "$after" = "$app_dir/releases/$NEW_SHA" ] \
    && [ "$recovery" = "$app_dir/releases/$REC_SHA" ]
}

test_activate_rechaza_release_destino_con_esquema_insuficiente_sin_tocar_current() {
  local app_dir; app_dir="$(make_sandbox 1)"
  write_legit_units "$app_dir"
  reset_systemctl_mock 0
  local before rc=0
  before="$(readlink "$app_dir/current")"
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'phase_activate "'"$NEW_SHA"'"' >/tmp/tprc7.out 2>&1 || rc=$?
  local after; after="$(readlink "$app_dir/current")"
  local syscalls=0; [ -s "$MOCK_SYSTEMCTL_LOG" ] && syscalls=1
  remove_units; rm -rf "$app_dir"
  [ "$rc" -eq 1 ] && [ "$before" = "$after" ] && [ "$syscalls" -eq 0 ] && grep -q "check-release" /tmp/tprc7.out
}

test_activate_rechaza_current_incompatible_sin_recovery_explicita() {
  local app_dir; app_dir="$(make_sandbox)"
  touch "$app_dir/releases/$OLD_SHA/backend/.venv/bin/schema-invalid"
  write_legit_units "$app_dir"
  reset_systemctl_mock 0
  local rc=0 after calls=0
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'phase_activate "'"$NEW_SHA"'"' >/tmp/tah53.out 2>&1 || rc=$?
  after="$(readlink "$app_dir/current")"
  [ -s "$MOCK_SYSTEMCTL_LOG" ] && calls=1
  remove_units; rm -rf "$app_dir"
  [ "$rc" -eq 1 ] && [ "$after" = "$app_dir/releases/$OLD_SHA" ] && [ "$calls" -eq 0 ] \
    && grep -q "recuperación incompatible con el esquema vigente" /tmp/tah53.out
}

test_activate_healthcheck_fallido_restaura_exclusivamente_recovery_explicita() {
  local app_dir; app_dir="$(make_sandbox)"
  touch "$app_dir/releases/$OLD_SHA/backend/.venv/bin/schema-invalid"
  write_legit_units "$app_dir"
  reset_systemctl_mock 0
  local rc=0 after saved calls
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'
    curl() {
      [ "$(sudo -u "$MVP_SERVICE_USER" readlink -f "$MVP_APP_DIR/current")" = "$MVP_APP_DIR/releases/'"$REC_SHA"'" ]
    }
    phase_activate "'"$NEW_SHA"'" "'"$REC_SHA"'"
  ' >/tmp/tah54.out 2>&1 || rc=$?
  after="$(readlink "$app_dir/current")"
  saved="$(cat "$app_dir/.previous-release-path" 2>/dev/null || true)"
  calls="$(grep -c "^restart " "$MOCK_SYSTEMCTL_LOG" 2>/dev/null || true)"
  remove_units; rm -rf "$app_dir"
  [ "$rc" -eq 1 ] && [ "$after" = "$app_dir/releases/$REC_SHA" ] \
    && [ "$saved" = "$app_dir/releases/$REC_SHA" ] && [ "$calls" = 2 ] \
    && grep -q "healthcheck de la versión anterior OK" /tmp/tah54.out
}

test_activate_revalida_schema_recovery_al_fallar_healthcheck() {
  local app_dir; app_dir="$(make_sandbox)"
  touch "$app_dir/releases/$OLD_SHA/backend/.venv/bin/schema-invalid"
  write_legit_units "$app_dir"
  reset_systemctl_mock 0
  local rc=0 after calls
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'
    curl() {
      sudo -u "$MVP_SERVICE_USER" touch "$MVP_APP_DIR/releases/'"$REC_SHA"'/backend/.venv/bin/schema-invalid" || return 99
      return 7
    }
    phase_activate "'"$NEW_SHA"'" "'"$REC_SHA"'"
  ' >/tmp/tah55.out 2>&1 || rc=$?
  after="$(readlink "$app_dir/current")"
  calls="$(grep -c "^restart " "$MOCK_SYSTEMCTL_LOG" 2>/dev/null || true)"
  remove_units; rm -rf "$app_dir"
  [ "$rc" -eq 1 ] && [ "$after" = "$app_dir/releases/$NEW_SHA" ] && [ "$calls" = 1 ] \
    && grep -q "recuperación automática bloqueada por esquema incompatible" /tmp/tah55.out
}

test_activate_d2_bloqueado_no_conmuta() {
  local app_dir; app_dir="$(make_sandbox)"
  touch "$app_dir/releases/$OLD_SHA/backend/.venv/bin/d2-blocked"
  write_legit_units "$app_dir"
  reset_systemctl_mock 0
  local rc=0 after calls=0
  run_as_op "$app_dir" "$ACTIVATE_PRELUDE"'phase_activate "'"$NEW_SHA"'" "'"$REC_SHA"'"' >/tmp/tah56.out 2>&1 || rc=$?
  after="$(readlink "$app_dir/current")"
  [ -s "$MOCK_SYSTEMCTL_LOG" ] && calls=1
  remove_units; rm -rf "$app_dir"
  [ "$rc" -eq 1 ] && [ "$after" = "$app_dir/releases/$OLD_SHA" ] && [ "$calls" -eq 0 ] \
    && grep -q "FALLA D2: la activación queda bloqueada" /tmp/tah56.out
}

t() {
  local name="$1" fn="$2" rc=0 n log
  "$fn" || rc=$?
  report "$name" "$rc"
  if [ "$rc" -ne 0 ]; then
    n="${name%% *}"
    if [ "$n" -ge 46 ] && [ "$n" -le 52 ]; then
      n="prc$((n-45))"
    else
      n="ah$n"
    fi
    for log in /tmp/t"$n".out /tmp/t"$n"[a-z].out; do
      [ -f "$log" ] || continue
      printf '\n--- %s ---\n' "$log"
      tail -n 80 "$log"
    done
  fi
}

t "1  assert_unit_is_ours: unidad legítima root:root 600 -> aceptada"         test_unidad_legitima_600_root
t "2  assert_unit_is_ours: unidad ajena -> rechazada"                         test_unidad_ajena_rechazada
t "3  assert_unit_is_ours: ilegible incluso con privilegio -> fallo distinto" test_unidad_ilegible_incluso_con_privilegio
t "4  assert_unit_is_ours: ausencia de unidad -> PASS"                        test_unidad_ausente
t "5  prevalidación fallida (unidad ajena) -> current no cambia"             test_prevalidacion_fallida_current_no_cambia
t "6  esquema no migrado -> current no cambia"                               test_esquema_no_migrado_current_no_cambia
t "7  identidad inválida del operador -> current no cambia"                  test_identidad_invalida_actor_current_no_cambia
t "8  activación exitosa: conmuta y reinicia"                                 test_activacion_exitosa_conmuta_y_reinicia
t "9  fallo de reinicio backend -> rollback automático"                      test_fallo_reinicio_backend_dispara_rollback_automatico
t "10 fallo de reinicio frontend -> aviso explícito, no oculto"              test_fallo_reinicio_frontend_tratado_igual
t "11 fallo de healthcheck -> rollback automático"                           test_fallo_healthcheck_dispara_rollback
t "12 rollback automático exitoso"                                           test_rollback_automatico_exitoso
t "13 rollback automático fallido -> error explícito"                        test_rollback_automatico_fallido_error_explicito
t "14 señal de interrupción tras conmutar -> aviso + current ya conmutado"    test_senal_interrupcion_controlable
t "15 segundo intento tras recuperación consistente -> idempotente"          test_segundo_intento_tras_recuperacion_consistente
t "16 rollback manual hacia release anterior"                                 test_rollback_manual_hacia_release_anterior
t "17 sin cambios sobre releases históricos"                                  test_sin_cambios_sobre_releases_historicos
t "18 ninguna operación nombra TVC/ETL"                                       test_sin_operaciones_sobre_tvc_etl
t "19 idempotencia sin unidades instaladas (primera activación)"             test_idempotencia_sin_unidades_instaladas
t "20 regresión: activación simple sigue funcionando"                        test_regresion_activacion_simple_sigue_funcionando
t "21 señal INT antes de conmutar -> current intacto, sin current.tmp"       test_int_antes_de_conmutar_current_intacto
t "22 fallo de conmutación primaria -> error explícito, current intacto"     test_fallo_conmutacion_symlink_primario
t "23 fallo de conmutación durante el rollback automático -> error explícito" test_fallo_conmutacion_durante_rollback_automatico
t "24 dos señales rápidas -> sin trap reentrante, a lo sumo un AVISO"        test_sin_trap_reentrante_con_senales_dobles
t "25 señal durante restart bloqueante -> diferida, documentada y verificada" test_senal_durante_restart_bloqueante_se_difiere_documentado
t "26 activación individual -> libera el candado tras el éxito"              test_activacion_individual_libera_candado_tras_exito
t "27 reversión individual -> libera el candado tras el éxito"               test_reversion_individual_libera_candado_tras_exito
t "28 dos activaciones simultáneas al mismo commit -> solo una gana"         test_dos_activaciones_simultaneas_al_mismo_commit_solo_una_gana
t "29 dos reversiones simultáneas -> solo una gana"                          test_dos_reversiones_simultaneas_solo_una_gana
t "30 rollback concurrente con activación en curso -> rechazado"             test_rollback_concurrente_con_activacion_en_curso_rechazado_durante_healthcheck
t "31 activación concurrente con reversión en curso -> rechazada"            test_activacion_concurrente_con_reversion_en_curso_rechazada_durante_healthcheck
t "32 fallo de prevalidación -> candado liberado igual"                      test_candado_se_libera_tras_fallo_de_prevalidacion
t "33 señal TERM capturada -> candado liberado"                              test_candado_se_libera_tras_senal_term_capturada
t "34 SIGKILL sin limpieza posible -> candado liberado por el kernel"        test_candado_se_libera_tras_sigkill_sin_oportunidad_de_limpieza
t "35 rollback automático completo -> sin residuo de candado"                test_candado_sin_residuo_tras_rollback_automatico_completo
t "36 archivo de candado persiste en disco (éxito y fallo)"                   test_archivo_de_candado_persiste_en_disco_tras_exito_y_tras_fallo
t "37 candado rechaza enlace simbólico en su lugar"                          test_acquire_activate_lock_rechaza_symlink_en_lugar_del_candado
t "38 archivo de candado queda con permisos 600"                             test_archivo_de_candado_queda_con_permisos_600
t "39 adquirir el candado no usa sudo"                                        test_adquisicion_del_candado_no_usa_sudo
t "40 rollback automático interno no se autobloquea (sin deadlock)"         test_rollback_automatico_dentro_de_activate_no_se_autobloquea_con_su_propio_candado
t "41 hijo de systemctl no hereda el descriptor del candado (vía /proc)"     test_hijo_de_systemctl_no_hereda_el_descriptor_del_candado
t "42 prevalidación fallida libera el candado para el siguiente intento"    test_prevalidacion_fallida_libera_candado_para_el_siguiente_intento
t "43 candado se recicla entre ejecuciones independientes consecutivas"      test_candado_se_recicla_correctamente_entre_ejecuciones_independientes_consecutivas
t "44 archivo de candado vive en SCRIPT_DIR, nunca en APP_DIR"               test_archivo_de_candado_vive_en_script_dir_no_en_app_dir
t "45 rollback_systemd no toca el candado compartido"                       test_rollback_systemd_no_toca_el_candado

t "46 migrate-release: corre como el usuario de servicio, desde el release, con su venv; current intacto" test_migrate_release_corre_como_servicio_desde_el_release_con_su_venv
t "47 migrate-release: sin CONFIRM o sin AUTHORIZED_COMMIT exacto -> no ejecuta nada"       test_migrate_release_sin_confirmacion_o_autorizacion_no_ejecuta_nada
t "48 migrate-release: historial divergente -> se detiene sin aplicar"                      test_migrate_release_historial_divergente_se_detiene_sin_aplicar
t "49 migrate-release: fallo al aplicar -> no verifica, no activa, current intacto"         test_migrate_release_fallo_al_aplicar_no_activa_ni_verifica
t "50 check-release: solo lectura (--status), sin CONFIRM"                                  test_check_release_es_de_solo_lectura_y_no_pide_confirmacion
t "51 activate comprueba DESTINO y recuperación explícita (no current)"                                   test_activate_comprueba_el_release_destino_no_current
t "52 activate rechaza un destino con esquema insuficiente sin tocar current"               test_activate_rechaza_release_destino_con_esquema_insuficiente_sin_tocar_current

t "53 current incompatible sin recovery explícito -> no conmuta" test_activate_rechaza_current_incompatible_sin_recovery_explicita
t "54 healthcheck falla -> solo recovery explícito compatible" test_activate_healthcheck_fallido_restaura_exclusivamente_recovery_explicita
t "55 recovery cambia a esquema incompatible -> bloqueado" test_activate_revalida_schema_recovery_al_fallar_healthcheck
t "56 D2 no autoriza -> current intacto" test_activate_d2_bloqueado_no_conmuta

echo
echo "Resumen: $PASS PASS, $FAILED FAIL."
[ "$FAILED" -eq 0 ] && [ "$PASS" -eq 56 ]
