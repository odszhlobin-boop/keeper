# -*- coding: utf-8 -*-
import io, os, re, sys
from docx import Document
from docx.shared import Pt, Cm, RGBColor, Emu
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_BREAK
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.section import WD_SECTION
from docx.oxml.ns import qn
from docx.oxml import OxmlElement
from PIL import Image

BASE = r"C:\Users\user\Documents\deepseek-harness\default-workspace\keeper-architecture"
SRC = sys.argv[1] if len(sys.argv) > 1 else os.path.join(BASE, "KEEPER-Архитектура.md")
DST = sys.argv[2] if len(sys.argv) > 2 else os.path.join(BASE, "KEEPER-Архитектура.docx")

ACCENT = RGBColor(0x1E, 0x5A, 0xA8)
DARK = RGBColor(0x1B, 0x24, 0x30)
MUTED = RGBColor(0x5A, 0x6B, 0x80)
FONT = "Segoe UI"
MONO = "Consolas"

# ------------------------------------------------------------------ utilities
def set_run_font(run, name=FONT, size=None, bold=None, italic=None, color=None):
    run.font.name = name
    rPr = run._element.get_or_add_rPr()
    rFonts = rPr.find(qn('w:rFonts'))
    if rFonts is None:
        rFonts = OxmlElement('w:rFonts'); rPr.append(rFonts)
    for a in ('w:ascii', 'w:hAnsi', 'w:cs', 'w:eastAsia'):
        rFonts.set(qn(a), name)
    if size is not None: run.font.size = Pt(size)
    if bold is not None: run.font.bold = bold
    if italic is not None: run.font.italic = italic
    if color is not None: run.font.color.rgb = color

def shade(element, hex_fill):
    shd = OxmlElement('w:shd')
    shd.set(qn('w:val'), 'clear'); shd.set(qn('w:color'), 'auto')
    shd.set(qn('w:fill'), hex_fill)
    element.append(shd)

def p_border_bottom(paragraph, color="1E5AA8", size=8):
    pPr = paragraph._p.get_or_add_pPr()
    pbdr = OxmlElement('w:pBdr')
    bottom = OxmlElement('w:bottom')
    bottom.set(qn('w:val'), 'single'); bottom.set(qn('w:sz'), str(size))
    bottom.set(qn('w:space'), '2'); bottom.set(qn('w:color'), color)
    pbdr.append(bottom); pPr.append(pbdr)

def keep_with_next(paragraph, on=True):
    pPr = paragraph._p.get_or_add_pPr()
    el = OxmlElement('w:keepNext'); el.set(qn('w:val'), '1' if on else '0')
    pPr.append(el)

def cell_margins(table, top=40, bottom=40, left=80, right=80):
    tblPr = table._tbl.tblPr
    mar = OxmlElement('w:tblCellMar')
    for tag, val in (('top', top), ('left', left), ('bottom', bottom), ('right', right)):
        el = OxmlElement('w:' + tag); el.set(qn('w:w'), str(val)); el.set(qn('w:type'), 'dxa')
        mar.append(el)
    tblPr.append(mar)

def add_page_number_footer(section):
    footer = section.footer
    footer.is_linked_to_previous = False
    p = footer.paragraphs[0]
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    def field(instr):
        r = p.add_run()
        fld = OxmlElement('w:fldSimple'); fld.set(qn('w:instr'), instr)
        r._element.addnext(fld)
        return fld
    run = p.add_run("Стр. "); set_run_font(run, size=8.5, color=MUTED)
    fld1 = OxmlElement('w:fldSimple'); fld1.set(qn('w:instr'), 'PAGE')
    inner = OxmlElement('w:r'); t = OxmlElement('w:t'); t.text = '1'; inner.append(t); fld1.append(inner)
    p._p.append(fld1)
    run2 = p.add_run(" из "); set_run_font(run2, size=8.5, color=MUTED)
    fld2 = OxmlElement('w:fldSimple'); fld2.set(qn('w:instr'), 'NUMPAGES')
    inner2 = OxmlElement('w:r'); t2 = OxmlElement('w:t'); t2.text = '1'; inner2.append(t2); fld2.append(inner2)
    p._p.append(fld2)

