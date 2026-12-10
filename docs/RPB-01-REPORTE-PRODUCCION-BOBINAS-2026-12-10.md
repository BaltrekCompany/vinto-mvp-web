# RPB-01 — Reporte de Producción de Bobinas

Fecha: 10/12/2026. PR #288 (borrador), rama `feature/rpb01-reporte-produccion-bobinas-20261210`, base PR #287. Estado: desarrollo en GitHub, sin despliegue.

## Alcance aprobado
- En **Bobinas → Seguimiento**, quitar únicamente paneles visuales `Genealogía y calidad` y `Otros reportes`, conservando todas las funciones/estructuras internas existentes.
- Ampliar panel `Reportes` y mantener `Tubetes utilizados` sin cambios de lógica.
- Añadir `Producción de Bobinas` con `Abrir reporte`, filtros **fecha operativa y máquina** (MP1/MP3), `Buscar`, vista de registros y `Descargar PDF`.
- Los turnos se detectan de los registros existentes. Si solo hay uno, mostrar uno; si hay dos, mostrar dos; no exigir turno ni fabricar turnos vacíos.
- Reporte PDF con estructura fecha → máquina → turno → producto → producción → fibra; químicos diarios en anexo diferenciado por limitación del contrato real.

## Contratos verificados y restricciones de integridad
- P1-03 / `vinto_txn.bobbin`: producción, código y nombre del producto del artículo asociado a la bobina, peso, metraje cuando exista en `capture_detail`. No sumar filas de `capture_detail` sin agrupar por `capture_id`.
- P1-04 v2: cada consumo contiene `material`, `cantidad_um`, `peso_unitario_real`. **Subtotal no persistido**: multiplicar exactamente cantidad × peso unitario (Decimal). P1-04 v1 no trae esos campos y no debe reinterpretarse. **No almacena un código de material**, así que un código no puede inventarse; imprimir guion y nombre. No hay enlace persistido de cada consumo con un producto/bobina, solo contexto de asignación/turno.
- P1-31: `codigo_de_insumo`, `insumo_quimico`, `consumo_dia_mp1_kg`, `consumo_dia_mp3_kg` son datos diarios. No hay regla verificada que permita asignarlos a un turno o producto. Mostrar un **anexo de consumo diario por máquina**, sin repartir cifras artificialmente.
- Separar tres consultas SQL y aplicar cada filtro desde backend: fecha operativa central, máquina, sector BOBINAS, estados submitted/closed, OT no retirada. **Nunca** unir las tres tablas de capturas entre sí como múltiples filas independientes.
- `report.read` y concesión BOBINAS son obligatorios en backend. Respuestas privadas sin caché. No introducir permisos nuevos, migraciones, flags ni escrituras.

## Implementación
- Backend: `backend/app/reports/bobinas_production_schemas.py`, `bobinas_production_service.py`, `bobinas_production_pdf.py`; GET `/api/reports/bobinas-production?date=YYYY-MM-DD&machine=MP1|MP3` y GET `/api/reports/bobinas-production/pdf`.
- Frontend: `components/vinto/bobinas-production-report.tsx`, `lib/vinto/bobinas-production-report*.ts`, montaje en el panel `components/vinto/tubetes-report.tsx`, limpieza visual en `app/page.tsx`.
- Validación: `backend/tests/test_rpb01_bobinas_report.py`, `scripts/rpb01-bobinas-report-ui.test.mjs`, `.github/workflows/rpb01-bobinas-report.yml`.
- No cambia backend de capturas, calidad, offline, rebobinado, tubetes ni reportes anteriores. Sin nuevo esquema SQL.

## QA y despliegue: pendientes
1. Verificar GitHub Actions del **HEAD exacto** de PR #288, arreglar fallos en el mismo PR y comprobar PDF generado con data sintética; validar acceso Jefatura/Supervisión y denegación Operación, Calidad, DATA_BALTREK en CI integrados.
2. Corroborar en base de datos de QA o solo lectura la disponibilidad real de P1-31 y P1-04 v2, calidad de códigos y consumos sin inventar datos. La extracción no debe perder registros históricos por filtro equivocado de forma silenciosa.
3. Confirmar que en navegador el panel único incluye ambos accesos y que el PDF respeta la plantilla, saltos de página y los turnos reales. Sin revisión funcional, no afirmar QA PASS.
4. Seguir el documento canónico `docs/METODOLOGIA-DE-TRABAJO.md`: CI PASS → workflow habitual E2-D2 → usuario descarga ZIP y transfiere con PowerShell → Claude Code verifica y despliega → QA.
5. PR apilado sobre #287, **no mezclar arbitrariamente con main**: comprobar base real y ancestría antes de crear artefacto o desplegar.

Estado inicial: código publicado como borrador, CI por verificar, **NO DEPLOY**.
