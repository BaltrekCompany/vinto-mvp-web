#!/usr/bin/env bash
# E2-D2-B2-OPS: isolated REAL Bash tests for the release-aware gate.
# No database, systemd, root/sudo permissions or VPS access. The gate's
# external database CLI is mocked, not its shell decision/ordering.
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ROOT="$(mktemp -d)"
trap 'rm -rf "$ROOT"' EXIT
export MVP_APP_DIR="$ROOT"
export MVP_SERVICE_USER="fake-vinto-service"
source "$SCRIPT_DIR/lib_common.sh"

LEGACY="$ROOT/releases/legacy"
NEW="$ROOT/releases/new"
mkdir -p "$LEGACY/backend/app" "$LEGACY/backend/.venv/bin" \
  "$NEW/backend/app/work_orders" "$NEW/backend/.venv/bin" \
  "$NEW/backend/migrations" "$ROOT/shared"
printf '#!/bin/sh\nexit 0\n' > "$LEGACY/backend/.venv/bin/python"
printf '#!/bin/sh\nexit 0\n' > "$NEW/backend/.venv/bin/python"
chmod 700 "$LEGACY/backend/.venv/bin/python" "$NEW/backend/.venv/bin/python"
: > "$NEW/backend/app/work_orders/handoff_rollout_cli.py"
: > "$NEW/backend/migrations/0019_work_order_line_reprogram_handoff.sql"
ln -s "$LEGACY" "$ROOT/current"
MOCK_RC=0
CALLS="$ROOT/gate-calls"
: > "$CALLS"

# Scope test overrides; shell function under test is never mocked.
assert_can_read_mvp_private_paths() { :; }
mvp_test() { test "$@"; }
mvp_readlink_f() { readlink -f "$1"; }
run_with_lock_fd_closed() {
  printf '%s\n' "$*" >> "$CALLS"
  return "$MOCK_RC"
}
mvp_env_value() {
  grep -E "^${2}=" "$1" | tail -n1 | cut -d= -f2-
}
sudo() {
  [ "$1" = "-u" ] || return 50
  shift 2
  "$@"
}

pass=0
assert_pass() {
  local name="$1"; shift
  if "$@" >/dev/null 2>&1; then
    pass=$((pass+1))
    printf 'PASS %s\n' "$name"
  else
    echo "FAIL $name" >&2
    exit 1
  fi
}
assert_fail() {
  local name="$1"; shift
  if "$@" >/dev/null 2>&1; then
    echo "FAIL $name (unexpected success)" >&2
    exit 1
  else
    pass=$((pass+1))
    printf 'PASS %s\n' "$name"
  fi
}

assert_pass "legacy-to-legacy probes DB without D2 CLI" d2_ops_gate rollback "$LEGACY"
grep -Fq "$ROOT/current/backend/.venv/bin/python -B -c" "$CALLS"
MOCK_RC=3
assert_fail "legacy DB unavailable fails closed" d2_ops_gate rollback "$LEGACY"
MOCK_RC=0
: > "$CALLS"
assert_fail "enable requires installed B2 runner" d2_ops_gate enable "$LEGACY"
assert_pass "first B2 activation uses prepared new release" d2_ops_gate activate "$NEW"
grep -Fq "$NEW/backend/.venv/bin/python -m app.work_orders.handoff_rollout_cli rollback" "$CALLS"
grep -Fq "PYTHONPATH=$NEW/backend" "$CALLS"

# Once B2 is current, it ALWAYS remains the gate, even when rolling back.
ln -sfn "$NEW" "$ROOT/current"
: > "$CALLS"
MOCK_RC=2
assert_fail "open handoff blocks rollback" d2_ops_gate rollback "$LEGACY"
assert_fail "open handoff blocks automatic activation fallback" d2_ops_gate activate "$LEGACY"
assert_fail "open handoff blocks manual flag disable" d2_ops_gate disable "$NEW"
[ "$(readlink -f "$ROOT/current")" = "$NEW" ] || exit 1
MOCK_RC=0
assert_pass "no handoffs allows preflight" d2_ops_gate disable "$NEW"
assert_pass "new release preflight allows enable" d2_ops_gate enable "$NEW"

