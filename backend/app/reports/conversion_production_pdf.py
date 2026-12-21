"""RPROD-03B: PDF from the same consolidated authoritatively scoped model as JSON."""
from io import BytesIO
from xml.sax.saxutils import escape
from reportlab.lib import colors
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import SimpleDocTemplate, Table, TableStyle, Paragraph, Spacer, KeepTogether
from app.reports.conversion_production_schemas import ConversionProductionReport

BLACK = colors.HexColor("#272727")
LIGHT = colors.HexColor("#eeeeee")
GRID = colors.HexColor("#aab2b4")
INK = colors.HexColor("#183c42")


def conversion_pdf(report: ConversionProductionReport) -> bytes:
    output = BytesIO()
    styles = getSampleStyleSheet()
    body = ParagraphStyle("rprod-body", parent=styles["Normal"], fontName="Helvetica", fontSize=8, leading=10, wordWrap="CJK")
    bold = ParagraphStyle("rprod-bold", parent=body, fontName="Helvetica-Bold")
    white = ParagraphStyle("rprod-white", parent=bold, textColor=colors.white)
    title = ParagraphStyle("rprod-title", parent=styles["Heading1"], fontName="Helvetica-Bold", fontSize=15, leading=18, spaceAfter=9, textColor=BLACK)
    note = ParagraphStyle("rprod-note", parent=body, fontSize=7.5, textColor=INK, spaceBefore=4)
    doc = SimpleDocTemplate(output, pagesize=(210 * mm, 297 * mm), leftMargin=12 * mm, rightMargin=12 * mm,
                            topMargin=13 * mm, bottomMargin=15 * mm, title="Reporte de Producción Conversión")
    def p(value, style=body):
        return Paragraph(escape(str(value)), style)
    def table(headers, rows, widths, header_bg=BLACK):
        head_style = white if header_bg == BLACK else bold
        t = Table([[p(value, head_style) for value in headers]] + [[p(value) for value in row] for row in rows],
                  colWidths=[w * mm for w in widths], repeatRows=1, hAlign="LEFT")
        t.setStyle(TableStyle([("BACKGROUND",(0,0),(-1,0),header_bg),("GRID",(0,0),(-1,-1),0.3,GRID),
                               ("ROWBACKGROUNDS",(0,1),(-1,-1),[colors.white,LIGHT]),
                               ("VALIGN",(0,0),(-1,-1),"TOP"),("TOPPADDING",(0,0),(-1,-1),5),
                               ("BOTTOMPADDING",(0,0),(-1,-1),5)]))
        return t
    def bar(text, dark=False):
        t = Table([[p(text, white if dark else bold)]], colWidths=[186 * mm], hAlign="LEFT")
        t.setStyle(TableStyle([("BACKGROUND",(0,0),(-1,-1),BLACK if dark else LIGHT),
                               ("BOX",(0,0),(-1,-1),.4,GRID),("TOPPADDING",(0,0),(-1,-1),7),
                               ("BOTTOMPADDING",(0,0),(-1,-1),7)]))
        return t
    content = [p("VINTO | PRODUCCIÓN DIGITAL",bold), Spacer(1,6),
               p("Reporte de Producción Conversión",title),
               p("Consolidado por máquina, turno y producto para carga en Expertus",note), Spacer(1,6),
               table(["FECHA","MÁQUINA"],[[report.operating_date.strftime("%d/%m/%Y"),report.machine]],[93,93],LIGHT),
               Spacer(1,8), bar(f"{report.machine} · {len(report.shifts)} TURNO(S)", True)]
    if not report.shifts:
        content.append(p("Sin registros confirmados para la fecha y máquina seleccionadas.", note))
    for shift in report.shifts:
        content.append(Spacer(1,8))
        content.append(bar("TURNO " + shift.shift_name.upper()))
        for product in shift.products:
            total = product.production
            # Keep the product title and production table together. The material
            # table can flow independently if a product crosses a page break.
            def amount(value, unit=""):
                return "No disponible" if value is None else str(value) + (" " + unit if unit else "")
            content.append(KeepTogether([
                Spacer(1,7), bar((product.article_code + " - " if product.article_code else "") + product.product),
                p("PRODUCCIÓN" + (" (PARCIAL)" if total.incomplete else ""),bold),
                table(["Código","Producto","Total pallets","Total jabas","Peso total"],
                    [[product.article_code or "—",product.product,amount(total.pallets),
                      amount(total.jabas),amount(total.weight_kg,"kg")]], [25,70,28,28,35]),
            ]))
            rows = [[r.code, r.material, amount(r.quantity,r.unit)] for r in product.materials]
            reason_labels = {
                "missing_link":"Pendiente de vinculación", "unit_mismatch":"UM distinta del maestro",
                "missing_quantity":"Cantidad no disponible", "negative_consumption":"Consumo negativo",
                "legacy_contract":"Pendiente de vinculación (histórico)", "missing_product":"Pendiente de vinculación (sin producto)",
            }
            rows.extend([[r.code or "Pendiente de vinculación",
                          r.material + " · " + reason_labels[r.reason],
                          amount(r.quantity,r.unit or "")] for r in product.pending_materials])
            rows.extend([["TOTAL LISTO PARA EXPERTUS",t.unit,amount(t.quantity,t.unit)]
                         for t in product.expertus_material_totals])
            if not product.expertus_material_totals:
                rows.append(["TOTAL LISTO PARA EXPERTUS","Sin consumo vinculado","—"])
            content.append(Spacer(1,5))
            content.append(p("MATERIA PRIMA E INSUMOS",bold))
            content.append(table(["Código","Producto","Cantidad total UM"],rows,[43,96,47]))
            for msg in product.notes:
                content.append(p(msg,note))
    for msg in report.notes:
        content.append(p("Nota: "+msg,note))
    def footer(canvas, document):
        canvas.saveState()
        canvas.setStrokeColor(GRID)
        canvas.line(12*mm,12*mm,198*mm,12*mm)
        canvas.setFont("Helvetica",7)
        canvas.drawString(12*mm,8*mm,"Fuente: capturas centrales VINTO · P1-11 / P1-12 / P1-13 · fecha operativa")
        canvas.drawRightString(198*mm,8*mm,"Página "+str(document.page))
        canvas.restoreState()
    doc.build(content,onFirstPage=footer,onLaterPages=footer)
    return output.getvalue()
