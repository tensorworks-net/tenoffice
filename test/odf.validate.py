#!/usr/bin/env python3
# Checks OpenDocument files against the RelaxNG schemas of OASIS, and what these do not say: that every style, list,
# page, picture and object that is named is there. `./dev ~/tenoffice/venv/bin/python -I test/odf.validate.py <directory
# or files> [--worst 20] [--show]`. What is not of the standard is passed over, as it says how (part 3, 3.17).
import collections, copy, os, posixpath, re, sys, zipfile
from lxml import etree

SPECS = os.path.expanduser('~/tenoffice/specs/opendocument-{0}/schemas/OpenDocument-v{0}-{1}.rng')
OASIS = 'urn:oasis:names:tc:opendocument:xmlns:'
NS = {name: f'{{{OASIS}{name}:1.0}}' for name in ['office', 'style', 'text', 'table', 'presentation', 'chart', 'form', 'manifest', 'meta', 'config', 'script', 'dr3d', 'animation', 'database']}
NS['draw'], NS['number'] = (f'{{{OASIS}{name}:1.0}}' for name in ['drawing', 'datastyle'])
NS['fo'], NS['svg'], NS['smil'] = (f'{{{OASIS}{name}-compatible:1.0}}' for name in ['xsl-fo', 'svg', 'smil'])
XLINK = '{http://www.w3.org/1999/xlink}'
KNOWN = tuple(NS.values()) + (XLINK, '{http://purl.org/dc/elements/1.1/}', '{http://www.w3.org/1998/Math/MathML}', '{http://www.w3.org/2002/xforms}', '{http://www.w3.org/XML/1998/namespace}', '{http://www.w3.org/1999/xhtml}', '{http://www.w3.org/2003/g/data-view#}')
HUGE = etree.XMLParser(huge_tree=True, resolve_entities=False, no_network=True)
schemas = {}
INLINE = {NS['text'] + name for name in ('p', 'h', 'span', 'a', 'meta', 'meta-field', 'ruby-base')}

RNG = '{http://relaxng.org/ns/structure/1.0}'

# libxml2 refuses elements that are declared by a choice of names, so each gets a declaration of its own.
def schema(name, version):
    if (name, version) not in schemas:
        tree = etree.parse(SPECS.format(version, name))
        for names in list(tree.iterfind(f'.//{RNG}element/{RNG}choice[1]/{RNG}name/..')):
            element, choice = names.getparent(), etree.Element(RNG + 'choice')
            if element.getparent() is None or element[0] is not names or any(name.tag != RNG + 'name' for name in names): continue
            for one in names:
                own = copy.deepcopy(element)
                own.replace(own[0], copy.deepcopy(one))
                choice.append(own)
            element.getparent().replace(element, choice)
        schemas[name, version] = etree.RelaxNG(tree)
    return schemas[name, version]

# Foreign elements within a paragraph leave their content, those elsewhere nothing.
def standard(root):
    for element in list(root.iter(etree.Element)):
        for key in [key for key in element.attrib if key.startswith('{') and not key.startswith(KNOWN)]: del element.attrib[key]
        if element.tag.startswith(KNOWN) or element.getparent() is None: continue
        parent = element.getparent()
        inline = parent.tag in INLINE
        at, tail = parent.index(element), element.tail or ''
        text = (element.text or '') if inline else ''
        children = list(element) if inline else []
        if children: children[-1].tail = (children[-1].tail or '') + tail
        else: text += tail
        if at: parent[at - 1].tail = (parent[at - 1].tail or '') + text
        else: parent.text = (parent.text or '') + text
        parent.remove(element)
        for i, child in enumerate(children): parent.insert(at + i, child)
    return root

FAMILY = {'draw:style-name': ('graphic', 'presentation', 'drawing-page'), 'presentation:style-name': ('presentation',), 'chart:style-name': ('chart',), 'table:default-cell-style-name': ('table-cell',)}
TABLE = {'table': 'table', 'table-column': 'table-column', 'table-row': 'table-row', 'table-cell': 'table-cell', 'covered-table-cell': 'table-cell', 'background': 'table', 'body': 'table-cell'}
short = {uri: name for name, uri in NS.items()}
def label(name):
    uri, _, local = name.rpartition('}')
    return f"{short.get(uri + '}', '?')}:{local}" if uri else local

