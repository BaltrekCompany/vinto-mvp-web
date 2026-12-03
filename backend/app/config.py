from pathlib import Path
from typing import Literal

from pydantic import Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=BACKEND_DIR / ".env",
        env_file_encoding="utf-8",
        extra="forbid",
        hide_input_in_errors=True,
    )

    app_name: str = "VINTO API"
    app_env: str = "local"
    cors_origins: list[str] = ["http://127.0.0.1:8787"]
    database_url: SecretStr | None = None
    test_database_url: SecretStr | None = None
    # Identidades opcionales de CLOUD-01B-2 (modelo de privilegios mínimos). Si una no está configurada,
    # migrate.py / import_reference.py / ephemeral_db.py siguen usando database_url/test_database_url,
    # igual que antes de este cambio: no hay ruptura de compatibilidad para quien no las defina.
    migrator_database_url: SecretStr | None = None
    migrator_test_database_url: SecretStr | None = None
    reference_database_url: SecretStr | None = None
    reference_test_database_url: SecretStr | None = None
    test_admin_database_url: SecretStr | None = None
    # MF-13-01D.3B.2: conexión del rol de IDENTIDAD (login, logout, administración de usuarios y concesiones, CLI). OPCIONAL: ausente o vacía = comportamiento anterior
    # (esas rutas usan database_url). Presente = esas rutas usan SOLO esta URL y, si falla, no hay retroceso silencioso a database_url (ver app/database.py).
    identity_database_url: SecretStr | None = None
    identity_test_database_url: SecretStr | None = None
    # PG54-04: señal explícita de endurecimiento, NUNCA "hardened" por defecto (no se activa en este PR).
    # "legacy" (por defecto): comportamiento actual, con fallback silencioso a database_url/test_database_url
    # cuando una URL de identidad específica no está configurada — igual que antes de CLOUD-01B-2.
    # "hardened": cada operación exige su propia URL de identidad; si falta, falla de inmediato (nunca cae
    # de vuelta a database_url/test_database_url) y las operaciones de aprovisionamiento de pruebas
    # efímeras (app/ephemeral_db.py) se niegan a ejecutarse fuera de app_env en {"local","test","qa","ci"}.
    pg_privilege_mode: Literal["legacy", "hardened"] = "legacy"
    db_connect_timeout: int = Field(default=3, ge=1, le=30)
    db_statement_timeout_ms: int = Field(default=2000, ge=1, le=30000)
    auth_max_failed_attempts: int = Field(default=5, ge=1, le=20)
    auth_lockout_minutes: int = Field(default=15, ge=1, le=1440)
    auth_session_hours: int = Field(default=12, ge=1, le=72)
    auth_cookie_name: str = Field(default="vinto_session", pattern=r"^[A-Za-z0-9_-]{1,64}$")
    # MF-13-01D.2A: modo de la autorización efectiva (app/authz) SOLO para POST /api/captures. Configuración exclusiva del servidor (variable de entorno
    # AUTHZ_CENTRAL_CAPTURES_MODE); el cliente HTTP no puede cambiarla y no existe un interruptor global: cada operación tendrá el suyo.
    #   off      comportamiento anterior, sin tocar el motor (valor inicial)
    #   observe  evalúa y registra la decisión sin cambiar datos ni respuesta
    #   enforce  exige la autorización efectiva: 403/404 si se deniega, 503 si no se puede decidir
    # Un valor no reconocido impide arrancar (falla cerrado, nunca "off" silencioso).
    authz_central_captures_mode: Literal["off", "observe", "enforce"] = "off"
    # MF-13-01D.2B: ídem para POST /api/bobbins (F3, Operation.BOBBIN_PRODUCTION). Configuración INDEPENDIENTE: ninguna activa la otra. Variable AUTHZ_BOBBIN_PRODUCTION_MODE.
    authz_bobbin_production_mode: Literal["off", "observe", "enforce"] = "off"
    # MF-13-01D.2C.1: ídem para POST /api/quality/bobbins/{id}/captures (Calidad por bobina, Operation.QUALITY_BOBBIN_CAPTURE). Independiente de las otras dos. Variable AUTHZ_QUALITY_BOBBIN_CAPTURES_MODE.
    authz_quality_bobbin_captures_mode: Literal["off", "observe", "enforce"] = "off"
    # MF-13-01D.2C.2: ídem para POST /api/quality/machines/{machine_code}/captures (Calidad por máquina, Operation.QUALITY_MACHINE_CAPTURE). Independiente de las otras tres. Variable AUTHZ_QUALITY_MACHINE_CAPTURES_MODE.
    authz_quality_machine_captures_mode: Literal["off", "observe", "enforce"] = "off"

    # VINTO Calidad Offline: emisión de ámbitos CAPTURE firmados, SIEMPRE apagada
    # hasta registrar el dispositivo y validar las rutas operativas completas.
    offline_quality_capture_enabled: bool = False
    # Clave privada Ed25519 en formato hexadecimal de 32 bytes. Se configura
    # exclusivamente en el servidor; nunca se registra ni sale en la API.
    offline_quality_signing_seed_hex: SecretStr | None = None
    # FOFF-02B.2: enroll de dispositivo de Operación, independiente de Calidad.
    # OFF por defecto. No concede CAPTURE offline ni firma ámbitos.
    offline_production_enrollment_enabled: bool = False
    # FOFF-02B.4: firma de SOLO PREPARACION, distinta de CAPTURE Calidad.
    # Ningun receptor acepta esta firma para registrar capturas.
    offline_conversion_preparation_enabled: bool = False
    offline_rebobinado_preparation_enabled: bool = False
    offline_rebobinado_capture_enabled: bool = False
    # FOFF-07, disabled until signed Bobinas contracts and PG17 migration are validated.
    offline_bobinas_preparation_enabled: bool = False
    offline_bobinas_capture_enabled: bool = False
    # FOFF-03: operational write OFF until migration, CI and mobile QA PASS.
    offline_conversion_capture_enabled: bool = False
    offline_conversion_capture_signing_seed_hex: SecretStr | None = None
    offline_conversion_preparation_signing_seed_hex: SecretStr | None = None

    # MF-13-03B PR2: compuerta de servidor para crear/publicar OT con líneas en una máquina distinta de la de cabecera. Variable
    # WORK_ORDERS_MULTI_MACHINE_ENABLED; el cliente HTTP no puede cambiarla. Apagada por defecto: una solicitud multimáquina se RECHAZA
    # (nunca se convierte en silencio a la máquina de cabecera). Depende de PR3 (índice/activación por línea), PR4 (activación masiva) y
    # PR5 (listados filtrados por máquina autorizada); no activar antes en ningún entorno real. Ver docs/MF-13-03B-PR2-ot-multimaquina.md.
    work_orders_multi_machine_enabled: bool = False

    # E1-03: logical execution state separate from shift assignment. Must stay OFF until
    # E1-04 capture enforcement and E1-05/06 UI are integrated and validated.
    # Environment: WORK_ORDER_LINE_EXECUTION_ENABLED, never user-controlled.
    work_order_line_execution_enabled: bool = False

    # E2-D1: authorizes only a never-assigned/unexecuted line in an in_progress OT.
    # Strictly OFF by default. Independent from E1 and E2-B1 flags.
    work_order_reprogram_unassigned_in_progress_enabled: bool = False

    # E2-D2-B0: READ-ONLY reservation guards. No API can create a handoff in B0.
    # Off by default and independent of E1 / D1. Never enable in production
    # until B1 transaction writer, F3/F6 concurrency QA and functional approval.
    work_order_reprogram_handoff_enabled: bool = False

    # MF-13-03B PR5: visibilidad de LECTURA por máquina para perfiles que no gestionan (asignaciones, OT, capturas centrales; ver app/authz/visibility.py). Variable
    # AUTHZ_ASSIGNMENT_READS_MODE. off = alcance por sector (comportamiento anterior); observe = registra lo que se ocultaría sin cambiar la respuesta; enforce = filtra por
    # máquinas autorizadas. Con la compuerta multimáquina encendida las rutas históricas ya filtran, sea cual sea este modo. El contrato nuevo (`/active-lines`,
    # `/operational-lines`) filtra siempre. enforce NO está autorizado en producción en este PR.
    authz_assignment_reads_mode: Literal["off", "observe", "enforce"] = "off"

    @field_validator("authz_central_captures_mode", "authz_bobbin_production_mode", "authz_quality_bobbin_captures_mode", "authz_quality_machine_captures_mode", "authz_assignment_reads_mode", mode="before")
    @classmethod
    def _normalize_authz_mode(cls, value):
        return value.strip().lower() if isinstance(value, str) else value


settings = Settings()