def add_header(section, text):
    hdr = section.header
    hdr.is_linked_to_previous = False
    p = hdr.paragraphs[0]
    p.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    run = p.add_run(text)
    set_run_font(run, size=8, color=MUTED)
    p_border_bottom(p, color="C9D3E0", size=4)

def insert_toc(paragraph):
    run = paragraph.add_run()
    fldChar = OxmlElement('w:fldChar'); fldChar.set(qn('w:fldCharType'), 'begin')
    instr = OxmlElement('w:instrText'); instr.set(qn('xml:space'), 'preserve')
    instr.text = r'TOC \o "1-2" \h \z \u'
    sep = OxmlElement('w:fldChar'); sep.set(qn('w:fldCharType'), 'separate')
    t = OxmlElement('w:t'); t.text = "Оглавление обновляется в Word: Ctrl+A, затем F9."
    end = OxmlElement('w:fldChar'); end.set(qn('w:fldCharType'), 'end')
    run._r.append(fldChar); run._r.append(instr); run._r.append(sep); run._r.append(t); run._r.append(end)

# ------------------------------------------------------------ inline markup
INLINE = re.compile(r'(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)')

def add_inline(paragraph, text, size=10.5, color=None, base_bold=False, base_italic=False):
    text = text.replace('\\|', '|')
    for part in INLINE.split(text):
        if not part:
            continue
        if part.startswith('**') and part.endswith('**') and len(part) > 4:
            for sub in re.split(r'(`[^`]+`)', part[2:-2]):
                if not sub:
                    continue
                if sub.startswith('`') and sub.endswith('`') and len(sub) > 2:
                    r = paragraph.add_run(sub[1:-1])
                    set_run_font(r, name=MONO, size=size - 0.8, bold=True, color=RGBColor(0x8A, 0x33, 0x24))
                else:
                    r = paragraph.add_run(sub); set_run_font(r, size=size, bold=True, color=color)
        elif part.startswith('`') and part.endswith('`') and len(part) > 2:
            r = paragraph.add_run(part[1:-1]); set_run_font(r, name=MONO, size=size - 0.8, color=RGBColor(0x8A, 0x33, 0x24))
        elif part.startswith('*') and part.endswith('*') and len(part) > 2:
            for sub in re.split(r'(`[^`]+`)', part[1:-1]):
                if not sub:
                    continue
                if sub.startswith('`') and sub.endswith('`') and len(sub) > 2:
                    r = paragraph.add_run(sub[1:-1]); set_run_font(r, name=MONO, size=size - 0.8, italic=True, color=RGBColor(0x8A, 0x33, 0x24))
                else:
                    r = paragraph.add_run(sub); set_run_font(r, size=size, italic=True, color=color)
        else:
            r = paragraph.add_run(part)
            set_run_font(r, size=size, bold=base_bold or None, italic=base_italic or None, color=color)

# ------------------------------------------------------------------ document
doc = Document()

sec = doc.sections[0]
sec.page_width, sec.page_height = Cm(21.0), Cm(29.7)
sec.left_margin, sec.right_margin = Cm(2.0), Cm(1.5)
sec.top_margin, sec.bottom_margin = Cm(1.8), Cm(1.6)
sec.header_distance, sec.footer_distance = Cm(1.0), Cm(0.9)

normal = doc.styles['Normal']
normal.font.name = FONT
normal.font.size = Pt(10.5)
rpr = normal.element.get_or_add_rPr()
rf = OxmlElement('w:rFonts')
for a in ('w:ascii', 'w:hAnsi', 'w:cs', 'w:eastAsia'):
    rf.set(qn(a), FONT)
