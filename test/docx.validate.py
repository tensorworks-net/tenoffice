#!/usr/bin/env python3
# Checks the parts of Word files against ECMA-376's schemas, and that every relationship id that is used leads somewhere:
# `./dev ~/tenoffice/venv/bin/python -I test/docx.validate.py <directory or files>`. What a reader may pass over (mc:Ignorable)
# is passed over, and mc:AlternateContent is checked as an application sees it that takes the fallback, and as one that takes the
# first choice. What Word wants beyond the schemas is in test/docx.rules.py. --json: by file, for test/docx-strict.corpus.ts.
import collections, copy, json, os, re, sys, zipfile
from lxml import etree

SPECS = os.path.expanduser('~/tenoffice/specs/ecma-376/xsd/')
MC = '{http://schemas.openxmlformats.org/markup-compatibility/2006}'
R = '{http://schemas.openxmlformats.org/officeDocument/2006/relationships}'
W = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'
WP = '{http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing}'
WP14 = '{http://schemas.microsoft.com/office/word/2010/wordprocessingDrawing}'
XML_SPACE = '''<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema" targetNamespace="http://www.w3.org/XML/1998/namespace">
<xs:attribute name="space"><xs:simpleType><xs:restriction base="xs:NCName"><xs:enumeration value="default"/><xs:enumeration value="preserve"/></xs:restriction></xs:simpleType></xs:attribute>
</xs:schema>'''

# Shapes, groups and canvases in a text, [MS-ODRAWXML] 2.19 to 2.21: they are in no schema of the standard.
SHAPES = f'''<x:schema xmlns:x="http://www.w3.org/2001/XMLSchema" xmlns="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" targetNamespace="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" elementFormDefault="qualified">
  <x:import namespace="http://schemas.openxmlformats.org/drawingml/2006/main"/><x:import namespace="http://schemas.openxmlformats.org/wordprocessingml/2006/main"/>
  <x:element name="wsp"><x:complexType><x:sequence>
    <x:element name="cNvPr" type="a:CT_NonVisualDrawingProps" minOccurs="0"/>
    <x:choice><x:element name="cNvSpPr" type="a:CT_NonVisualDrawingShapeProps"/><x:element name="cNvCnPr" type="a:CT_NonVisualConnectorProperties"/></x:choice>
    <x:element name="spPr" type="a:CT_ShapeProperties"/><x:element name="style" type="a:CT_ShapeStyle" minOccurs="0"/><x:element name="extLst" type="a:CT_OfficeArtExtensionList" minOccurs="0"/>
    <x:choice minOccurs="0">
      <x:element name="txbx"><x:complexType><x:sequence><x:element ref="w:txbxContent"/><x:element name="extLst" type="a:CT_OfficeArtExtensionList" minOccurs="0"/></x:sequence><x:attribute name="id" type="x:unsignedShort"/></x:complexType></x:element>
      <x:element name="linkedTxbx"><x:complexType><x:sequence><x:element name="extLst" type="a:CT_OfficeArtExtensionList" minOccurs="0"/></x:sequence><x:attribute name="id" type="x:unsignedShort" use="required"/><x:attribute name="seq" type="x:unsignedShort" use="required"/></x:complexType></x:element>
    </x:choice>
    <x:element name="bodyPr" type="a:CT_TextBodyProperties"/>
  </x:sequence><x:attribute name="normalEastAsianFlow" type="x:boolean"/></x:complexType></x:element>
</x:schema>'''
GROUPS = f'''<x:schema xmlns:x="http://www.w3.org/2001/XMLSchema" xmlns="http://schemas.microsoft.com/office/word/2010/wordprocessingGroup" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" targetNamespace="http://schemas.microsoft.com/office/word/2010/wordprocessingGroup" elementFormDefault="qualified">
  <x:import namespace="http://schemas.openxmlformats.org/drawingml/2006/main"/><x:import namespace="http://schemas.openxmlformats.org/drawingml/2006/picture"/><x:import namespace="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"/>
  <x:complexType name="Frame"><x:sequence>
    <x:element name="cNvPr" type="a:CT_NonVisualDrawingProps"/><x:element name="cNvFrPr" type="a:CT_NonVisualGraphicFrameProperties"/><x:element name="xfrm" type="a:CT_Transform2D"/><x:element ref="a:graphic"/><x:element name="extLst" type="a:CT_OfficeArtExtensionList" minOccurs="0"/>
  </x:sequence></x:complexType>
  <x:complexType name="Group"><x:sequence>
    <x:element name="cNvPr" type="a:CT_NonVisualDrawingProps" minOccurs="0"/><x:element name="cNvGrpSpPr" type="a:CT_NonVisualGroupDrawingShapeProps"/><x:element name="grpSpPr" type="a:CT_GroupShapeProperties"/>
    <x:choice minOccurs="0" maxOccurs="unbounded"><x:element ref="wps:wsp"/><x:element name="grpSp" type="Group"/><x:element name="graphicFrame" type="Frame"/><x:element ref="pic:pic"/></x:choice>
    <x:element name="extLst" type="a:CT_OfficeArtExtensionList" minOccurs="0"/>
  </x:sequence></x:complexType>
  <x:element name="wgp" type="Group"/>
</x:schema>'''
CANVASES = f'''<x:schema xmlns:x="http://www.w3.org/2001/XMLSchema" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"
  xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" xmlns:wpg="http://schemas.microsoft.com/office/word/2010/wordprocessingGroup" targetNamespace="http://schemas.microsoft.com/office/word/2010/wordprocessingCanvas" elementFormDefault="qualified">
  <x:import namespace="http://schemas.openxmlformats.org/drawingml/2006/main"/><x:import namespace="http://schemas.openxmlformats.org/drawingml/2006/picture"/>
  <x:import namespace="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"/><x:import namespace="http://schemas.microsoft.com/office/word/2010/wordprocessingGroup"/>
  <x:element name="wpc"><x:complexType><x:sequence>
    <x:element name="bg" type="a:CT_BackgroundFormatting" minOccurs="0"/><x:element name="whole" type="a:CT_WholeE2oFormatting" minOccurs="0"/>
    <x:choice minOccurs="0" maxOccurs="unbounded"><x:element ref="wps:wsp"/><x:element ref="pic:pic"/><x:element ref="wpg:wgp"/><x:element name="graphicFrame" type="wpg:Frame"/></x:choice>
    <x:element name="extLst" type="a:CT_OfficeArtExtensionList" minOccurs="0"/>
  </x:sequence></x:complexType></x:element>
</x:schema>'''
OWN = {'shapes.xsd': SHAPES, 'groups.xsd': GROUPS, 'canvases.xsd': CANVASES}
# All that a text may have in it, for what is in a drawing is only checked if its schema is there too.
TEXT = '<x:schema xmlns:x="http://www.w3.org/2001/XMLSchema">' + ''.join(f'<x:import namespace="{space}" schemaLocation="{place}"/>' for space, place in [
    ('http://schemas.openxmlformats.org/drawingml/2006/main', SPECS + 'Transitional/dml-main.xsd'), ('http://schemas.openxmlformats.org/drawingml/2006/picture', SPECS + 'Transitional/dml-picture.xsd'),
    ('http://schemas.openxmlformats.org/drawingml/2006/chart', SPECS + 'Transitional/dml-chart.xsd'), ('http://schemas.openxmlformats.org/drawingml/2006/diagram', SPECS + 'Transitional/dml-diagram.xsd'),
    ('http://schemas.openxmlformats.org/drawingml/2006/lockedCanvas', SPECS + 'Transitional/dml-lockedCanvas.xsd'), ('http://schemas.openxmlformats.org/wordprocessingml/2006/main', SPECS + 'Transitional/wml.xsd'),
    ('http://schemas.microsoft.com/office/word/2010/wordprocessingShape', SPECS + 'shapes.xsd'), ('http://schemas.microsoft.com/office/word/2010/wordprocessingGroup', SPECS + 'groups.xsd'),
    ('http://schemas.microsoft.com/office/word/2010/wordprocessingCanvas', SPECS + 'canvases.xsd'),
]) + '</x:schema>'

