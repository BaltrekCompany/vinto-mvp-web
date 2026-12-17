"""RPB-01 PDF output, built from the same authorized read-only report model."""
from io import BytesIO
from decimal import Decimal
from xml.sax.saxutils import escape
from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER, TA_LEFT
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import SimpleDocTemplate, Table, TableStyle, Paragraph, Spacer, KeepTogether
from app.reports.bobinas_production_schemas import BobinasProductionReport

INK = colors.HexColor("#183c42")
BLACK = colors.HexColor("#272727")
LIGHT = colors.HexColor("#eeeeee")
GRID = colors.HexColor("#aab2b4")


def label(value):
    return escape(str(value))


def production_pdf(report: BobinasProductionReport) -> bytes:
    output = BytesIO()
    styles = getSampleStyleSheet()
    title = ParagraphStyle("rpb-title", parent=styles["Heading1"], textColor=BLACK, fontName="Helvetica-Bold", fontSize=14, leading=18, spaceAfter=9)
    body = ParagraphStyle("rpb-cell", parent=styles["Normal"], fontName="Helvetica", fontSize=7.1, leading=9, wordWrap="CJK")
    bold = ParagraphStyle("rpb-bold", parent=body, fontName="Helvetica-Bold")
    sub = ParagraphStyle("rpb-sub", parent=styles["Heading2"], fontSize=9, leading=12, spaceBefore=9, spaceAfter=4, textColor=INK)
    note = ParagraphStyle("rpb-note", parent=body, fontSize=7, textColor=INK, spaceBefore=4)
    document = SimpleDocTemplate(output, pagesize=(210 * mm, 297 * mm), leftMargin=12 * mm, rightMargin=12 * mm,
                                 topMargin=13 * mm, bottomMargin=15 * mm, title="Reporte de Produccion Bobinas")
    content = [Paragraph("VINTO | PRODUCCIÓN DIGITAL", bold), Spacer(1, 6),
               Paragraph("Reporte de Producción Bobinas", title)]
    day, month, year = report.operating_date.strftime("%d/%m/%Y").split("/")
    header = Table([[Paragraph("FECHA", bold), Paragraph("MÁQUINA", bold)],
                    [Paragraph(f"{day}/{month}/{year}", body), Paragraph(label(report.machine), body)]], colWidths=[92 * mm, 94 * mm], rowHeights=[8 * mm, 9 * mm])
    header.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, 0), LIGHT), ("BOX", (0, 0), (-1, -1), 0.5, GRID),
                                ("INNERGRID", (0, 0), (-1, -1), 0.3, GRID), ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                                ("LEFTPADDING", (0, 0), (-1, -1), 7)]))
    content.extend([header, Spacer(1, 9), Paragraph(f"{label(report.machine)} · {len(report.shifts)} TURNO(S) CON REGISTROS", sub)])

    def section_table(headers, rows, widths):
        cells = [[Paragraph(label(x), bold) for x in headers]]
        cells.extend([[Paragraph(label(value), body) for value in row] for row in rows])
        table = Table(cells, colWidths=widths, repeatRows=1, hAlign="LEFT")
        table.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), BLACK), ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
            ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"), ("GRID", (0, 0), (-1, -1), .3, GRID),
            ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, LIGHT]), ("TOPPADDING", (0, 0), (-1, -1), 5),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 5), ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ]))
        # Header text must itself be white; table style TEXTCOLOR does not recolor Paragraph.
        cells[0] = [Paragraph(label(x), ParagraphStyle("rpb-head", parent=bold, textColor=colors.white)) for x in headers]
        table._cellvalues[0] = cells[0]
        return table

    if not report.shifts:
        content.append(Paragraph("Sin capturas de producción o fibra registradas en los turnos de esta fecha.", note))
    for shift in report.shifts:
        content.append(Paragraph("TURNO " + label(shift.shift_name).upper(), sub))
        content.append(Paragraph("PRODUCCIÓN", bold))
        prod_rows = [[r.article_code, r.product, str(r.bobbins), r.weight_kg + " kg",
                      "No disponible" if r.metraje_total is None else r.metraje_total + " m"] for r in shift.production]
        content.append(section_table(["Código", "Producto", "Total bobinas", "Peso total", "Metraje total"],
                                     prod_rows or [["—", "Sin registros", "—", "—", "—"]],
                                     [22 * mm, 68 * mm, 29 * mm, 31 * mm, 36 * mm]))
        content.append(Spacer(1, 7))
        content.append(Paragraph("MATERIA PRIMA E INSUMOS · FIBRA", bold))
        fiber_rows = [[r.code, r.material, r.weight_kg + " kg"] for r in shift.fiber]
        content.append(section_table(["Código", "Producto / Material", "Cantidad total UM"],
                                     fiber_rows or [["—", "Sin registros", "—"]],
                                     [27 * mm, 112 * mm, 47 * mm]))
        if shift.recipe_materials:
            content.append(Paragraph("MATERIA PRIMA E INSUMOS · CONSUMO REGISTRADO P1-32", bold))
            for product_code in sorted({r.product_code for r in shift.recipe_materials}):
                group = [r for r in shift.recipe_materials if r.product_code == product_code]
                content.append(Paragraph(f"{label(product_code)} - {label(group[0].product)}", note))
                content.append(section_table(["Código", "Insumo", "Cantidad total UM"], [
                    [r.code, r.material, r.quantity + " " + r.unit] for r in group],
                    [27 * mm, 112 * mm, 47 * mm]))
            content.append(Spacer(1, 6))
        content.append(Spacer(1, 8))

    if report.chemicals_daily:
        content.append(Paragraph("CONSUMO DE QUÍMICOS · TOTAL DIARIO POR MÁQUINA", sub))
        content.append(Paragraph("El formulario P1-31 registra un consumo diario. No se atribuye a turnos ni productos.", note))
        content.append(section_table(["Código", "Insumo químico", "Cantidad total UM"], [
            [r.code, r.material, r.weight_kg + " kg"] for r in report.chemicals_daily],
            [27 * mm, 112 * mm, 47 * mm]))
    for message in report.notes:
        content.append(Paragraph("Nota: " + label(message), note))

    def footer(canvas, doc):
        canvas.saveState()
        canvas.setStrokeColor(GRID)
        canvas.line(12 * mm, 12 * mm, 198 * mm, 12 * mm)
        canvas.setFont("Helvetica", 7)
        canvas.drawString(12 * mm, 8 * mm, "Fuente: capturas centrales VINTO · fecha operativa")
        canvas.drawRightString(198 * mm, 8 * mm, "Página " + str(doc.page))
        canvas.restoreState()

    document.build(content, onFirstPage=footer, onLaterPages=footer)
    return output.getvalue()
