#!/usr/bin/env python3
# Checks the parts of PowerPoint files against ECMA-376's schemas, and that every relationship id that is used leads
# somewhere: `./dev ~/tenoffice/venv/bin/python -I test/pptx.validate.py <directory or files>`. Content in
# mc:AlternateContent is checked as an application sees it that takes the fallback, and as one that takes the first choice, without
# what the standard does not know. What PowerPoint wants beyond the schemas is in test/pptx.rules.py. --json: by file, for
# test/pptx-strict.corpus.ts.
import collections, copy, json, os, re, sys, zipfile
from lxml import etree

SPECS = os.path.expanduser('~/tenoffice/specs/ecma-376/xsd/')
MC = '{http://schemas.openxmlformats.org/markup-compatibility/2006}'
R = '{http://schemas.openxmlformats.org/officeDocument/2006/relationships}'

# The drawing that Microsoft's applications keep of a diagram, [MS-ODRAWXML] 2.5: it is in no schema of the standard.
DRAWN = f'''<x:schema xmlns:x="http://www.w3.org/2001/XMLSchema" xmlns="http://schemas.microsoft.com/office/drawing/2008/diagram" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" targetNamespace="http://schemas.microsoft.com/office/drawing/2008/diagram" elementFormDefault="qualified">
  <x:import namespace="http://schemas.openxmlformats.org/drawingml/2006/main" schemaLocation="{SPECS}Transitional/dml-main.xsd"/>
  <x:import namespace="http://schemas.openxmlformats.org/drawingml/2006/diagram" schemaLocation="{SPECS}Transitional/dml-diagram.xsd"/>
  <x:complexType name="Shape"><x:sequence>
    <x:element name="nvSpPr"><x:complexType><x:sequence><x:element name="cNvPr" type="a:CT_NonVisualDrawingProps"/><x:element name="cNvSpPr" type="a:CT_NonVisualDrawingShapeProps"/></x:sequence></x:complexType></x:element>
    <x:element name="spPr" type="a:CT_ShapeProperties"/><x:element name="style" type="a:CT_ShapeStyle" minOccurs="0"/><x:element name="txBody" type="a:CT_TextBody" minOccurs="0"/>
    <x:element name="txXfrm" type="a:CT_Transform2D" minOccurs="0"/><x:element name="extLst" type="a:CT_OfficeArtExtensionList" minOccurs="0"/>
  </x:sequence><x:attribute name="modelId" type="dgm:ST_ModelId" use="required"/></x:complexType>
  <x:complexType name="Tree"><x:sequence>
    <x:element name="nvGrpSpPr"><x:complexType><x:sequence><x:element name="cNvPr" type="a:CT_NonVisualDrawingProps"/><x:element name="cNvGrpSpPr" type="a:CT_NonVisualGroupDrawingShapeProps"/></x:sequence></x:complexType></x:element>
    <x:element name="grpSpPr" type="a:CT_GroupShapeProperties"/>
    <x:choice minOccurs="0" maxOccurs="unbounded"><x:element name="sp" type="Shape"/><x:element name="grpSp" type="Tree"/></x:choice><x:element name="extLst" type="a:CT_OfficeArtExtensionList" minOccurs="0"/>
  </x:sequence></x:complexType>
  <x:element name="drawing"><x:complexType><x:sequence><x:element name="spTree" type="Tree"/></x:sequence></x:complexType></x:element>
</x:schema>'''.encode()