rpr.append(rf)
normal.paragraph_format.space_after = Pt(4)
normal.paragraph_format.line_spacing = 1.12
normal.paragraph_format.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY

for name, size, color, before, after, pagebreak in (
    ('Heading 1', 15.5, ACCENT, 6, 10, True),
    ('Heading 2', 12.0, DARK, 13, 5, False),
    ('Heading 3', 10.8, ACCENT, 10, 4, False),
    ('Heading 4', 10.4, DARK, 8, 3, False),
):
    st = doc.styles[name]
    st.font.name = FONT; st.font.size = Pt(size); st.font.bold = True
    st.font.color.rgb = color; st.font.italic = False
    st.paragraph_format.space_before = Pt(before)
    st.paragraph_format.space_after = Pt(after)
    st.paragraph_format.keep_with_next = True
    st.paragraph_format.line_spacing = 1.08
    if pagebreak:
        st.paragraph_format.page_break_before = True
    st_rpr = st.element.get_or_add_rPr()
    st_rf = OxmlElement('w:rFonts')
    for a in ('w:ascii', 'w:hAnsi', 'w:cs', 'w:eastAsia'):
        st_rf.set(qn(a), FONT)
    st_rpr.append(st_rf)

add_header(sec, os.environ.get("DOC_HEADER", "АИС «KEEPER» · Архитектура · версия 1.0"))
add_page_number_footer(sec)

# ------------------------------------------------------------- read markdown
with io.open(SRC, encoding='utf-8-sig') as f:
    lines = f.read().replace('\ufeff', '').split('\n')

i = 0
title_done = False
title_stage = 0
in_code = False
code_buf = []
toc_inserted = False

def flush_code():
    global code_buf
    if not code_buf:
        return
    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(4)
    p.paragraph_format.space_after = Pt(6)
    p.paragraph_format.line_spacing = 1.0
    p.paragraph_format.left_indent = Cm(0.35)
    p.paragraph_format.first_line_indent = Cm(-0.35)
    p.alignment = WD_ALIGN_PARAGRAPH.LEFT
    shade(p._p.get_or_add_pPr(), "F3F5F9")
    for idx, cl in enumerate(code_buf):
        r = p.add_run(cl)
        set_run_font(r, name=MONO, size=8.0, color=RGBColor(0x25, 0x30, 0x3E))
        if idx < len(code_buf) - 1:
            r.add_break()
    code_buf = []