# LibreOffice goes by twips in the text of shapes of Office's in a text document, whatever box they are in: `ooxml-rect` with a box of 6996 has room for
# 6996 twips.
UNITS = {'pt': 20, 'in': 1440, 'cm': 1440 / 2.54, 'mm': 144 / 2.54}
def misplaced(root):
    for shape in root.iter(NS['draw'] + 'custom-shape') if root.find(f'.//{NS["office"]}text') is not None else ():
        for geometry in shape.iterchildren(NS['draw'] + 'enhanced-geometry'):
            size, box = re.fullmatch(r'([\d.]+)(pt|in|cm|mm)', shape.get(NS['svg'] + 'width') or ''), (geometry.get(NS['svg'] + 'viewBox') or '').split()
            if not size or len(box) < 4 or not (geometry.get(NS['draw'] + 'type') or '').startswith('ooxml-') or not geometry.get(NS['draw'] + 'text-areas'): continue
            if float(box[2]) and abs(float(size[1]) * UNITS[size[2]] - float(box[2])) > 2: yield 'the box of a shape with a place for text is not in twips'

def named(roots, files, base):
    styles, lists, pages, layouts, others = collections.defaultdict(set), set(), set(), set(), set()
    for root in roots:
        for element in root.iter(etree.Element):
            tag, name = label(element.tag), element.get(NS['style'] + 'name')
            if tag == 'style:style':
                if name in styles[(id(root), element.getparent().tag, element.get(NS['style'] + 'family'))]: yield f'two styles {element.get(NS["style"] + "family")} with one name'
                styles[(id(root), element.getparent().tag, element.get(NS['style'] + 'family'))].add(name)
                styles[element.get(NS['style'] + 'family')].add(name)
            elif tag in ('text:list-style', 'text:outline-style'): lists.add(name or 'Outline')
            elif tag == 'style:master-page': pages.add(name)
            elif tag == 'style:page-layout': layouts.add(name)
            elif tag.startswith('draw:') and element.get(NS['draw'] + 'name') is not None: others.add((tag, element.get(NS['draw'] + 'name')))
            elif tag.startswith('number:') and name: others.add(('number', name))
    ids = set()
    for root in roots:
        if root.find(f'.//{NS["text"]}deletion//{NS["text"]}change') is not None: yield 'a text:deletion in another, over which LibreOffice ends itself'
        yield from misplaced(root)
        for element in root.iter(etree.Element):
            tag, local = label(element.tag), element.tag.rpartition('}')[2]
            for key, value in element.attrib.items():
                key = label(key)
                if value == '' or key in ('style:name', 'draw:name'): continue
                families = FAMILY.get(key)
                if key == 'text:style-name': families = None if tag.startswith('text:list') and tag != 'text:list-item' or tag in ('text:outline-style',) else ('section',) if tag in ('text:section', 'text:table-of-content', 'text:index-title', 'text:alphabetical-index', 'text:table-index', 'text:illustration-index', 'text:object-index', 'text:user-index', 'text:bibliography') else ('ruby',) if tag == 'text:ruby' else ('text',) if tag in ('text:span', 'text:a', 'text:ruby-text', 'text:linenumbering-configuration', 'text:notes-configuration', 'text:index-entry-text', 'text:index-entry-page-number', 'text:index-entry-span', 'text:index-entry-chapter', 'text:index-entry-tab-stop', 'text:index-entry-link-start', 'text:index-entry-link-end', 'text:index-entry-bibliography') or tag.startswith('text:list-level') or tag == 'text:outline-level-style' else ('paragraph',)
                if key == 'table:style-name': families = (TABLE.get(local),) if TABLE.get(local) else None
                if key == 'draw:text-style-name' or key == 'draw:text-style-name': families = ('paragraph',)
                if tag.endswith('-template') and tag.startswith('text:'): families = None # LibreOffice names those of its own there, and has them
                if families and not any(value in styles[family] for family in families): yield f'{tag} @{key} is not there ({"/".join(families)})'
                if key == 'style:parent-style-name' and value not in styles[element.get(NS['style'] + 'family')]: yield f'{key} is not there ({element.get(NS["style"] + "family")})'
                if key == 'text:style-name' and tag == 'text:list' and value not in lists or key == 'style:list-style-name' and value not in lists: yield f'{tag} @{key} is not there (list)'
                if key in ('style:master-page-name', 'draw:master-page-name', 'style:next-style-name') and tag != 'style:style' and value not in pages: yield f'{tag} @{key} is not there (page)'
                if key == 'style:page-layout-name' and value not in layouts: yield f'{tag} @{key} is not there (layout)'
                if key == 'style:data-style-name' and ('number', value) not in others: yield f'{tag} @{key} is not there (number)'
                if key == 'draw:fill-image-name' and ('draw:fill-image', value) not in others: yield f'{key} is not there'
                if key == 'draw:fill-gradient-name' and ('draw:gradient', value) not in others: yield f'{key} is not there'
                if key == 'draw:fill-hatch-name' and ('draw:hatch', value) not in others: yield f'{key} is not there'
                if key == 'draw:opacity-name' and ('draw:opacity', value) not in others: yield f'{key} is not there'
                if key in ('draw:marker-start', 'draw:marker-end') and ('draw:marker', value) not in others: yield f'{key} is not there'
                if key == 'draw:stroke-dash' and ('draw:stroke-dash', value) not in others: yield f'{key} is not there'
                if key == '?:href' and tag in ('draw:image', 'draw:object', 'draw:object-ole', 'draw:fill-image', 'text:list-level-style-image', 'style:background-image', 'draw:plugin') and files is not None and not re.match(r'\w+:|/|\.\./', value):
                    path = posixpath.normpath(posixpath.join(base, value))
                    if path not in files and not any(name.startswith(path + '/') for name in files): yield f'{tag} leads nowhere'
                if key in ('?:id',):
                    if (id(root), value) in ids: yield 'two elements with one xml:id'
                    ids.add((id(root), value))

