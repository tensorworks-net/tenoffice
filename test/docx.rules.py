#!/usr/bin/env python3
# What Word wants of a file beyond the schemas, which test/docx.validate.py goes by: that what is named is there, that ids are
# unique, and that numbers and names keep to the limits that [MS-OI29500] gives. Whoever breaks one of these may be offered a
# repair, or loses something: `./dev light ~/tenoffice/venv/bin/python -I test/docx.rules.py [--office] <directory or files>`;
# --office: only files that Word wrote, which keep to all of them. --json: by file, for test/docx-strict.corpus.ts.
import collections, json, os, posixpath, re, sys, zipfile
from lxml import etree

NS = {
    'w': 'http://schemas.openxmlformats.org/wordprocessingml/2006/main', 'r': 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
    'mc': 'http://schemas.openxmlformats.org/markup-compatibility/2006', 'wp': 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing',
    'ct': 'http://schemas.openxmlformats.org/package/2006/content-types', 'cp': 'http://schemas.openxmlformats.org/package/2006/metadata/core-properties', 'dcterms': 'http://purl.org/dc/terms/',
}
W, KNOWN = '{%s}' % NS['w'], re.compile(r'^http://(schemas\.openxmlformats\.org|www\.w3\.org)/')
WIDE = (-31680, 31680)                   # 22 inches
RANGES = {
    ('framePr', 'lines'): (1, 10), ('framePr', 'h'): (0, 31680), ('tab', 'pos'): WIDE, ('fitText', 'val'): (0, 31680), ('spacing', 'val'): WIDE, ('w', 'val'): (0, 600), ('sz', 'val'): (0, 3277), ('szCs', 'val'): (0, 3277),
    # Word 2021 round-trips signed 16-bit half points. Its 63-cell limit applies
    # to physical cells in a row, not grid columns (tdf#134253 spans 100).
    ('kern', 'val'): (0, 3277), ('position', 'val'): (-32768, 32767), ('gridSpan', 'val'): (1, 2 ** 31 - 1), ('trHeight', 'val'): (0, 31680), ('cols', 'num'): (1, 45), ('lnNumType', 'start'): (0, 32767), ('lnNumType', 'countBy'): (1, 100),
    ('pgSz', 'w'): (1, 31680), ('pgSz', 'h'): (1, 31680), ('pgSz', 'code'): (0, 118), ('pgNumType', 'start'): (0, 2 ** 32 - 1), ('pgNumType', 'chapStyle'): (0, 255), ('uiPriority', 'val'): (0, 99), ('lsdException', 'uiPriority'): (0, 99),
    ('tblStyleRowBandSize', 'val'): (0, 3), ('tblStyleColBandSize', 'val'): (0, 3), ('ilvl', 'val'): (0, 255), ('lvlRestart', 'val'): (0, 7), ('start', 'val'): (0, 2 ** 31 - 1), ('numId', 'val'): (0, 2 ** 31 - 1),
    **{('pgMar', side): WIDE for side in ('top', 'bottom')}, **{('pgMar', side): (0, 31680) for side in ('left', 'right', 'header', 'footer', 'gutter')},
    **{('tblpPr', side + 'FromText'): (0, 32767) for side in ('left', 'right', 'top', 'bottom')},
    **{('ind', side): WIDE for side in ('left', 'right', 'start', 'end', 'firstLine', 'hanging')}, **{('spacing', side): (0, 31680) for side in ('before', 'after')},
}
LENGTHS = {
    ('bookmarkStart', 'name'): 40, ('comment', 'initials'): 9, ('comment', 'author'): 255, ('sym', 'font'): 31, ('font', 'name'): 31, ('lvlText', 'val'): 31, ('name', 'val'): 253,
    **{('rFonts', script): 31 for script in ('ascii', 'hAnsi', 'cs', 'eastAsia')}, **{(name, 'val'): 253 for name in ('pStyle', 'rStyle', 'tblStyle', 'basedOn', 'next', 'link', 'numStyleLink', 'styleLink')},
}
STORIES = re.compile(r'^word/(document|footnotes|endnotes|comments|header[^/]*|footer[^/]*)\.xml$')
DATE = re.compile(r'\d{4}(-\d\d(-\d\d(T\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d))?)?)?')

def all_of(root, path): return root.xpath(path, namespaces=NS) if root is not None else []
def values(root, element, attribute='val'): return [value for node in (root.iter(W + element) if root is not None else []) if (value := node.get(W + attribute)) is not None]
def twice(all): return [value for value, count in collections.Counter(all).items() if count > 1]

