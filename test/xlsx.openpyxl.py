#!/usr/bin/env python3
# Has openpyxl open the files that test/sheets.corpus.ts --out wrote, and the originals, and compares what it finds in both:
# values, formulas, how cells look, merged cells, sizes, what may be typed, conditional formats, names, notes, links, pages.
#
#   ./dev ~/tenoffice/venv/bin/python -I test/xlsx.openpyxl.py <directory> [every]
import collections, json, os, sys, warnings
import openpyxl
from openpyxl.worksheet.formula import ArrayFormula, DataTableFormula

warnings.filterwarnings('ignore')
LAB = os.path.expanduser('~/tenoffice/')
originals = {document['sha256'][:8]: LAB + 'corpus/' + document['path'] for document in json.load(open(LAB + 'corpus/index.json'))['documents']}

# Colors that mean the same: opaque or not is not said in these files.
def color(one):
    if one is None: return None
    if one.type == 'rgb': return ('rgb', str(one.rgb)[-6:].upper(), round(one.tint or 0, 6))
    return (one.type, one.value, round(one.tint or 0, 6))

def fill(one):
    if one is None or one.tagname != 'patternFill': return one and (one.type, one.degree, one.left, one.right, one.top, one.bottom, [(round(stop.position, 4), color(stop.color)) for stop in one.stop])
    if one.patternType in (None, 'none'): return None
    # The background of a solid fill is not seen
    return (one.patternType, color(one.fgColor)) + (() if one.patternType == 'solid' else (color(one.bgColor),))

def side(one): return one and one.style and (one.style, color(one.color))
def border(one): return tuple(side(getattr(one, name)) for name in ('left', 'right', 'top', 'bottom')) + ((side(one.diagonal), bool(one.diagonalUp), bool(one.diagonalDown)) if side(one.diagonal) and (one.diagonalUp or one.diagonalDown) else ())
def font(one): return (one.name, one.sz, bool(one.b), bool(one.i), bool(one.strike), one.u, one.vertAlign, color(one.color))
def alignment(one): return (one.horizontal or 'general', one.vertical or 'bottom', one.textRotation or 0, bool(one.wrapText), bool(one.shrinkToFit), int(one.indent or 0), one.readingOrder or 0)

def value(one):
    if isinstance(one, ArrayFormula): return ('array', one.ref, one.text)
    if isinstance(one, DataTableFormula): return ('table', one.ref, one.r1, one.r2)
    return one

LOOKS = {}
def look(cell):
    cell.font  # makes a style for a cell that has none
    key = (id(cell.parent.parent), cell._style.fontId, cell._style.fillId, cell._style.borderId, cell._style.alignmentId, cell._style.numFmtId, cell._style.protectionId)
    if key not in LOOKS:
        LOOKS[key] = {'number format': 'General' if cell.number_format.upper() == 'GENERAL' else cell.number_format, 'font': font(cell.font), 'fill': fill(cell.fill), 'border': border(cell.border), 'alignment': alignment(cell.alignment), 'protection': (cell.protection.locked, cell.protection.hidden)}
    return LOOKS[key]

# Of a cell that says nothing of itself.
def PLAIN(book):
    if ('plain', id(book)) not in LOOKS: LOOKS['plain', id(book)] = look(openpyxl.cell.cell.Cell(book.worksheets[0], row=1, column=1))
    return LOOKS['plain', id(book)]

# Columns of the same width stand together or by themselves.
def widths(sheet):
    result = {}
    for column in sheet.column_dimensions.values():
        column.reindex()
        if column.customWidth or column.hidden or column.outlineLevel:
            for at in range(column.min or 0, min(column.max or 0, 400) + 1): result[at] = (round(column.width, 6), bool(column.hidden), column.outlineLevel)
    return result

def rules(sheet):
    result = {}
    for group in sheet.conditional_formatting:
        for rule in group.rules: result.setdefault(str(group.sqref), set()).add((rule.type, rule.priority, tuple(rule.formula), rule.operator or '', rule.dxf is None))
    return result