# The schemas import xml:space without saying from where.
class WithXml(etree.Resolver):
    def resolve(self, url, id, context):
        if url.endswith('xml-namespace.xsd'): return self.resolve_string(XML_SPACE, context)
        if not url.startswith('/') or not url.endswith('.xsd'): return None
        if os.path.basename(url) in OWN: return self.resolve_string(OWN[os.path.basename(url)], context, base_url=url)
        text = open(url, encoding='utf-8').read()
        return self.resolve_string(text.replace('namespace="http://www.w3.org/XML/1998/namespace"/>', 'namespace="http://www.w3.org/XML/1998/namespace" schemaLocation="xml-namespace.xsd"/>'), context, base_url=url)

def schema(file):
    parser = etree.XMLParser()
    parser.resolvers.add(WithXml())
    return etree.XMLSchema(etree.fromstring(file, parser, base_url=SPECS + 'text.xsd') if file.startswith('<') else etree.parse(SPECS + file, parser))

SCHEMAS = [(re.compile(pattern), schema(file)) for pattern, file in [
    (r'^word/(document|styles|numbering|settings|fontTable|footnotes|endnotes|comments|header[^/]*|footer[^/]*)\.xml$', TEXT),
    (r'^word/theme/[^/]+\.xml$', 'Transitional/dml-main.xsd'),
    (r'^word/charts/chart\d*\.xml$', 'Transitional/dml-chart.xsd'),
    (r'^word/diagrams/(data|layout|colors|quickStyle|style)\d*\.xml$', 'Transitional/dml-diagram.xsd'),
    (r'^docProps/app\.xml$', 'Transitional/shared-documentPropertiesExtended.xsd'),
    (r'^docProps/custom\.xml$', 'Transitional/shared-documentPropertiesCustom.xsd'),
    (r'\.rels$', 'OPC/opc-relationships.xsd'),
    (r'^\[Content_Types\]\.xml$', 'OPC/opc-contentTypes.xsd'),
]]

