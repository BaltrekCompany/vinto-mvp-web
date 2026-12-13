"""Render the final RBE snapshot without reading any source data."""
from datetime import datetime
from functools import lru_cache
from io import BytesIO
from zoneinfo import ZoneInfo

from pypdf import PdfReader
from reportlab.lib.pagesizes import A4
from reportlab.pdfbase.pdfmetrics import getFont, registerFont
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen.canvas import Canvas

MAX_PDF_BYTES = 25 * 1024 * 1024
TITLE = "Reporte de Bobinas Refiladas para Exportación"
FONT = "RBE-Vera"
BOLD = "RBE-Vera-Bold"
MARGIN = 22
BOTTOM = 32
WIDTH, HEIGHT = A4
COLUMNS = ("N.º", "Bobina madre", "Cría A", "Cría B", "Cría C", "Cría D", "Cría E",
           "Diámetro", "Cortes", "Tubete", "Ayudante", "Operador original")
WIDTHS = tuple((WIDTH - 2 * MARGIN) * percent / 100
               for percent in (6, 12, 7, 7, 7, 7, 7, 8, 6, 9, 10, 14))


class PDFTooLarge(ValueError):
    pass


class PDFLayoutError(ValueError):
    pass


class _LimitedBuffer(BytesIO):
    def write(self, data):
        if self.tell() + len(data) > MAX_PDF_BYTES:
            raise PDFTooLarge("El PDF supera el límite técnico de 25 MiB")
        return super().write(data)


@lru_cache(maxsize=1)
def _register_fonts():
    registerFont(TTFont(FONT, "Vera.ttf"))
    registerFont(TTFont(BOLD, "VeraBd.ttf"))


def _lines(value, width, size, font):
    value = "" if value is None else str(value)
    cmap = getFont(font).face.charToGlyph
    if any(ord(char) not in cmap for char in value if char not in "\r\n\t"):
        raise PDFLayoutError("Un campo contiene caracteres que la fuente del PDF no admite")
    # Paragraph breaks and long unbroken source identifiers must survive wrapping.
    lines = []
    for paragraph in value.replace("\r\n", "\n").replace("\r", "\n").expandtabs(4).split("\n"):
        current, measured = "", 0
        for word in paragraph.split(" "):
            segment = (" " if current else "") + word
            segment_width = getFont(font).stringWidth(segment, size)
            if current and measured + segment_width > width:
                lines.append(current)
                current, measured = "", 0
                segment = word
            for part in (segment,) if segment_width <= width else segment:
                part_width = getFont(font).stringWidth(part, size)
                if measured + part_width > width:
                    lines.append(current)
                    current, measured = "", 0
                current += part
                measured += part_width
        lines.append(current)
    return lines


def _row(values, widths, size=8, font=FONT, min_height=24):
    cells = [_lines(value, width - 6, size, font) for value, width in zip(values, widths, strict=True)]
    return cells, max(min_height, 6 + max(map(len, cells)) * (size + 2))


def _draw_row(canvas, top, row, widths, size=8, font=FONT, *, dark=False, centered=False, shade=False):
    cells, height = row
    x = MARGIN
    canvas.setFont(font, size)
    for width, lines in zip(widths, cells, strict=True):
        canvas.setFillColorRGB(*( (0.16, 0.16, 0.16) if dark else (0.94, 0.94, 0.94) if shade else (1, 1, 1)))
        canvas.rect(x, top - height, width, height, fill=1, stroke=1)
        canvas.setFillColorRGB(*( (1, 1, 1) if dark else (0, 0, 0)))
        text_top = top - (height - len(lines) * (size + 2)) / 2 - size
        for index, line in enumerate(lines):
            y = text_top - index * (size + 2)
            if centered:
                canvas.drawCentredString(x + width / 2, y, line)
            else:
                canvas.drawString(x + 3, y, line)
        x += width
    canvas.setFillColorRGB(0, 0, 0)
    return top - height


def _package_row(package):
    children = {child["slot"]: f'{child["position"]}\n{child["weight_kg"]}'
                for child in package["children"]}
    return _row((package["package_number"], package["mother_label"],
                 *(children.get(slot) for slot in "ABCDE"),
                 package["diameter"], package["cuts"], package["tubete"],
                 package["helper"], package["operator"]), WIDTHS)