class File:
    def __init__(self, path):
        self.zip = zipfile.ZipFile(path)
        self.names = [info.filename for info in self.zip.infolist() if not info.is_dir()]
        self.roots = {}
    def root(self, name):
        if name not in self.names: return None
        if name not in self.roots: self.roots[name] = etree.fromstring(self.zip.read(name), etree.XMLParser(resolve_entities=False, no_network=True, huge_tree=True))
        return self.roots[name]

def of_package(file):
    if twice(name.lower() for name in file.names): yield 'two parts with one name', ''
    types = file.root('[Content_Types].xml')
    said = {one.get('PartName').lower() for one in all_of(types, 'ct:Override')} | {one.get('Extension').lower() for one in all_of(types, 'ct:Default')}
    for name in file.names:
        if name != '[Content_Types].xml' and '/' + name.lower() not in said and posixpath.basename(name).rpartition('.')[2].lower() not in said: yield 'a part without a type', name
    core = file.root('docProps/core.xml')
    for date in all_of(core, 'dcterms:created|dcterms:modified'):
        if not DATE.fullmatch((date.text or '').strip()): yield 'a date in the properties that is none', 'docProps/core.xml'
    if core is not None and twice(node.tag for node in core): yield 'a property of the document is there twice', 'docProps/core.xml'

def of_values(root):
    for node in root.iter(etree.Element):
        name = etree.QName(node)
        if name.namespace != NS['w']: continue
        for key, value in node.attrib.items():
            known = (name.localname, etree.QName(key).localname)
            if known in LENGTHS and len(re.sub('%[1-9]', '#', value) if known == ('lvlText', 'val') else value) > LENGTHS[known]: yield f'w:{known[0]}@w:{known[1]} is longer than {LENGTHS[known]} characters'
            if known in RANGES and re.fullmatch(r'-?\d+', value) and not RANGES[known][0] <= int(value) <= RANGES[known][1]: yield f'w:{known[0]}@w:{known[1]} is not between {RANGES[known][0]} and {RANGES[known][1]}'

def of_marks(root):
    for prefix in (root.get('{%s}Ignorable' % NS['mc']) or '').split():
        if prefix not in root.nsmap: yield 'mc:Ignorable names a prefix that is not declared'
    for choice in root.iter('{%s}Choice' % NS['mc']):
        if any(prefix not in choice.nsmap for prefix in (choice.get('Requires') or '').split()): yield 'mc:Choice requires a prefix that is not declared'
    for cell in root.iter(W + 'tc'):
        last = [node for node in cell if isinstance(node.tag, str)][-1:]
        if not last or last[0].tag not in (W + 'p', W + 'sdt', W + 'customXml'): yield 'a cell does not end with a paragraph'
    for row in root.iter(W + 'tr'):
        if len(all_of(row, 'w:tc|w:sdt/w:sdtContent/w:tc|w:customXml/w:tc')) > 63: yield 'a row of more than 63 cells'
    for height in root.iter(W + 'trHeight'):
        if height.get(W + 'hRule') == 'exact' and height.get(W + 'val', '0') == '0': yield 'a row that is exactly 0 high'
    for columns in root.iter(W + 'cols'):
        own = columns.findall(W + 'col')
        # CT_Column permits an omitted width. Word 2021 gives that a different
        # layout from an explicit zero. Still require every column to be present.
        if columns.get(W + 'equalWidth') in ('0', 'false', 'off') and int(columns.get(W + 'num', '1')) != len(own):
            yield 'columns of their own widths, but not as many as are said'
    for start, end in [('bookmarkStart', 'bookmarkEnd'), ('commentRangeStart', 'commentRangeEnd'), ('permStart', 'permEnd'), ('moveFromRangeStart', 'moveFromRangeEnd'), ('moveToRangeStart', 'moveToRangeEnd')]:
        starts, ends = values(root, start, 'id'), values(root, end, 'id')
        if twice(starts): yield f'two {start} with one id'
        if set(starts) != set(ends): yield f'{start} without {end} or the other way around'
    if twice(values(root, 'bookmarkStart', 'name')): yield 'two bookmarks with one name'
    for item_list in all_of(root, '//w:dropDownList|//w:comboBox'):
        if twice(values(item_list, 'listItem', 'value')): yield 'two entries of a list with one value'
    if twice(value for value in all_of(root, '//w:sdtPr/w:id/@w:val')): yield 'two content controls with one id'
    for run in root.iter(W + 'r'):
        if next((True for around in run.iterancestors() if around.tag == W + 'p'), None) is None and not any(around.tag == W + 'rubyBase' for around in run.iterancestors()): yield 'a run outside of any paragraph'
    if any(int(value) > 2 ** 31 - 1 for value in all_of(root, '//wp:docPr/@id') if value.isdigit()): yield 'a drawing with too large an id'
    if all_of(root, '//w:txbxContent//w:footnoteReference|//w:txbxContent//w:endnoteReference|//w:comment//w:footnoteReference|//w:footnote//w:footnoteReference|//w:endnote//w:endnoteReference|//w:hdr//w:footnoteReference|//w:ftr//w:footnoteReference'): yield 'a note where there can be none'
    depth = 0
    for character in root.iter(W + 'fldChar'):
        depth += {'begin': 1, 'end': -1}.get(character.get(W + 'fldCharType'), 0)
        if depth < 0:
            yield 'a field ends that has not begun'
            break
    if depth > 0: yield 'a field does not end'