KNOWN = re.compile(r'^http://(schemas\.openxmlformats\.org|www\.w3\.org)/|/wordprocessing(Shape|Group|Canvas)$')
def as_seen(root, takes):
    # [MS-ODRAWXML] 5.11 adds a relative position to each axis. Check the
    # corresponding slot in the base schema. ST_Percentage is either an int
    # (checked by posOffset) or a decimal followed by a percent sign.
    for axis in ('H', 'V'):
        for position in root.iter(WP + 'position' + axis):
            for offset in position.iterchildren(WP14 + 'pctPos' + axis + 'Offset'):
                offset.tag = WP + 'posOffset'
                if re.fullmatch(r'-?[0-9]+(\.[0-9]+)?%', offset.text or ''): offset.text = '0'
    # Word writes this value, which the schemas have forgotten. In charts it puts several elements into its own extensions, and they have room for one.
    for fonts in root.iter(W + 'rFonts'):
        if fonts.get(W + 'hint') == 'cs': del fonts.attrib[W + 'hint']
    for extension in root.iter('{http://schemas.openxmlformats.org/drawingml/2006/chart}ext'): del extension[1:]
    ignorable = tuple('{%s}' % root.nsmap[prefix] for prefix in (root.get(MC + 'Ignorable') or '').split() if prefix in root.nsmap)
    root.attrib.pop(MC + 'Ignorable', None)
    for alternate in list(root.iter(MC + 'AlternateContent')):
        taken, parent = alternate.find(MC + takes), alternate.getparent()
        if parent is None: continue
        at = parent.index(alternate)
        for i, node in enumerate(list(taken) if taken is not None else []): parent.insert(at + i, node)
        parent.remove(alternate)
    unknown = lambda tag: tag.startswith(ignorable) if ignorable and tag.startswith('{') else False
    for element in list(root.iter(etree.Element)):
        if element.getparent() is not None and (unknown(element.tag) or (takes == 'Choice' and element.getparent().tag.rpartition('}')[2] != 'ext' and not KNOWN.search(etree.QName(element).namespace or 'http://www.w3.org/'))): element.getparent().remove(element)
        for key in [key for key in element.attrib if unknown(key)]: del element.attrib[key]
    return root

def problems(path, exact=False):
    archive = zipfile.ZipFile(path)
    names = set(archive.namelist())
    for name in archive.namelist():
        schema = next((schema for pattern, schema in SCHEMAS if pattern.search(name)), None)
        if not schema and not name.endswith('.xml'): continue
        try: root = etree.fromstring(archive.read(name), etree.XMLParser(resolve_entities=False, no_network=True, huge_tree=True))
        except etree.XMLSyntaxError as error:
            # A broken part should not hide findings in the others.
            yield f'not XML: {error.msg[:80]}', name
            continue
        folder, file = os.path.split(name)
        rels = f'{folder}/_rels/{file}.rels'.lstrip('/')
        targets = {}
        if rels in names:
            try: relationships = etree.fromstring(archive.read(rels), etree.XMLParser(resolve_entities=False, no_network=True))
            except etree.XMLSyntaxError:
                continue # the .rels part is checked for itself
            for relationship in relationships:
                targets[relationship.get('Id')] = relationship.get('Target')
                if relationship.get('TargetMode') != 'External':
                    target = relationship.get('Target')
                    to = target[1:] if target.startswith('/') else os.path.normpath(os.path.join(folder, target))
                    if to not in names and not target.startswith('#'): yield f'relationship to a missing part ({re.sub(r"[0-9]+", "#", to)})', name
        for element in root.iter(etree.Element):
            for key, value in element.attrib.items():
                if key.startswith(R) and value and value not in targets: # empty: the layouts of diagrams say that they have no picture
                    yield f'{etree.QName(element).localname}@r:{key[len(R):]} = "rId#" leads nowhere', name
        if not schema: continue
        for way, takes in [('', 'Fallback'), ('for who takes the choice: ', 'Choice')] if root.find('.//' + MC + 'AlternateContent') is not None else [('', 'Fallback')]:
            visible = as_seen(copy.deepcopy(root), takes)
            if schema.validate(visible): continue
            errors = collections.Counter(error.message for error in schema.error_log)
            # An out-of-order setting stops the schema validator before it
            # checks that setting's attributes. Also inspect each setting on
            # its own so that saved and original files get the same checks.
            if visible.tag == W + 'settings':
                separate = collections.Counter()
                for item in visible.iterchildren(etree.Element):
                    single = etree.Element(visible.tag, nsmap=visible.nsmap)
                    single.append(copy.deepcopy(item))
                    if not schema.validate(single): separate.update(error.message for error in schema.error_log)
                errors |= separate # count each occurrence only once across the two passes
            for error in errors.elements():
                message = re.sub(r"\{[^}]*\}", '', error)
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
