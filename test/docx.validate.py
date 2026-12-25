#!/usr/bin/env python3
# Checks the parts of Word files against ECMA-376's schemas, that every relationship id that is used leads somewhere, and
# what Word minds but the schemas do not say: `./dev ~/tenoffice/venv/bin/python -I test/docx.validate.py <directory or
# files>`. What a reader may pass over (mc:Ignorable) is passed over, and of mc:AlternateContent the fallback is taken.
import collections, os, re, sys, zipfile
from lxml import etree

SPECS = os.path.expanduser('~/tenoffice/specs/ecma-376/xsd/')
MC = '{http://schemas.openxmlformats.org/markup-compatibility/2006}'
R = '{http://schemas.openxmlformats.org/officeDocument/2006/relationships}'
W = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'
XML_SPACE = '''<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema" targetNamespace="http://www.w3.org/XML/1998/namespace">
<xs:attribute name="space"><xs:simpleType><xs:restriction base="xs:NCName"><xs:enumeration value="default"/><xs:enumeration value="preserve"/></xs:restriction></xs:simpleType></xs:attribute>
</xs:schema>'''

# The schemas import xml:space without saying from where.
class WithXml(etree.Resolver):
    def resolve(self, url, id, context):
        if url.endswith('xml-namespace.xsd'): return self.resolve_string(XML_SPACE, context)
        if not url.startswith('/') or not url.endswith('.xsd'): return None
        text = open(url, encoding='utf-8').read()
        return self.resolve_string(text.replace('namespace="http://www.w3.org/XML/1998/namespace"/>', 'namespace="http://www.w3.org/XML/1998/namespace" schemaLocation="xml-namespace.xsd"/>'), context, base_url=url)

def schema(file):
    parser = etree.XMLParser()
    parser.resolvers.add(WithXml())
    return etree.XMLSchema(etree.parse(SPECS + file, parser))

SCHEMAS = [(re.compile(pattern), schema(file)) for pattern, file in [
    (r'^word/(document|styles|numbering|settings|fontTable|footnotes|endnotes|comments|header[^/]*|footer[^/]*)\.xml$', 'Transitional/wml.xsd'),
    (r'^word/theme/[^/]+\.xml$', 'Transitional/dml-main.xsd'),
    (r'^docProps/app\.xml$', 'Transitional/shared-documentPropertiesExtended.xsd'),
    (r'^docProps/custom\.xml$', 'Transitional/shared-documentPropertiesCustom.xsd'),
    (r'\.rels$', 'OPC/opc-relationships.xsd'),
    (r'^\[Content_Types\]\.xml$', 'OPC/opc-contentTypes.xsd'),
]]

def as_seen(root):
    # Word writes this value, which the schemas have forgotten.
    for fonts in root.iter(W + 'rFonts'):
        if fonts.get(W + 'hint') == 'cs': del fonts.attrib[W + 'hint']
    ignorable = tuple('{%s}' % root.nsmap[prefix] for prefix in (root.get(MC + 'Ignorable') or '').split() if prefix in root.nsmap)
    root.attrib.pop(MC + 'Ignorable', None)
    for alternate in list(root.iter(MC + 'AlternateContent')):
        fallback, parent = alternate.find(MC + 'Fallback'), alternate.getparent()
        at = parent.index(alternate)
        for i, node in enumerate(list(fallback) if fallback is not None else []): parent.insert(at + i, node)
        parent.remove(alternate)
    if ignorable:
        for element in list(root.iter(etree.Element)):
            if element.tag.startswith(ignorable) and element.getparent() is not None: element.getparent().remove(element)
            for key in [key for key in element.attrib if key.startswith(ignorable)]: del element.attrib[key]
    return root

def word_minds(root):
    for cell in root.iter(W + 'tc'):
        last = [node for node in cell if isinstance(node.tag, str)][-1:]
        if not last or last[0].tag not in (W + 'p', W + 'sdt', W + 'customXml'): yield 'a cell does not end with a paragraph'
    for start, end in [('bookmarkStart', 'bookmarkEnd'), ('commentRangeStart', 'commentRangeEnd'), ('permStart', 'permEnd'), ('moveFromRangeStart', 'moveFromRangeEnd'), ('moveToRangeStart', 'moveToRangeEnd')]:
        starts, ends = ([node.get(W + 'id') for node in root.iter(W + name)] for name in (start, end))
        if len(set(starts)) != len(starts): yield f'two {start} with one id'
        if set(starts) != set(ends): yield f'{start} without {end} or the other way around'
    names = [node.get(W + 'name') for node in root.iter(W + 'bookmarkStart')]
    if len(set(names)) != len(names): yield 'two bookmarks with one name'
    depth = 0
    for character in root.iter(W + 'fldChar'):
        depth += {'begin': 1, 'end': -1}.get(character.get(W + 'fldCharType'), 0)
        if depth < 0: yield 'a field ends that has not begun'
    if depth: yield 'a field does not end'

def problems(path):
    archive = zipfile.ZipFile(path)
    names = set(archive.namelist())
    if len(names) != len(archive.namelist()): yield 'two parts with one name', ''
    for name in archive.namelist():
        schema = next((schema for pattern, schema in SCHEMAS if pattern.search(name)), None)
        if not schema and not name.endswith('.xml'): continue
        root = etree.fromstring(archive.read(name), etree.XMLParser(resolve_entities=False, no_network=True, huge_tree=True))
        folder, file = os.path.split(name)
        rels = f'{folder}/_rels/{file}.rels'.lstrip('/')
        targets = {}
        if rels in names:
            for relationship in etree.fromstring(archive.read(rels)):
                targets[relationship.get('Id')] = relationship.get('Target')
                if relationship.get('TargetMode') != 'External':
                    target = relationship.get('Target')
                    to = target[1:] if target.startswith('/') else os.path.normpath(os.path.join(folder, target))
                    if to not in names and not target.startswith('#'): yield f'relationship to a missing part ({re.sub(r"[0-9]+", "#", to)})', name
        for element in root.iter(etree.Element):
            for key, value in element.attrib.items():
                if key.startswith(R) and value and value not in targets: # empty: the layouts of diagrams say that they have no picture
                    yield f'{etree.QName(element).localname}@r:{key[len(R):]} = "rId#" leads nowhere', name
        if name.startswith('word/') and schema:
            for problem in word_minds(root): yield problem, name
        if schema and not schema.validate(as_seen(root)):
            for error in schema.error_log:
                message = re.sub(r"\{[^}]*\}", '', error.message)
                yield re.sub(r"'-?[0-9]+'", "'#'", message)[:260], name

found, example, files = collections.Counter(), {}, 0
for argument in sys.argv[1:]:
    paths = [argument] if os.path.isfile(argument) else [os.path.join(argument, name) for name in sorted(os.listdir(argument))]
    for path in paths:
        files += 1
        try:
            seen = {}
            for problem, part in problems(path): seen.setdefault(problem, part)
        except Exception as error:
            seen = {f'{type(error).__name__}: {error}': ''}
        for problem, part in seen.items():
            found[problem] += 1
            example.setdefault(problem, f'{os.path.basename(path)} {part}')
print(f'{files} files')
for problem, count in found.most_common(80): print(f'{count} × {problem}\n    {example[problem]}')
