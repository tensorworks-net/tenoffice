#!/usr/bin/env python3
# Checks the parts of PowerPoint files against ECMA-376's schemas, and that every relationship id that is used leads
# somewhere: `./dev ~/tenoffice/venv/bin/python -I test/pptx.validate.py <directory or files>`. Content in
# mc:AlternateContent is checked as an application sees it that takes the fallback.
import collections, os, re, sys, zipfile
from lxml import etree

SPECS = os.path.expanduser('~/tenoffice/specs/ecma-376/xsd/')
MC = '{http://schemas.openxmlformats.org/markup-compatibility/2006}'
R = '{http://schemas.openxmlformats.org/officeDocument/2006/relationships}'
SCHEMAS = [(re.compile(pattern), etree.XMLSchema(etree.parse(SPECS + file))) for pattern, file in [
    (r'^ppt/(presentation|presProps|viewProps|commentAuthors|(slides|slideLayouts|slideMasters|notesSlides|notesMasters|handoutMasters)/[^/]+|comments/comment\d+|tags/[^/]+)\.xml$', 'Transitional/pml.xsd'),
    (r'^ppt/(tableStyles|theme/[^/]+)\.xml$', 'Transitional/dml-main.xsd'),
    (r'^ppt/charts/chart\d*\.xml$', 'Transitional/dml-chart.xsd'),
    (r'^docProps/app\.xml$', 'Transitional/shared-documentPropertiesExtended.xsd'),
    (r'^docProps/custom\.xml$', 'Transitional/shared-documentPropertiesCustom.xsd'),
    (r'\.rels$', 'OPC/opc-relationships.xsd'),
    (r'^\[Content_Types\]\.xml$', 'OPC/opc-contentTypes.xsd'),
]]

def without_alternates(root):
    for alternate in list(root.iter(MC + 'AlternateContent')):
        fallback, parent = alternate.find(MC + 'Fallback'), alternate.getparent()
        at = parent.index(alternate)
        for i, node in enumerate(list(fallback) if fallback is not None else []): parent.insert(at + i, node)
        parent.remove(alternate)
    return root

def problems(path):
    archive = zipfile.ZipFile(path)
    names = set(archive.namelist())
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
                    if to not in names: yield f'relationship to a missing part ({re.sub(r"[0-9]+", "#", to)})', name
        for element in root.iter(etree.Element):
            for key, value in element.attrib.items():
                if key.startswith(R) and value not in targets:
                    yield f'{etree.QName(element).localname}@r:{key[len(R):]} = "{value and "rId#"}" leads nowhere', name
        if schema and not schema.validate(without_alternates(root)):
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