def render_pdf(snapshot: dict) -> tuple[bytes, int]:
    _register_fonts()
    zone = ZoneInfo("America/La_Paz")
    date = datetime.fromisoformat(snapshot["generated_at"]).astimezone(zone)
    product = snapshot["article_code"]
    if snapshot["article_description"]:
        product += f' - {snapshot["article_description"]}'
    header_widths = ((WIDTH - 2 * MARGIN) / 2,) * 2
    header_rows = [
        _row(pair, header_widths, size=9, min_height=18)
        for pair in (
            (f'Máquina: {snapshot["machine_name"]}', f'Fecha: {date:%d/%m/%Y %H:%M}'),
            (f'Camión: {snapshot["truck_number"]}', f'Orden: {snapshot["order_number"]}'),
            (f'Producto: {product}', f'Formato: {snapshot["format"]}'),
            (f'PV: {snapshot["pv_reference"]}', f'Destino: {snapshot["destination"]}'),
        )
    ]
    table_header = _row(tuple(f"{label}\nN.º / kg" if label.startswith("Cría ") else label for label in COLUMNS), WIDTHS, size=7, font=BOLD, min_height=25)
    header_top = HEIGHT - 91
    table_top = header_top - sum(row[1] for row in header_rows) - 8
    first_row_top = table_top - table_header[1]
    pages = [{"rows": [], "notes": []}]
    room = first_row_top - BOTTOM
    remaining = room
    for package in snapshot["packages"]:
        row = _package_row(package)
        if row[1] > room:
            raise PDFLayoutError("Un paquete supera el espacio de una página A4")
        if len(pages[-1]["rows"]) == 20 or row[1] > remaining:
            pages.append({"rows": [], "notes": []})
            remaining = room
        pages[-1]["rows"].append(row)
        remaining -= row[1]
    if not pages[0]["rows"]:
        raise PDFLayoutError("El PDF requiere al menos un paquete")

    observations = snapshot["observations"]
    # Reserve the last-page notes box before padding unused package slots.
    note_lines = _lines(observations or "", WIDTH - 2 * MARGIN - 8, 9, FONT)
    for line in note_lines:
        if remaining < (38 if not pages[-1]["notes"] else 11):
            pages.append({"rows": [], "notes": []})
            remaining = table_top - BOTTOM
        if not pages[-1]["notes"]:
            remaining -= 27
        pages[-1]["notes"].append(line)
        remaining -= 11

    blank_row = _row(("",) * len(COLUMNS), WIDTHS, min_height=26)
    for page in pages:
        if not page["rows"]:
            continue
        free = room - sum(row[1] for row in page["rows"])
        if page["notes"]:
            free -= 27 + 11 * len(page["notes"])
        count = min(20 - len(page["rows"]), max(0, int(free // blank_row[1])))
        page["padding"] = count

    output = _LimitedBuffer()
    canvas = Canvas(output, pagesize=A4, pageCompression=1, invariant=1, lang="es-BO")
    canvas.setTitle(TITLE)
    for number, page in enumerate(pages, 1):
        canvas.setLineWidth(0.35)
        canvas.setFillColorRGB(0.08, 0.08, 0.08)
        canvas.rect(MARGIN, HEIGHT - 46, 25, 25, fill=1, stroke=0)
        canvas.setFillColorRGB(1, 1, 1)
        canvas.setFont(BOLD, 15)
        canvas.drawCentredString(MARGIN + 12.5, HEIGHT - 39, "V")
        canvas.setFillColorRGB(0, 0, 0)
        canvas.setFont(BOLD, 10)
        canvas.drawString(MARGIN + 33, HEIGHT - 31, "VINTO")
        canvas.setFont(BOLD, 6.5)
        canvas.drawString(MARGIN + 33, HEIGHT - 41, "PRODUCCIÓN DIGITAL")
        canvas.setFont(BOLD, 15)
        canvas.drawString(MARGIN, HEIGHT - 65, TITLE)
        canvas.setFont(FONT, 8)
        canvas.setFillColorRGB(0.32, 0.32, 0.32)
        canvas.drawString(MARGIN, HEIGHT - 78, "Rebobinado | Paquetes y crías liberadas para exportación")
        canvas.setFillColorRGB(0, 0, 0)
        top = header_top
        for index, row in enumerate(header_rows):
            top = _draw_row(canvas, top, row, header_widths, size=9, shade=index % 2 == 0)
        top = table_top
        if page["rows"]:
            top = _draw_row(canvas, top, table_header, WIDTHS, size=7, font=BOLD, dark=True, centered=True)
            for row in page["rows"]:
                top = _draw_row(canvas, top, row, WIDTHS, centered=True)
            for _ in range(page.get("padding", 0)):
                top = _draw_row(canvas, top, blank_row, WIDTHS, centered=True)
        if page["notes"]:
            canvas.setFont(BOLD, 9)
            title = "Observaciones generales"
            if number > 1 and pages[number - 2]["notes"]:
                title += " (continuación)"
            canvas.rect(MARGIN, top - 27 - 11 * len(page["notes"]), WIDTH - 2 * MARGIN, 22 + 11 * len(page["notes"]))
            canvas.drawString(MARGIN + 4, top - 16, title)
            canvas.setFont(FONT, 9)
            for index, line in enumerate(page["notes"]):
                canvas.drawString(MARGIN + 4, top - 29 - 11 * index, line)
        canvas.setStrokeColorRGB(0.65, 0.65, 0.65)
        canvas.line(MARGIN, 27, WIDTH - MARGIN, 27)
        canvas.setFont(FONT, 8)
        canvas.drawString(MARGIN, 18, "VINTO | Rebobinado | Exportación")
        canvas.drawRightString(WIDTH - MARGIN, 18, f"Página {number} de {len(pages)}")
        canvas.showPage()
    canvas.save()

    reader = PdfReader(output, strict=True)
    if len(reader.pages) != len(pages) or any(
        page.get_contents() is None or not page.get_contents().get_data() for page in reader.pages
    ):
        raise PDFLayoutError("El PDF generado está incompleto")
    return output.getvalue(), len(pages)
