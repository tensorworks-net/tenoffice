#!/usr/bin/env python3
# Checks workbooks that test/sheets.corpus.ts wrote (--out) against ECMA-376's schemas, that every relationship leads
# somewhere, and that every number of a format, a text or a table means one:
#
#   ./dev ~/tenoffice/venv/bin/python -I test/xlsx.validate.py <directory or files>
#
# What was wrong with the original file already is counted apart. Content in mc:AlternateContent is checked as an
# application sees it that takes the fallback, and content of namespaces that may be ignored is.
import collections, json, os, re, sys, zipfile
from lxml import etree

LAB = os.path.expanduser('~/tenoffice/')
SPECS = LAB + 'specs/ecma-376/xsd/'
MC = '{http://schemas.openxmlformats.org/markup-compatibility/2006}'
R = '{http://schemas.openxmlformats.org/officeDocument/2006/relationships}'
X = '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'
SPACE = '{http://www.w3.org/XML/1998/namespace}space' # which the schemas forget, but Excel writes
SCHEMAS = [(re.compile(pattern, re.I), etree.XMLSchema(etree.parse(SPECS + file))) for pattern, file in [
    (r'^xl/(workbook|styles|sharedStrings|comments\d*|(worksheets|chartsheets|dialogsheets|tables|pivotTables|pivotCache|externalLinks|comments)/[^/]+)\.xml$', 'Transitional/sml.xsd'),
    (r'^xl/theme/[^/]+\.xml$', 'Transitional/dml-main.xsd'),
    (r'^xl/drawings/drawing\d*\.xml$', 'Transitional/dml-spreadsheetDrawing.xsd'),
    (r'^xl/charts/chart\d*\.xml$', 'Transitional/dml-chart.xsd'),
    (r'^docProps/app\.xml$', 'Transitional/shared-documentPropertiesExtended.xsd'),
    (r'^docProps/custom\.xml$', 'Transitional/shared-documentPropertiesCustom.xsd'),
    (r'\.rels$', 'OPC/opc-relationships.xsd'),
    (r'^\[Content_Types\]\.xml$', 'OPC/opc-contentTypes.xsd'),
]]

def as_seen(root):
    for alternate in list(root.iter(MC + 'AlternateContent')):
        fallback, parent = alternate.find(MC + 'Fallback'), alternate.getparent()
        if parent is None: continue
        at = parent.index(alternate)
        for i, node in enumerate(list(fallback) if fallback is not None else []): parent.insert(at + i, node)
        parent.remove(alternate)
    ignored = {root.nsmap.get(prefix) for prefix in (root.get(MC + 'Ignorable') or '').split()} | {MC[1:-1]}
    for element in list(root.iter(etree.Element)):
        for key in list(element.attrib):
            if key[0] == '{' and key[1:key.index('}')] in ignored or key == SPACE: del element.attrib[key]
        if element is not root and etree.QName(element).namespace in ignored and element.getparent() is not None: element.getparent().remove(element)
    return root

# Whether two areas of merged cells share any: Excel does not open such a file. From top to bottom, each beside those that have not ended.
def share_cells(refs):
    column = lambda letters: sum((ord(letter) - 64) * 26 ** i for i, letter in enumerate(reversed(letters)))
    areas, there = [], []
    for ref in refs:
        ends = [(int(row), column(letters)) for letters, row in re.findall(r'([A-Z]+)([0-9]+)', ref)]
        if ends: areas.append((*ends[0], *ends[-1]))
    for top, left, bottom, right in sorted(areas):
        there = [area for area in there if area[2] >= top]
        if any(area[1] <= right and area[3] >= left for area in there): return True
        there.append((top, left, bottom, right))
    return False