SCHEMAS = [(re.compile(pattern), etree.XMLSchema(etree.fromstring(file) if isinstance(file, bytes) else etree.parse(SPECS + file))) for pattern, file in [
    (r'^ppt/(presentation|presProps|viewProps|commentAuthors|(slides|slideLayouts|slideMasters|notesSlides|notesMasters|handoutMasters)/[^/]+|comments/comment\d+|tags/[^/]+)\.xml$', 'Transitional/pml.xsd'),
    (r'^ppt/(tableStyles|theme/[^/]+)\.xml$', 'Transitional/dml-main.xsd'),
    (r'^ppt/charts/chart\d*\.xml$', 'Transitional/dml-chart.xsd'),
    (r'^ppt/diagrams/(data|layout|colors|quickStyle|style)\d*\.xml$', 'Transitional/dml-diagram.xsd'),
    (r'^ppt/diagrams/drawing\d*\.xml$', DRAWN),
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

KNOWN = re.compile(r'^http://(schemas\.openxmlformats\.org|www\.w3\.org)/')
def is_known(name): return name is None or KNOWN.match(name) is not None
def with_choices(root):
    # The drawing schema above checks dsp elements too. Keep its tree when a shape has a formula choice.
    drawing = 'http://schemas.microsoft.com/office/drawing/2008/diagram'
    own = drawing if root.tag == '{%s}drawing' % drawing else None
    for alternate in list(root.iter(MC + 'AlternateContent')):
        choice, parent = alternate.find(MC + 'Choice'), alternate.getparent()
        if parent is None: continue
        at = parent.index(alternate)
        for i, node in enumerate(list(choice) if choice is not None else []): parent.insert(at + i, node)
        parent.remove(alternate)
    for element in list(root.iter(etree.Element)):
        if etree.QName(element).localname == 'ext': continue
        for key in list(element.attrib):
            if not is_known(etree.QName(key).namespace): del element.attrib[key]
        for child in list(element):
            if isinstance(child.tag, str) and etree.QName(child).namespace != own and not is_known(etree.QName(child).namespace): element.remove(child)
    return root

# What Office itself does otherwise, everywhere: the schemas of charts have room for one element in an extension, and it puts
# several into its own; they want the size of a bullet with a percent sign, and it writes thousandths.
def as_office_does(root):
    for extension in root.iter('{http://schemas.openxmlformats.org/drawingml/2006/chart}ext'): del extension[1:]
    for size in root.iter('{http://schemas.openxmlformats.org/drawingml/2006/main}buSzPct'):
        if re.fullmatch(r'[0-9]+', size.get('val', '')): size.set('val', f"{int(size.get('val')) // 1000}%")
    return root

def problems(path, exact=False):
    archive = zipfile.ZipFile(path)
    names = set(archive.namelist())
    for name in archive.namelist():
        schema = next((schema for pattern, schema in SCHEMAS if pattern.search(name)), None)
        if not schema and not name.endswith('.xml'): continue
        try: root = etree.fromstring(archive.read(name), etree.XMLParser(resolve_entities=False, no_network=True, huge_tree=True))
        except etree.XMLSyntaxError as error:
            yield f'not XML: {error.msg[:160]}', name
            continue
        folder, file = os.path.split(name)
        rels = f'{folder}/_rels/{file}.rels'.lstrip('/')
        targets = {}
        if rels in names:
            try: relationships = etree.fromstring(archive.read(rels), etree.XMLParser(resolve_entities=False, no_network=True))
            except etree.XMLSyntaxError: continue # the .rels part is checked for itself
            for relationship in relationships:
                targets[relationship.get('Id')] = relationship.get('Target')
                if relationship.get('TargetMode') != 'External':
                    target = relationship.get('Target')
                    to = target[1:] if target.startswith('/') else os.path.normpath(os.path.join(folder, target))
                    if to not in names and not target.startswith('#'): yield f'relationship to a missing part ({re.sub(r"[0-9]+", "#", to)})', name
        for element in root.iter(etree.Element):
            for key, value in element.attrib.items():
                # PowerPoint too writes none for a click that has an action of its own, and for a shape of SmartArt without a picture.
                if key.startswith(R) and value not in targets and not (value == '' and (element.get('action') or key.endswith('}blip'))):
                    yield f'{etree.QName(element).localname}@r:{key[len(R):]} = "{value and "rId#"}" leads nowhere', name
        if not schema: continue
        # Without any choices both are the same.
        ways = [('', without_alternates)] + ([('for who takes the choice: ', with_choices)] if root.find('.//' + MC + 'AlternateContent') is not None else [])
        for way, taken in ways:
            if schema.validate(as_office_does(taken(copy.deepcopy(root)))): continue
            for error in schema.error_log:
                message = re.sub(r"\{[^}]*\}", '', error.message)
                yield way + (message if exact else re.sub(r"'-?[0-9]+'", "'#'", message)[:260]), name

if __name__ == '__main__':
    found, example, files, each = collections.Counter(), {}, 0, {}
    for argument in [one for one in sys.argv[1:] if one != '--json']:
        paths = [argument] if os.path.isfile(argument) else [os.path.join(argument, name) for name in sorted(os.listdir(argument))]
        for path in paths:
            files += 1
            try:
                seen = {}
                for problem, part in problems(path): seen.setdefault(problem, part)
            except Exception as error:
                seen = {f'{type(error).__name__}: {error}': ''}
            each[os.path.basename(path)] = seen
            for problem, part in seen.items():
                found[problem] += 1
                example.setdefault(problem, f'{os.path.basename(path)} {part}')
    if '--json' in sys.argv: sys.exit(print(json.dumps(each)))
    print(f'{files} files')
    for problem, count in found.most_common(80): print(f'{count} × {problem}\n    {example[problem]}')