def of_references(file, stories):
    settings, styles, numbering = (file.root(f'word/{name}.xml') for name in ('settings', 'styles', 'numbering'))
    for kind in ('footnote', 'endnote'):
        root = file.root(f'word/{kind}s.xml')
        own = values(root, kind, 'id')
        if twice(own): yield f'two {kind}s with one id', f'word/{kind}s.xml'
        for name, story in stories:
            if any(value not in own for value in values(story, f'{kind}Reference', 'id')): yield f'a reference to a {kind} that is not there', name
        if any(value not in own for value in all_of(settings, f'w:{kind}Pr/w:{kind}/@w:id')): yield f'a line above {kind}s that is not there', 'word/settings.xml'
    comments = values(file.root('word/comments.xml'), 'comment', 'id')
    if twice(comments): yield 'two comments with one id', 'word/comments.xml'
    for name, story in stories:
        if any(value not in comments for value in values(story, 'commentReference', 'id')): yield 'a reference to a comment that is not there', name
    known = all_of(styles, 'w:style/@w:styleId')
    if twice(known): yield 'two styles with one id', 'word/styles.xml'
    if len(known) > 4079: yield 'more than 4079 styles', 'word/styles.xml'
    based = {style.get(W + 'styleId'): next(iter(values(style, 'basedOn')), None) for style in all_of(styles, 'w:style')}
    for style in based:
        seen = set()
        while style is not None and style not in seen: seen.add(style); style = based.get(style)
        if style is not None:
            yield 'styles that are based on each other', 'word/styles.xml'
            break
    abstract = all_of(numbering, 'w:abstractNum/@w:abstractNumId')
    if twice(abstract) or twice(all_of(numbering, 'w:num/@w:numId')): yield 'two lists with one id', 'word/numbering.xml'
    if any(value not in abstract for value in all_of(numbering, 'w:num/w:abstractNumId/@w:val')): yield 'a list without a definition', 'word/numbering.xml'
    for one in all_of(numbering, 'w:abstractNum'):
        if twice(all_of(one, 'w:lvl/@w:ilvl')): yield 'two levels of a list with one number', 'word/numbering.xml'

def problems(path):
    file = File(path)
    yield from of_package(file)
    parts = [(name, file.root(name)) for name in file.names if re.match(r'^word/[^/]+\.xml$', name)]
    for _, root in parts:                # Word writes the same a second time for who cannot take the choice, ids and all
        for fallback in list(root.iter('{%s}Fallback' % NS['mc'])):
            if fallback.getparent() is not None: fallback.getparent().remove(fallback)
    for name, root in parts:
        for problem in of_values(root): yield problem, name
        for problem in of_marks(root): yield problem, name
    yield from of_references(file, [(name, root) for name, root in parts if STORIES.match(name)])

def is_office(path):
    try: app = zipfile.ZipFile(path).read('docProps/app.xml')
    except Exception: return False
    return b'<Application>Microsoft Office Word</Application>' in app

if __name__ == '__main__':
    arguments, found, example, files, each = [one for one in sys.argv[1:] if not one.startswith('--')], collections.Counter(), {}, 0, {}
    for argument in arguments:
        for path in [argument] if os.path.isfile(argument) else [os.path.join(argument, name) for name in sorted(os.listdir(argument))]:
            if '--office' in sys.argv and not is_office(path): continue
            files += 1
            seen = {}
            try:
                for problem, part in problems(path): seen.setdefault(problem, part)
            except Exception as error: seen[f'{type(error).__name__}: {error}'] = ''
            each[os.path.basename(path)] = seen
            for problem, part in seen.items():
                found[problem] += 1
                example.setdefault(problem, f'{os.path.basename(path)} {part}')
    if '--json' in sys.argv: sys.exit(print(json.dumps(each)))
    print(f'{files} files')
    for problem, count in found.most_common(80): print(f'{count} × {problem}\n    {example[problem]}')
