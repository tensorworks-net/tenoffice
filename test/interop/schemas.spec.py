# Run with the lab's Python and ECMA-376 schemas. No external documents required.
import json, os, runpy, subprocess, sys, tempfile, unittest, zipfile
from pathlib import Path
from lxml import etree

HERE = Path(__file__).resolve().parent
word = runpy.run_path(HERE.parent / 'docx.validate.py')
excel = runpy.run_path(HERE.parent / 'xlsx.validate.py')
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