def compare(a, b):
    if a.sheetnames != b.sheetnames: yield 'sheet names', f'{a.sheetnames} {b.sheetnames}'
    names = lambda book: {(where, name): one.attr_text for where, group in [('', book.defined_names)] + [(sheet.title, sheet.defined_names) for sheet in book.worksheets] for name, one in group.items() if name != '_xlnm._FilterDatabase'}
    if names(a) != names(b): yield 'names', f'{[pair for pair in names(a).items() if names(b).get(pair[0]) != pair[1]][:2]} {[pair for pair in names(b).items() if names(a).get(pair[0]) != pair[1]][:2]}'
    for one, other in zip(a.worksheets, b.worksheets):
        where = one.title
        cells = [{key: cell for key, cell in sheet._cells.items() if cell.value is not None or cell.has_style} for sheet in (one, other)]
        for key in cells[0].keys() | cells[1].keys():
            left, right = cells[0].get(key), cells[1].get(key)
            if left is None or right is None:
                cell = left or right
                if cell.value is None and look(cell) == PLAIN(cell.parent.parent): continue
                yield 'cell is not in ' + ('both: original' if left is None else 'both: ours'), f'{where}!{cell.coordinate} {cell.value!r}'
                continue
            if value(left.value) != value(right.value): yield 'value', f'{where}!{left.coordinate} {value(left.value)!r:.100} {value(right.value)!r:.100}'
            if left.data_type != right.data_type and {left.data_type, right.data_type} != {'s', 'inlineStr'}: yield 'type', f'{where}!{left.coordinate} {left.data_type} {right.data_type}'
            x, y = look(left), look(right)
            for name in x:
                if x[name] != y[name]: yield name, f'{where}!{left.coordinate} {x[name]} {y[name]}'
        simple = {
            'merged cells': lambda sheet: sorted(map(str, sheet.merged_cells.ranges)),
            'filter': lambda sheet: (sheet.auto_filter.ref, len(sheet.auto_filter.filterColumn)),
            'frozen': lambda sheet: sheet.freeze_panes, 'visible': lambda sheet: sheet.sheet_state, 'tab color': lambda sheet: color(sheet.sheet_properties.tabColor),
            'validations': lambda sheet: sorted((str(rule.sqref), rule.type or '', rule.operator or 'between', rule.formula1 or '', rule.formula2 or '', bool(rule.allowBlank)) for rule in sheet.data_validations.dataValidation),
            'conditional formats': rules,
            'tables': lambda sheet: sorted((table.name or '', table.displayName, table.ref, tuple(column.name for column in table.tableColumns)) for table in sheet.tables.values()),
            'links': lambda sheet: sorted((link.ref, link.target or '', link.location or '') for link in sheet._hyperlinks),
            'notes': lambda sheet: sorted((cell.coordinate, cell.comment.text.replace('\r\n', '\n').strip()) for cell in sheet._cells.values() if getattr(cell, 'comment', None)),
            'row heights': lambda sheet: {at: (row.height, bool(row.hidden), row.outlineLevel) for at, row in sheet.row_dimensions.items() if row.height is not None or row.hidden or row.outlineLevel},
            'column widths': widths,
            'page': lambda sheet: ('landscape' if sheet.page_setup.orientation == 'landscape' else 'portrait', sheet.page_setup.scale or 100, sheet.page_margins.left, sheet.page_margins.top, sheet.oddHeader.center.text, sheet.oddFooter.center.text, sheet.print_area, sheet.print_title_rows),
            'pictures and charts': lambda sheet: (len(sheet._images), len(sheet._charts)),
        }
        for name, take in simple.items():
            try: x, y = take(one), take(other)
            except Exception as error: x = y = None
            if x != y:
                if isinstance(x, dict): x, y = ({key: item for key, item in x.items() if y.get(key) != item}, {key: item for key, item in y.items() if x.get(key) != item})
                yield name, f'{where}: {str(x)[:170]} | {str(y)[:170]}'

directory, every = sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 1
counts, found, example = collections.Counter(), collections.Counter(), {}
for name in sorted(os.listdir(directory))[::every]:
    original = originals.get(name[:8])
    if not original or os.path.getsize(os.path.join(directory, name)) > 1_500_000: continue
    LOOKS.clear()
    try: before = openpyxl.load_workbook(original)
    except Exception: counts['original not opened'] += 1; before = None
    try: after = openpyxl.load_workbook(os.path.join(directory, name))
    except Exception as error:
        if before is not None: counts['ours not opened'] += 1; found[f'{type(error).__name__}: {error}'[:140]] += 1; example.setdefault(f'{type(error).__name__}: {error}'[:140], name)
        continue
    if before is None: continue
    seen = {}
    for what, how in compare(before, after): seen.setdefault(what, how)
    counts['different' if seen else 'same'] += 1
    for what, how in seen.items(): found[what] += 1; example.setdefault(what, []); example[what].append(f'{name}: {how}')
print(dict(counts))
for what, times in found.most_common():
    print(f'{times} files: {what}')
    for one in example[what][:4] if isinstance(example[what], list) else [example[what]]: print('    ' + one[:420])