while i < len(lines):
    line = lines[i]
    stripped = line.strip()

    # ---- code fence
    if stripped.startswith('```'):
        if in_code:
            flush_code(); in_code = False
        else:
            in_code = True
        i += 1
        continue
    if in_code:
        code_buf.append(line.rstrip())
        i += 1
        continue

    # ---- title page block (structurally: H1, H2, H3 cover lines)
    if not title_done:
        if stripped.startswith('# ') and title_stage == 0:
            p = doc.add_paragraph(); p.alignment = WD_ALIGN_PARAGRAPH.CENTER
            p.paragraph_format.space_before = Pt(96)
            p.paragraph_format.space_after = Pt(6)
            r = p.add_run(stripped[2:].strip())
            set_run_font(r, size=21, bold=True, color=DARK)
            title_stage = 1; i += 1; continue
        if stripped.startswith('## ') and title_stage == 1:
            p = doc.add_paragraph(); p.alignment = WD_ALIGN_PARAGRAPH.CENTER
            p.paragraph_format.space_before = Pt(4)
            p.paragraph_format.space_after = Pt(4)
            r = p.add_run(stripped[3:].strip())
            set_run_font(r, size=26, bold=True, color=ACCENT)
            title_stage = 2; i += 1; continue
        if stripped.startswith('### ') and title_stage == 2:
            p = doc.add_paragraph(); p.alignment = WD_ALIGN_PARAGRAPH.CENTER
            p.paragraph_format.space_after = Pt(24)
            p_border_bottom(p, color="1E5AA8", size=6)
            r = p.add_run(stripped[4:].strip())
            set_run_font(r, size=13, color=MUTED, italic=True)
            title_stage = 3; title_done = True
            i += 1; continue
        if stripped == '' or stripped == '---':
            i += 1; continue

    # ---- TOC placeholder
    if stripped == '## Содержание' and os.environ.get('DOC_STATIC_TOC') != '1':
        p = doc.add_paragraph('Содержание')
        p.style = doc.styles['Heading 2']
        p.paragraph_format.page_break_before = True
        tp = doc.add_paragraph()
        insert_toc(tp)
        toc_inserted = True
        title_done = True
        # пропускаем список оглавления (строки-маркеры и пустые) до разделителя
        i += 1
        while i < len(lines) and (lines[i].strip() == '' or lines[i].lstrip().startswith('- ')):
            i += 1
        continue

    # ---- explicit page break
    if stripped == '<!-- pagebreak -->':
        doc.add_page_break()
        i += 1; continue

    # ---- horizontal rule
    if stripped == '---':
        i += 1; continue

    # ---- images
    m = re.match(r'^!\[[^\]]*\]\(([^)]+)\)\s*$', stripped)
    if m:
        rel = m.group(1)
        path = os.path.join(BASE, rel.replace('/', os.sep))
        try:
            im = Image.open(path)
            w_cm = 17.0
            h_cm = w_cm * im.size[1] / im.size[0]
            if h_cm > 20.5:
                h_cm = 20.5; w_cm = h_cm * im.size[0] / im.size[1]
            p = doc.add_paragraph(); p.alignment = WD_ALIGN_PARAGRAPH.CENTER
            p.paragraph_format.space_before = Pt(8)
            p.paragraph_format.space_after = Pt(2)
            p.add_run().add_picture(path, width=Cm(w_cm), height=Cm(h_cm))
            keep_with_next(p, True)
        except Exception as e:
            doc.add_paragraph('[не удалось вставить изображение: %s]' % rel)
        i += 1; continue

    # ---- headings
    if stripped.startswith('#### '):
        doc.add_paragraph(stripped[5:].strip(), style='Heading 4'); i += 1; continue
    if stripped.startswith('### '):
        doc.add_paragraph(stripped[4:].strip(), style='Heading 3'); i += 1; continue
    if stripped.startswith('## '):
        doc.add_paragraph(stripped[3:].strip(), style='Heading 2'); i += 1; continue
    if stripped.startswith('# '):
        doc.add_paragraph(stripped[2:].strip(), style='Heading 1'); i += 1; continue

    # ---- tables
    if stripped.startswith('|'):
        rows = []
        while i < len(lines) and lines[i].strip().startswith('|'):
            raw = lines[i].strip()
            cells = [c.strip() for c in raw.strip('|').split('|')]
            if not re.match(r'^[\s:\-|]+$', raw.replace('|', '')):
                rows.append(cells)
            i += 1
        if rows:
            ncol = max(len(r) for r in rows)
            table = doc.add_table(rows=0, cols=ncol)
            table.style = 'Table Grid'
            table.alignment = WD_TABLE_ALIGNMENT.CENTER
            table.autofit = True
            cell_margins(table)
            tblW = OxmlElement('w:tblW'); tblW.set(qn('w:w'), '5000'); tblW.set(qn('w:type'), 'pct')
            table._tbl.tblPr.append(tblW)
            layout = OxmlElement('w:tblLayout'); layout.set(qn('w:type'), 'autofit')
            table._tbl.tblPr.append(layout)
            for ri, row in enumerate(rows):
                cells = table.add_row().cells
                trPr_row = table.rows[ri]._tr.get_or_add_trPr()
                cant = OxmlElement('w:cantSplit'); cant.set(qn('w:val'), 'true')
                trPr_row.append(cant)
                for ci in range(ncol):
                    txt = row[ci] if ci < len(row) else ''
                    cell = cells[ci]
                    cell.paragraphs[0].paragraph_format.space_after = Pt(1)
                    cell.paragraphs[0].paragraph_format.space_before = Pt(1)
                    cell.paragraphs[0].paragraph_format.line_spacing = 1.0
                    cell.paragraphs[0].alignment = WD_ALIGN_PARAGRAPH.LEFT
                    add_inline(cell.paragraphs[0], txt, size=8.6,
                               base_bold=(ri == 0))
                    if ri == 0:
                        shade(cell._tc.get_or_add_tcPr(), "E3EAF5")
                        trPr = table.rows[ri]._tr.get_or_add_trPr()
                        th = OxmlElement('w:tblHeader'); th.set(qn('w:val'), 'true')
                        trPr.append(th)
                        for _c in cells:
                            _c.paragraphs[0].paragraph_format.keep_with_next = True
            # отступ после таблицы
            sp = doc.add_paragraph(); sp.paragraph_format.space_after = Pt(2)
            sp.paragraph_format.line_spacing = 0.6
        continue

    # ---- bullets
    if re.match(r'^\s*[-*]\s+', line):
        indent = len(line) - len(line.lstrip())
        style = 'List Bullet 2' if indent >= 2 else 'List Bullet'
        p = doc.add_paragraph(style=style)
        p.paragraph_format.space_after = Pt(2)
        p.paragraph_format.line_spacing = 1.08
        add_inline(p, re.sub(r'^\s*[-*]\s+', '', line))
        i += 1; continue

    # ---- numbered (numbers берутся из текста как есть, без автонумерации)
    m_num = re.match(r'^\s*(\d+)\.\s+(.*)$', line)
    if m_num:
        p = doc.add_paragraph()
        p.paragraph_format.space_after = Pt(2)
        p.paragraph_format.line_spacing = 1.08
        p.paragraph_format.left_indent = Cm(0.7)
        p.paragraph_format.first_line_indent = Cm(-0.7)
        add_inline(p, m_num.group(1) + '. ' + m_num.group(2))
        i += 1; continue

    # ---- quote
    if stripped.startswith('> '):
        p = doc.add_paragraph()
        p.paragraph_format.left_indent = Cm(0.6)
        p.paragraph_format.space_after = Pt(4)
        p_border_right = None
        add_inline(p, stripped[2:], size=9.6, color=MUTED, base_italic=True)
        i += 1; continue

    # ---- caption (italic-only line)
    if re.match(r'^\*[^*].*\*$', stripped):
        p = doc.add_paragraph(); p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p.paragraph_format.space_before = Pt(2)
        p.paragraph_format.space_after = Pt(10)
        r = p.add_run(stripped[1:-1]); set_run_font(r, size=8.8, italic=True, color=MUTED)
        i += 1; continue

    # ---- empty
    if stripped == '':
        i += 1; continue

    # ---- plain paragraph
    p = doc.add_paragraph()
    add_inline(p, stripped)
    i += 1

flush_code()

# ---- field update on open
settings = doc.settings.element
upd = OxmlElement('w:updateFields'); upd.set(qn('w:val'), 'true')
settings.append(upd)

doc.core_properties.title = os.environ.get("DOC_TITLE", "АИС «KEEPER» — Архитектура")
doc.core_properties.subject = "Архитектура программного обеспечения АИС «Единая картотека технической документации»"
doc.core_properties.author = "Архитектурный проект KEEPER"
doc.core_properties.keywords = "KEEPER, архитектура, FSD, Express, Firebird, Electron"
doc.core_properties.comments = "Документ подготовлен на основе изучения АИС «Листки осмотра ВЛ» (InspectionList)"

doc.save(DST)
print("saved:", DST)
print("size KB:", round(os.path.getsize(DST) / 1024, 1))
print("paragraphs:", len(doc.paragraphs), "tables:", len(doc.tables))