def check(path):
    if not zipfile.is_zipfile(path):
        root = etree.parse(path, HUGE).getroot()
        yield from (('flat', problem) for problem in named([root], None, ''))
        yield from (('flat', problem) for problem in against(root, 'schema'))
        return
    archive = zipfile.ZipFile(path)
    first, names = archive.infolist()[0], archive.namelist()
    if first.filename != 'mimetype' or first.compress_type or first.extra: yield 'mimetype', 'is not first and plain'
    if len(set(names)) != len(names): yield 'zip', 'two entries with one name'
    manifest = etree.fromstring(archive.read('META-INF/manifest.xml'), HUGE)
    yield from (('manifest', problem) for problem in against(manifest, 'manifest-schema'))
    listed = {entry.get(NS['manifest'] + 'full-path') for entry in manifest}
    for name in names:
        if name not in listed and name != 'mimetype' and not name.startswith('META-INF/') and not name.endswith('/'): yield 'manifest', 'a file is missing in it'
    for name in listed:
        if not name.endswith('/') and name not in names: yield 'manifest', 'a file is not there'
    directories = {posixpath.dirname(name) for name in names if posixpath.basename(name) in ('content.xml', 'styles.xml')}
    for directory in sorted(directories):
        roots = {}
        for part in ('content.xml', 'styles.xml', 'meta.xml', 'settings.xml'):
            name = posixpath.join(directory, part)
            if name in names: roots[part] = etree.fromstring(archive.read(name), HUGE)
        where = 'object ' if directory else ''
        yield from ((where + 'names', problem) for problem in named([root for part, root in roots.items() if part in ('content.xml', 'styles.xml')], names, directory))
        for part, root in roots.items(): yield from ((where + part, problem) for problem in against(root, 'schema'))

SHOW = '--show' in sys.argv
def against(root, name):
    rules = schema(name, '1.4' if '1.4' in (root.get(NS['office'] + 'version'), root.get(NS['manifest'] + 'version')) else '1.3')
    if root.tag == '{http://www.w3.org/1998/Math/MathML}math': return
    if rules.validate(standard(root)): return
    if SHOW:
        lines = etree.tostring(root, encoding='unicode').replace('><', '>\n<').split('\n')
        rules.validate(etree.fromstring('\n'.join(lines), HUGE))
        for error in list(rules.error_log)[:6]: print(error.message, '\n    ', re.sub(r' xmlns:\w+="[^"]*"', '', ''.join(lines[max(0, error.line - 4):error.line + 3]))[:900])
    for error in list(rules.error_log)[:6]: yield re.sub(r'"[^"]{40,}"', '"…"', error.message)

def main():
    arguments, worst = [argument for argument in sys.argv[1:] if argument != '--show'], 20
    if '--worst' in arguments: worst = int(arguments[at + 1]) if (at := arguments.index('--worst')) >= 0 else worst; del arguments[at:at + 2]
    files = [os.path.join(at, name) for argument in arguments for at, _, names in (os.walk(argument) if os.path.isdir(argument) else [(os.path.dirname(argument), [], [os.path.basename(argument)])]) for name in sorted(names)]
    files = [file for file in files if re.search(r'\.f?o[dt][tspmg]$', file)]
    found, good = collections.defaultdict(list), 0
    for file in files:
        try: problems = list(dict.fromkeys(check(file)))
        except Exception as error: problems = [('unreadable', repr(error)[:200])]
        good += not problems
        for problem in problems: found[problem].append(os.path.basename(file))
    print(f'{len(files)} files, {good} without a problem')
    for (part, problem), where in sorted(found.items(), key=lambda item: -len(item[1]))[:worst]: print(f'{len(where):5} × {part}: {problem}   {", ".join(where[:3])}')

main()