# Env parser protection: do not roll back to a release that rejects the
# D2 flag in Pydantic, even when no handoffs exist.
printf 'WORK_ORDER_REPROGRAM_HANDOFF_ENABLED=true\n' > "$ROOT/shared/backend.env"
assert_fail "legacy target cannot parse D2 flag" d2_ops_gate rollback "$LEGACY"
: > "$LEGACY/backend/app/config.py"
assert_fail "legacy still lacks D2 flag field" d2_ops_gate rollback "$LEGACY"
printf 'WORK_ORDER_REPROGRAM_HANDOFF_ENABLED=\n' > "$ROOT/shared/backend.env"
assert_fail "empty D2 env key still breaks legacy Pydantic" d2_ops_gate rollback "$LEGACY"
printf 'WORK_ORDER_REPROGRAM_HANDOFF_ENABLED=true\n' > "$ROOT/shared/backend.env"
printf 'work_order_reprogram_handoff_enabled: bool = False\n' > "$LEGACY/backend/app/config.py"
assert_pass "compatible legacy target after no-open gate" d2_ops_gate rollback "$LEGACY"

# Rollback to a pre-B2 D2 writer is dangerous with the flag ON even when
# the current B2 preflight says there are no handoffs.
B1="$ROOT/releases/b1"
mkdir -p "$B1/backend/migrations" "$B1/backend/app"
: > "$B1/backend/migrations/0019_work_order_line_reprogram_handoff.sql"
printf 'work_order_reprogram_handoff_enabled: bool = False\n' > "$B1/backend/app/config.py"
assert_fail "flag ON rejects downgrade to B1-only writer" d2_ops_gate rollback "$B1"
printf 'WORK_ORDER_REPROGRAM_HANDOFF_ENABLED=false\n' > "$ROOT/shared/backend.env"
assert_pass "flag OFF and zero handoffs permits B1-only checkout" d2_ops_gate rollback "$B1"

# With migration 0019, missing preflight code must NEVER be mistaken for
# pre-D2 legacy. A DB connection failure must also block.
rm -f "$NEW/backend/app/work_orders/handoff_rollout_cli.py"
assert_fail "D2 writer without runner fails closed" d2_ops_gate enable "$NEW"
ln -sfn "$LEGACY" "$ROOT/current"
assert_fail "D2 writer on target without runner fails closed" d2_ops_gate activate "$NEW"

# Static ordering check: guard appears before every release symlink flip,
# including the automatic reversal on failed healthcheck.
python3 - "$SCRIPT_DIR" <<'PY'
from pathlib import Path
import sys
scripts=Path(sys.argv[1])
d=(scripts/"deploy.sh").read_text()
r=(scripts/"rollback.sh").read_text()
activate=d.split("phase_activate() {",1)[1].split("phase_postgres_up() {",1)[0]
manual=r.split("rollback_version() {",1)[1].split("rollback_postgres() {",1)[0]
assert activate.index("d2_ops_gate activate") < activate.index('ln -sfn "$release_dir"')
assert activate.index('d2_ops_gate rollback "$previous_target"') < activate.index('ln -sfn "$previous_target"')
assert manual.index('d2_ops_gate rollback "$release_dir"') < manual.index('ln -sfn "$release_dir"')
assert "d2-gate) phase_d2_gate" in d
lib=(scripts/"lib_common.sh").read_text()
start=lib.index("-B -c '")+len("-B -c '")
end=lib.index("' ; then",start)
compile(lib[start:end], "<d2-legacy-probe>", "exec")
print("PASS gate ordering and legacy probe Python syntax")
PY
pass=$((pass+1))
echo "D2_B2OPS_SHELL_TESTS=$pass PASS"


