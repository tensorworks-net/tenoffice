# Run with the lab's Python and ECMA-376 schemas. No external documents required.
import io, json, os, runpy, subprocess, sys, tempfile, unittest, zipfile
from pathlib import Path
from lxml import etree

HERE = Path(__file__).resolve().parent
word = runpy.run_path(HERE.parent / 'docx.validate.py')
excel = runpy.run_path(HERE.parent / 'xlsx.validate.py')
slides = runpy.run_path(HERE.parent / 'pptx.rules.py')
MC, W = word['MC'], word['W']
WP, WP14 = word['WP'], word['WP14']
C, C15, X, R, DGM = (excel[tag] for tag in ('C', 'C15', 'X', 'R', 'DGM'))

def findings(script, parts):
    tmp = Path(os.environ.get('LAB', Path.home() / 'tenoffice')) / 'tmp'
    tmp.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=tmp) as directory:
        path = Path(directory) / 'check.zip'
        with zipfile.ZipFile(path, 'w') as package:
            for name, contents in parts.items(): package.writestr(name, contents)
        result = subprocess.check_output([sys.executable, '-I', HERE / 'validate.py', script, path], timeout=20)
        return json.loads(result)[path.name]

class Schemas(unittest.TestCase):
    def test_worksheet_stream_checks_every_row_and_leaves_outside_references_intact(self):
        def scan(xml):
            def check(node): return excel['references'](node, 'sheet.xml', {}, 0, 1, 1)
            result = excel['stream_sheet'](io.BytesIO(xml.encode()), excel['SCHEMAS'][0][1], check)
            if result is None: return None
            root, seen = result
            seen.update(check(root))
            return sorted(seen.elements())
        head = f'<worksheet xmlns="{X[1:-1]}" xmlns:r="{R[1:-1]}"><sheetData>'
        tail = '</sheetData><hyperlinks><hyperlink ref="A1" r:id="rId1"/></hyperlinks></worksheet>'
        row = '<row><c s="1" t="s"><v>2</v></c></row>'
        body = head + row * 3 + tail
        expected = list(excel['references'](etree.fromstring(body), 'sheet.xml', {}, 0, 1, 1))
        self.assertEqual(len(expected), 7)
        self.assertEqual(scan(body), sorted(expected))
        # Schema or syntax errors must take the diagnostic path even when the bad row has already gone.
        self.assertIsNone(scan(head + '<row><unknown/></row>' + row + tail))
        self.assertIsNone(scan(head + row + '<row>' + tail))

    def test_column_count_still_applies_when_width_is_omitted(self):
        marks = runpy.run_path(HERE.parent / 'docx.rules.py')['of_marks']
        def check(second):
            cols = f'<w:cols w:num="2" w:equalWidth="0"><w:col w:w="4000"/>{second}</w:cols>'
            xml = f'<w:document xmlns:w="{W[1:-1]}"><w:body><w:sectPr>{cols}</w:sectPr></w:body></w:document>'
            return list(marks(etree.fromstring(xml)))
        self.assertEqual(check('<w:col/>'), [])
        self.assertEqual(check('<w:col w:w="0"/>'), [])
        self.assertTrue(any('columns' in msg for msg in check('')))
        self.assertTrue(any('columns' in msg for msg in check('<w:col/><w:col/>')))

    def test_smartart_formula_point_has_the_same_id_in_every_version(self):
        def check(choice, fallback):
            root = etree.fromstring(f'''<dgm:dataModel xmlns:dgm="{DGM[1:-1]}" xmlns:mc="{MC[1:-1]}">
                <dgm:ptLst><dgm:pt modelId="1" type="doc"/>
                <mc:AlternateContent><mc:Choice Requires="a14"><dgm:pt modelId="{choice}"/></mc:Choice>
                <mc:Fallback><dgm:pt modelId="{fallback}"/></mc:Fallback></mc:AlternateContent></dgm:ptLst>
                <dgm:cxnLst><dgm:cxn srcId="1" destId="2" modelId="3"/></dgm:cxnLst></dgm:dataModel>''')
            return [what for what, _ in slides['diagram']('data1.xml', root)]
        self.assertEqual(check(2, 2), [])
        for ids in [(4, 2), (2, 4), (4, 4)]:
            self.assertIn('a connection from or to nowhere', check(*ids))
        self.assertIn('two points or connections of one id', check(3, 3))

    def test_smartart_choice_keeps_the_drawing_for_schema_validation(self):
        def check(choice):
            key = 'ppt/diagrams/drawing1.xml'
            return findings('pptx.validate.py', {key:
                f'<dsp:drawing xmlns:dsp="http://schemas.microsoft.com/office/drawing/2008/diagram" xmlns:mc="{MC[1:-1]}">'
                '<dsp:spTree><dsp:nvGrpSpPr><dsp:cNvPr id="0" name=""/><dsp:cNvGrpSpPr/></dsp:nvGrpSpPr>'
                f'<mc:AlternateContent><mc:Choice Requires="dsp">{choice}</mc:Choice>'
                '<mc:Fallback><dsp:grpSpPr/></mc:Fallback></mc:AlternateContent></dsp:spTree></dsp:drawing>'})
        self.assertEqual(check('<dsp:grpSpPr/>'), [])
        self.assertTrue(any('grpSpPr' in item['what'] for item in check('<dsp:spPr/>')))

    def test_relative_positions_must_be_on_the_right_axis(self):
        def offset(axis, relative, value):
            root = etree.Element(WP + 'position' + axis, nsmap={'wp14': WP14[1:-1]})
            root.set(MC + 'Ignorable', 'wp14')
            etree.SubElement(root, WP14 + 'pctPos' + relative + 'Offset').text = value
            return word['as_seen'](root, 'Choice').findtext(WP + 'posOffset')
        self.assertEqual(offset('V', 'V', '-1000'), '-1000')
        self.assertEqual(offset('H', 'H', '97.5%'), '0')
        self.assertIsNone(offset('V', 'H', '0'))
        self.assertEqual(offset('V', 'V', 'invalid%'), 'invalid%')

    def test_single_setting_is_checked_even_when_order_already_fails(self):
        key = 'word/settings.xml'
        malformed = '<w:documentProtection w:cryptAlgorithmSid=""/>'
        def check(body):
            issues = findings('docx.validate.py', {key: f'<w:settings xmlns:w="{W[1:-1]}">{body}</w:settings>'})
            return [item['count'] for item in issues if 'cryptAlgorithmSid' in item['what']]
        self.assertEqual(check(malformed), [1])
        self.assertEqual(check('<w:compat/>' + malformed), [1])

    def test_broken_xml_does_not_mask_a_second_part_or_combine_values(self):
        findings_by_part = findings('docx.validate.py', {
            'word/document.xml': '<bad>',
            'word/numbering.xml': f'<w:numbering xmlns:w="{W[1:-1]}">' + ''.join(
                f'<w:abstractNum w:abstractNumId="{i}"><w:nsid w:val="{n}"/></w:abstractNum>'
                for i, n in enumerate((1, 1, 2))) + '</w:numbering>',
        })
        self.assertEqual({p['detail'] for p in findings_by_part}, {'word/document.xml', 'word/numbering.xml'})
        self.assertEqual(sorted(p['count'] for p in findings_by_part if 'nsid' in p['what']), [1, 2])

    def test_local_ignorable_does_not_remove_a_siblings_properties(self):
        root = etree.Element(X + 'worksheet', nsmap={'local': 'urn:local'})
        for _ in range(2):
            node = etree.SubElement(root, X + 'sheetPr')
            node.set('{urn:local}property', '1')
            etree.SubElement(node, '{urn:local}child')
        root[0].set(MC + 'Ignorable', 'local')
        excel['as_seen'](root)
        self.assertFalse(root[0].attrib)
        self.assertEqual(len(root[0]), 0)
        self.assertEqual(root[1].get('{urn:local}property'), '1')
        self.assertEqual(len(root[1]), 1)

    def test_only_chart_label_properties_share_an_extension(self):
        def children(parent, other, uri='{CE6537A1-D6FC-4f65-9D91-7224C49458BB}'):
            root = etree.Element(C + parent)
            ext = etree.SubElement(etree.SubElement(root, C + 'extLst'), C + 'ext', uri=uri)
            etree.SubElement(ext, C15 + 'showDataLabelsRange')
            etree.SubElement(ext, C15 + other)
            excel['as_seen'](root)
            return len(ext)
        self.assertEqual(children('dLbls', 'leaderLines'), 1)
        self.assertEqual(children('dLbl', 'xForSave'), 1)
        self.assertEqual(children('dLbl', 'leaderLines'), 2)
        self.assertEqual(children('dLbls', 'unknown'), 2)
        self.assertEqual(children('dLbls', 'leaderLines', 'other'), 2)
        self.assertEqual(children('plotArea', 'leaderLines'), 2)

    def test_an_empty_relationship_slot_is_specific_to_diagram_shapes(self):
        parts = {'xl/diagrams/layout1.xml':
                 f'<dgm:layoutDef xmlns:dgm="{DGM[1:-1]}" xmlns:r="{R[1:-1]}">'
                 '<dgm:shape r:blip=""/><dgm:shape r:id=""/><dgm:other r:blip=""/></dgm:layoutDef>'}
        found = findings('xlsx.validate.py', parts)
        self.assertEqual({p['what'].split(' = ')[0] for p in found}, {'shape@r:id', 'other@r:blip'})

if __name__ == '__main__': unittest.main()