def problems(path):
    archive = zipfile.ZipFile(path)
    names = {name.lower(): name for name in archive.namelist()}
    parse = lambda name: etree.fromstring(archive.read(names[name.lower()]), etree.XMLParser(resolve_entities=False, no_network=True, huge_tree=True))
    count = lambda root, list_name, item: len(root.findall(f'{X}{list_name}/{X}{item}')) if root is not None else 0
    styles = parse('xl/styles.xml') if 'xl/styles.xml' in names else None
    formats, differentials = count(styles, 'cellXfs', 'xf'), count(styles, 'dxfs', 'dxf')
    texts = len(parse('xl/sharedStrings.xml').findall(X + 'si')) if 'xl/sharedstrings.xml' in names else 0
    if styles is not None:
        fonts, fills, borders, bases = (count(styles, *pair) for pair in [('fonts', 'font'), ('fills', 'fill'), ('borders', 'border'), ('cellStyleXfs', 'xf')])
        for xf in styles.iter(X + 'xf'):
            for key, most in [('fontId', fonts), ('fillId', fills), ('borderId', borders), ('xfId', bases)]:
                if xf.get(key) and int(xf.get(key)) >= most: yield f'xf@{key} is too large', 'xl/styles.xml'
    tables = collections.Counter()
    for name in archive.namelist():
        schema = next((schema for pattern, schema in SCHEMAS if pattern.search(name)), None)
        if not schema and not name.endswith('.xml'): continue
        try: root = parse(name)
        except etree.XMLSyntaxError as error:
            yield f'not XML: {error.msg[:80]}', name
            continue
        folder, file = os.path.split(name)
        rels, targets = f'{folder}/_rels/{file}.rels'.lstrip('/'), {}
        if rels.lower() in names:
            for relationship in parse(rels):
                target = targets[relationship.get('Id')] = relationship.get('Target')
                if relationship.get('TargetMode') != 'External' and not target.startswith('#'):
                    to = target[1:] if target.startswith('/') else os.path.normpath(os.path.join(folder, target))
                    if to.lower() not in names: yield f'relationship to a missing part ({re.sub(r"[0-9]+", "#", to)})', name
        for element in root.iter(etree.Element):
            for key, value in element.attrib.items():
                if key.startswith(R) and value not in targets: yield f'{etree.QName(element).localname}@r:{key[len(R):]} = "{value and "rId#"}" leads nowhere', name
                if key == 'dxfId' and int(value) >= differentials: yield f'{etree.QName(element).localname}@dxfId is too large', name
            if element.tag == X + 'c':
                if int(element.get('s') or 0) >= max(formats, 1): yield 'c@s is too large', name
                if element.get('t') == 's' and int(element.findtext(X + 'v') or 0) >= texts: yield 'the text of a cell is not there', name
        if share_cells([one.get('ref', '') for one in root.iter(X + 'mergeCell')]): yield 'merged cells overlap', name
        if root.tag == X + 'table': tables[root.get('id')] += 1; tables[(root.get('displayName') or '').lower()] += 1
        if schema and not schema.validate(as_seen(root)):
            for error in schema.error_log:
                message = re.sub(r"\{[^}]*\}", '', error.message)
                yield re.sub(r"'-?[0-9]+'", "'#'", message)[:260], name
    if any(number > 1 for number in tables.values()): yield 'two tables with the same id or name', ''

def seen_in(path):
    try:
        seen = {}
        for problem, part in problems(path): seen.setdefault(problem, part)
        return seen
    except Exception as error: return {f'{type(error).__name__}: {error}': ''}

# Like the DOCX and PPTX validators, --json reports all findings by package, including inherited ones.
if '--json' in sys.argv:
    each = {}
    for argument in (name for name in sys.argv[1:] if name != '--json'):
        for path in [argument] if os.path.isfile(argument) else [os.path.join(argument, name) for name in sorted(os.listdir(argument))]:
            each[os.path.basename(path)] = seen_in(path)
    sys.exit(print(json.dumps(each)))

originals = {document['sha256'][:8]: LAB + 'corpus/' + document['path'] for document in json.load(open(LAB + 'corpus/index.json'))['documents']}
found, example, files, before = collections.Counter(), {}, 0, collections.Counter()
for argument in sys.argv[1:]:
    for path in [argument] if os.path.isfile(argument) else [os.path.join(argument, name) for name in sorted(os.listdir(argument))]:
        files += 1
        seen = seen_in(path)
        original = seen_in(originals[os.path.basename(path)[:8]]) if seen and os.path.basename(path)[:8] in originals else {}
        for problem, part in seen.items():
            (before if problem in original else found)[problem] += 1
            if problem not in original: example.setdefault(problem, f'{os.path.basename(path)} {part}')
print(f'{files} files; problems that originals had too: {sum(before.values())}')
for problem, times in found.most_common(80): print(f'{times} × {problem}\n    {example[problem]}')