# RPROD-T02: execute the real activation/rollback functions with isolated
# filesystem + simulated DB/units/health. Never create systemd units or call
# actual sudo/systemctl here; the existing privileged sandbox suite covers locks.
(
  export CONFIRM=yes
  APP_DIR="$ROOT/compat"
  MVP_APP_DIR="$APP_DIR"
  SERVICE_USER="$MVP_SERVICE_USER"
  PRIMARY_SHA="1111111111111111111111111111111111111111"
  OLD_SHA="2222222222222222222222222222222222222222"
  REC_SHA="3333333333333333333333333333333333333333"
  PRIMARY="$APP_DIR/releases/$PRIMARY_SHA"
  OLD="$APP_DIR/releases/$OLD_SHA"
  REC="$APP_DIR/releases/$REC_SHA"
  for rel in "$PRIMARY" "$OLD" "$REC"; do
    mkdir -p "$rel/backend/.venv/bin" "$rel/dist/standalone"
    : > "$rel/backend/.venv/bin/uvicorn"
    chmod +x "$rel/backend/.venv/bin/uvicorn"
    : > "$rel/dist/standalone/server.js"
  done
  : > "$OLD/incompatible-schema"

  # Source only the functions under test, without invoking their entrypoints.
  eval "$(sed -n '/^require_full_sha() {/,/^}/p' "$SCRIPT_DIR/deploy.sh")"
  eval "$(sed -n '/^phase_activate() {/,/^}/p' "$SCRIPT_DIR/deploy.sh")"
  eval "$(sed -n '/^rollback_version() {/,/^}/p' "$SCRIPT_DIR/rollback.sh")"
  function [() {
    if [[ "$#" -eq 3 && "$1" == "-f" &&
      ( "$2" == "/etc/systemd/system/vinto-mvp-backend.service" ||
        "$2" == "/etc/systemd/system/vinto-mvp-frontend.service" ) ]]; then
      return 0
    fi
    builtin [ "$@"
  }
  assert_can_read_mvp_private_paths() { :; }
  assert_service_user_is_ours() { :; }
  assert_unit_is_ours() { :; }
  acquire_activate_lock() { :; }
  d2_ops_gate() { :; }
  assert_schema_migrated() {
    if [[ -f "$1/incompatible-schema" ]]; then
      echo "simulated schema mismatch: $1" >&2
      exit 1
    fi
  }
  sudo() {
    if [[ "$1" == "-u" ]]; then
      shift 2
      "$@"
    elif [[ "$1" == "systemctl" ]]; then
      printf '%s\n' "$*" >> "$ROOT/compat-systemctl"
    else
      return 1
    fi
  }
  run_with_lock_fd_closed() { "$@"; }
  sleep() { :; }
  HEALTH_MODE=ok
  mvp_healthcheck() {
    if [[ "$(readlink -f "$APP_DIR/current")" == "$PRIMARY" && "$HEALTH_MODE" != ok ]]; then
      if [[ "$HEALTH_MODE" == drift ]]; then : > "$REC/incompatible-schema"; fi
      return 1
    fi
    return 0
  }
  reset_current() {
    ln -sfn "$OLD" "$APP_DIR/current"
    rm -f "$REC/incompatible-schema" "$APP_DIR/.previous-release-path"
    : > "$ROOT/compat-systemctl"
  }

  reset_current
  if (phase_activate "$PRIMARY_SHA") >"$ROOT/compat.log" 2>&1; then
    echo "FAIL incompatible previous accepted" >&2; exit 1
  fi
  [[ "$(readlink -f "$APP_DIR/current")" == "$OLD" && ! -s "$ROOT/compat-systemctl" ]]
  echo "PASS migration cut rejects incompatible previous before switching"

  reset_current
  (phase_activate "$PRIMARY_SHA" "$REC_SHA")
  [[ "$(readlink -f "$APP_DIR/current")" == "$PRIMARY" ]]
  [[ "$(cat "$APP_DIR/.previous-release-path")" == "$REC" ]]
  echo "PASS healthy activation records explicit compatible recovery"

  reset_current
  HEALTH_MODE=fail
  if (phase_activate "$PRIMARY_SHA" "$REC_SHA") >"$ROOT/compat.log" 2>&1; then
    echo "FAIL failed activation returned success" >&2; exit 1
  fi
  [[ "$(readlink -f "$APP_DIR/current")" == "$REC" ]]
  grep -Fq "healthcheck de la versión anterior OK" "$ROOT/compat.log"
  [[ "$(wc -l < "$ROOT/compat-systemctl")" -eq 2 ]]
  echo "PASS failed healthcheck reverts only to explicit compatible release"

  reset_current
  HEALTH_MODE=drift
  if (phase_activate "$PRIMARY_SHA" "$REC_SHA") >"$ROOT/compat.log" 2>&1; then
    echo "FAIL failed activation returned success" >&2; exit 1
  fi
  [[ "$(readlink -f "$APP_DIR/current")" == "$PRIMARY" ]]
  grep -Fq "recuperación automática bloqueada por esquema incompatible" "$ROOT/compat.log"
  [[ "$(wc -l < "$ROOT/compat-systemctl")" -eq 1 ]]
  echo "PASS schema drift blocks automatic fallback"

  rm -f "$REC/incompatible-schema"
  HEALTH_MODE=ok
  if (rollback_version "$OLD_SHA") >"$ROOT/compat.log" 2>&1; then
    echo "FAIL incompatible manual rollback accepted" >&2; exit 1
  fi
  [[ "$(readlink -f "$APP_DIR/current")" == "$PRIMARY" ]]
  (rollback_version "$REC_SHA")
  [[ "$(readlink -f "$APP_DIR/current")" == "$REC" ]]
  echo "PASS manual rollback refuses incompatible schema and permits compatible SHA"
)
echo "RPROD_T02_COMPATIBLE_ACTIVATION=PASS"
