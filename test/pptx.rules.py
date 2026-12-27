#!/usr/bin/env python3
# What PowerPoint wants of a file beyond the schemas, which test/pptx.validate.py goes by: that what is named is there, that ids
# are unique and in their range, that tables have as many cells as columns, and that all it does not know is marked so. Whoever
# breaks one of these is offered a repair, or loses something. Files that PowerPoint wrote keep to all of them:
# `./dev light ~/tenoffice/venv/bin/python -I test/pptx.rules.py [--office] <directory or files>`; --office: only those files.
# --json: by file, for test/pptx-strict.corpus.ts.
import collections, json, os, posixpath, re, sys, zipfile
from lxml import etree

NS = {
    'p': 'http://schemas.openxmlformats.org/presentationml/2006/main', 'a': 'http://schemas.openxmlformats.org/drawingml/2006/main',
    'r': 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'c': 'http://schemas.openxmlformats.org/drawingml/2006/chart',
    'dgm': 'http://schemas.openxmlformats.org/drawingml/2006/diagram', 'mc': 'http://schemas.openxmlformats.org/markup-compatibility/2006',
    'p14': 'http://schemas.microsoft.com/office/powerpoint/2010/main', 'ct': 'http://schemas.openxmlformats.org/package/2006/content-types',
    'p188': 'http://schemas.microsoft.com/office/powerpoint/2018/8/main', 'm': 'http://schemas.openxmlformats.org/officeDocument/2006/math',
}
R = '{%s}' % NS['r']
KNOWN = re.compile(r'^http://(schemas\.openxmlformats\.org|www\.w3\.org)/')
TYPE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/'
HIGH = 2 ** 31
CHART_EX = 'http://schemas.microsoft.com/office/drawing/2014/chartex'
CHART_FEATURES = {CHART_EX.replace('2014', date) for date in ('2015/9/8', '2015/10/21', '2016/5/10')}

class File:
    def __init__(self, path):
        self.zip = zipfile.ZipFile(path)
        self.names = [info.filename for info in self.zip.infolist() if not info.is_dir()]
        self.roots = {}
    def root(self, name):
        if name not in self.roots: self.roots[name] = etree.fromstring(self.zip.read(name), etree.XMLParser(resolve_entities=False, no_network=True, huge_tree=True))
        return self.roots[name]
    # { id: (what it is, the part it leads to) }
    def rels(self, name):
        folder, file = posixpath.split(name)
        own = posixpath.join(folder, '_rels', file + '.rels')
        if own not in self.names: return {}
        to = lambda target: target[1:] if target.startswith('/') else posixpath.normpath(posixpath.join(folder, target))
        return {one.get('Id'): (one.get('Type').rsplit('/', 1)[-1], one.get('Target') if one.get('TargetMode') == 'External' else to(one.get('Target'))) for one in self.root(own)}

def all_of(root, path): return root.xpath(path, namespaces=NS)
def twice(values): return [value for value, count in collections.Counter(values).items() if count > 1]

# ---- the package ----

def package(file):
    for name in twice(name.lower() for name in file.names): yield 'two parts of one name', name
    types = file.root('[Content_Types].xml')
    defaults = {one.get('Extension').lower() for one in types if one.tag.endswith('}Default')}
    overrides = [one.get('PartName')[1:] for one in types if one.tag.endswith('}Override')]
    for name in twice(overrides): yield 'two content types for a part', name
    for name in overrides:
        if name not in file.names: yield 'a content type for a part that is not there', name
    for name in file.names:
        if name != '[Content_Types].xml' and name not in overrides and name.rsplit('.', 1)[-1].lower() not in defaults: yield 'a part without a content type', name
        if name.startswith('ppt/') and name.endswith('.xml') and name not in overrides and '/customXml/' not in name: yield 'an xml part whose content type is only that of all xml', name

# What is of a namespace of Microsoft's stands in an extension, in a choice that requires it, or is said to be ignorable.
def foreign(name, root):
    ignorable = {uri for element in root.iter(etree.Element) for prefix in (element.get('{%s}Ignorable' % NS['mc']) or '').split() for uri in [element.nsmap.get(prefix)]}
    if None in ignorable: yield 'a prefix is ignorable that means nothing', name
    def walk(element, allowed):
        tag = etree.QName(element)
        if tag.namespace == NS['mc'] and tag.localname == 'Choice':
            required = [element.nsmap.get(prefix) for prefix in (element.get('Requires') or '').split()]
            if not required or None in required: yield 'a choice requires a prefix that means nothing', name
            # Whoever knows something of PowerPoint's later than that of 2010 knows this too, and PowerPoint does not ask for it: a morph has a p14:dur.
            # The choice requires the chart type (e.g. cx2 for funnel), the chart itself is cx.
            if not CHART_FEATURES.isdisjoint(required): allowed = allowed | {CHART_EX}
            allowed = allowed | set(required) | ({NS['p14']} if any((one or '').startswith(NS['p14'][:49]) for one in required) else set())
        elif tag.localname in ('ext', 'extLst'): return
        elif tag.namespace and not KNOWN.match(tag.namespace) and tag.namespace not in allowed: yield f'{tag.localname} of {tag.namespace} is neither ignorable nor in a choice', name
        for key in element.attrib:
            space = etree.QName(key).namespace
            if space and not KNOWN.match(space) and space not in allowed: yield f'@{etree.QName(key).localname} of {space} is neither ignorable nor in a choice', name
        for child in element.iterchildren(etree.Element): yield from walk(child, allowed)
    if KNOWN.match(etree.QName(root).namespace or ''): yield from walk(root, ignorable - {None})

# ---- the presentation ----

def presentation(file):
    name = next((to for kind, to in file.rels('').values() if kind == 'officeDocument'), 'ppt/presentation.xml')
    root, rels = file.root(name), file.rels(name)
    slides = [(int(one.get('id')), rels.get(one.get(R + 'id'), (None, None))[1]) for one in all_of(root, 'p:sldIdLst/p:sldId')]
    ids = [own for own, _ in slides]
    if twice(ids): yield 'two slides of one id', name
    if any(not 256 <= own < HIGH for own in ids): yield 'the id of a slide out of its range', name
    if twice(to for _, to in slides): yield 'a slide that is there twice', name
    masters = [rels.get(one.get(R + 'id'), (None, None))[1] for one in all_of(root, 'p:sldMasterIdLst/p:sldMasterId')]
    if not masters: yield 'no master', name
    high = [int(one.get('id')) for one in all_of(root, 'p:sldMasterIdLst/p:sldMasterId[@id]')]
    layouts = []
    for master in masters:
        if master not in file.names: continue
        own = file.rels(master)
        listed = [own.get(one.get(R + 'id'), (None, None))[1] for one in all_of(file.root(master), 'p:sldLayoutIdLst/p:sldLayoutId')]
        high += [int(one.get('id')) for one in all_of(file.root(master), 'p:sldLayoutIdLst/p:sldLayoutId[@id]')]
        layouts += listed
        if sorted(map(str, listed)) != sorted(to for kind, to in own.values() if kind == 'slideLayout'): yield 'a master lists other layouts than it has', master
        for layout in listed:
            if layout in file.names and [to for kind, to in file.rels(layout).values() if kind == 'slideMaster'] != [master]: yield 'a layout belongs to another master', layout
        if len([kind for kind, _ in own.values() if kind == 'theme']) != 1: yield 'a master without a theme of its own', master
    themes = [to for part in file.names if re.match(r'^ppt/(slide|notes|handout)Masters/[^/]+$', part) for kind, to in file.rels(part).values() if kind == 'theme']
    if twice(themes): yield 'two masters with one theme', twice(themes)[0]
    if twice(high): yield 'two masters or layouts of one id', name
    if any(not HIGH <= own < 2 ** 32 for own in high): yield 'the id of a master or layout out of its range', name
    if twice(layouts): yield 'a layout that is there twice', str(twice(layouts)[0])
    for _, slide in slides:
        if slide not in file.names: continue
        own = [to for kind, to in file.rels(slide).values() if kind == 'slideLayout']
        if len(own) != 1 or own[0] not in layouts: yield 'a slide without one layout of a master', slide
        for notes in [to for kind, to in file.rels(slide).values() if kind == 'notesSlide']:
            kinds = [kind for kind, _ in file.rels(notes).values()]
            if [to for kind, to in file.rels(notes).values() if kind == 'slide'] != [slide]: yield 'notes of another slide', notes
            if kinds.count('notesMaster') != 1 or not all_of(root, 'p:notesMasterIdLst/p:notesMasterId'): yield 'notes without their master', notes
    for one in all_of(root, './/p14:sectionLst'):
        listed = [int(own.get('id')) for own in all_of(one, './/p14:sldId')]
        if twice(listed): yield 'a slide in two sections', name
        if set(listed) - set(ids): yield 'a section with a slide that is not there', name
        if set(ids) - set(listed): yield 'a slide in no section', name
        if twice(own.get('id') for own in all_of(one, 'p14:section')): yield 'two sections of one id', name
    shows = all_of(root, 'p:custShowLst/p:custShow')
    if twice(one.get('id') for one in shows) or twice(one.get('name') for one in shows): yield 'two shows of one name or id', name
    if any(rels.get(one.get(R + 'id'), (None, None))[1] not in file.names for one in all_of(root, 'p:custShowLst//p:sld')): yield 'a show with a slide that is not there', name
    # comments
    for part in file.names:
        if not re.match(r'^ppt/comments/comment\d+\.xml$', part): continue
        authors = next((to for kind, to in rels.values() if kind == 'commentAuthors'), None)
        known = {one.get('id') for one in file.root(authors)} if authors in file.names else set()
        for one in file.root(part):
            if one.get('authorId') not in known: yield 'a comment of nobody', part
        if twice((one.get('authorId'), one.get('idx')) for one in file.root(part)): yield 'two comments of one number', part

# ---- slides, layouts, masters and notes ----

SHAPE = 'self::p:sp or self::p:pic or self::p:graphicFrame or self::p:grpSp or self::p:cxnSp or self::p:contentPart'
SEEN = './/p:timing[not(ancestor::mc:Fallback)]' # with bounces all of it is there twice
def sheet(name, root):
    for tree in all_of(root, 'p:cSld/p:spTree'):
        # The pictures of embedded objects all have 0 in files of PowerPoint too.
        if twice(one.get('id') for one in tree.iter('{%s}cNvPr' % NS['p']) if one.get('id') != '0' and not any(etree.QName(up).localname == 'Fallback' for up in one.iterancestors())): yield 'two shapes of one id', name
        ids = {one.get('id') for one in tree.iter('{%s}cNvPr' % NS['p'])}
        for one in all_of(tree, './/a:stCxn | .//a:endCxn'):
            if one.get('id') not in ids: yield 'a connector at a shape that is not there', name
        for one in all_of(root, './/p:timing//p:spTgt | .//p:timing//p:inkTgt'):
            if one.get('spid') not in ids: yield 'an animation of a shape that is not there', name
        for one in all_of(root, './/p:timing/p:bldLst/*'):
            if one.get('spid') not in ids: yield 'a build of a shape that is not there', name
            elif not all_of(root, f'.//p:timing//p:cTn[@grpId="{one.get("grpId")}"]//p:spTgt[@spid="{one.get("spid")}"]'): yield f'a build ({etree.QName(one).localname}) without an animation', name
        # The only group that stands by itself is that of the slide.
        for one in all_of(tree, './/p:grpSp[not(p:sp or p:pic or p:graphicFrame or p:grpSp or p:cxnSp or p:contentPart or mc:AlternateContent)]'): yield 'a group with nothing in it', name
    if twice((one.tag, one.get('spid'), one.get('grpId')) for one in all_of(root, f'{SEEN}/p:bldLst/*')): yield 'two builds of one shape', name
    if twice(one.get('id') for one in all_of(root, f'{SEEN}//p:cTn[@id]')): yield 'two times of one id', name
    if len(all_of(root, 'p:transition | mc:AlternateContent[.//p:transition]')) > 1: yield 'two transitions', name
    # PowerPoint itself saves two contents for one place, but never two titles.
    titles = [one for one in all_of(root, 'p:cSld/p:spTree//p:nvPr/p:ph') if one.get('type') in ('title', 'ctrTitle')]
    if name.startswith('ppt/slides/') and len(titles) > 1: yield 'two titles', name

def tables(name, root):
    for table in root.iter('{%s}tbl' % NS['a']):
        columns, rows = len(all_of(table, 'a:tblGrid/a:gridCol')), all_of(table, 'a:tr')
        if not columns or not rows: yield 'a table with no rows or columns', name
        covered = {}
        for i, row in enumerate(rows):
            cells = all_of(row, 'a:tc')
            if len(cells) != columns: yield 'a row with more or fewer cells than there are columns', name
            for j, cell in enumerate(cells):
                wide, high = int(cell.get('gridSpan', 1)), int(cell.get('rowSpan', 1))
                if j + wide > columns or i + high > len(rows): yield 'a cell that reaches beyond the table', name
                for y in range(high):
                    for x in range(wide):
                        if x or y: covered[(i + y, j + x)] = (x > 0, y > 0)
        for i, row in enumerate(rows):
            for j, cell in enumerate(all_of(row, 'a:tc')):
                is_covered = cell.get('hMerge') in ('1', 'true') or cell.get('vMerge') in ('1', 'true')
                if is_covered != ((i, j) in covered): yield 'a cell is covered and nothing covers it, or the other way round', name

def text(name, root):
    for body in root.iter('{%s}txBody' % NS['a'], '{%s}txBody' % NS['p'], '{%s}rich' % NS['c']):
        if not all_of(body, 'a:p'): yield 'a text without a paragraph', name
    for one in all_of(root, './/a:hlinkClick[@action] | .//a:hlinkHover[@action]'):
        if one.get('action').startswith('ppaction://hlinksldjump') and not one.get(R + 'id'): yield 'a link to a slide without one', name

# ---- charts and diagrams ----

def chart(name, root):
    axes = {one.find('c:axId', NS).get('val'): one for one in all_of(root, './/c:plotArea/c:valAx | .//c:plotArea/c:catAx | .//c:plotArea/c:dateAx | .//c:plotArea/c:serAx')}
    if len(axes) != len(all_of(root, './/c:plotArea/*/c:crossAx')): yield 'two axes of one id', name
    for one in axes.values():
        if one.find('c:crossAx', NS).get('val') not in axes: yield 'an axis that crosses none', name
    used = {one.get('val') for one in all_of(root, './/c:plotArea/*[not(c:crossAx)]/c:axId')}
    if used - set(axes): yield 'a plot on axes that are not there', name
    if set(axes) - used: yield 'axes that no plot is on', name
    series = [one for one in all_of(root, './/c:plotArea/*/c:ser')]
    for key in ('idx', 'order'):
        if twice(one.find('c:' + key, NS).get('val') for one in series): yield f'two series of one {key}', name
    if not all_of(root, './/c:plotArea/*[c:ser or c:axId or c:varyColors]'): yield 'a chart without a plot', name
    for one in root.iter('{%s}strCache' % NS['c'], '{%s}numCache' % NS['c'], '{%s}strLit' % NS['c'], '{%s}numLit' % NS['c'], '{%s}lvl' % NS['c']):
        points = [int(point.get('idx')) for point in one.findall('c:pt', NS)]
        count = one.find('c:ptCount', NS)
        if points != sorted(set(points)): yield 'points out of order, or twice', name
        if count is not None and points and points[-1] >= int(count.get('val')): yield 'more points than are counted', name
    for one in series:
        for kind in ('c:dPt', 'c:dLbls/c:dLbl'):
            points = [int(point.find('c:idx', NS).get('val')) for point in one.findall(kind, NS)]
            if points != sorted(set(points)): yield f'{kind[2:]} out of order, or twice', name

# Nor does it open a file with a word among numbers. In the older charts errors may be there.
def numbers(name, root):
    for one in root.xpath('.//*[local-name()="numDim"]//*[local-name()="pt"] | .//c:numCache/c:pt/c:v | .//c:numLit/c:pt/c:v', namespaces=NS):
        said = one.text or ''
        if one.tag.startswith('{%s}' % NS['c']) and said.startswith('#'): continue
        try: float(said or '0')
        except ValueError: yield 'a word among the numbers of a chart', name

def diagram(name, root):
    # PowerPoint saves a point with an equation twice, once with its text for older readers.
    # A connection outside the alternatives must have an endpoint in every version.
    nodes = all_of(root, 'dgm:ptLst/dgm:pt')
    for alternate in all_of(root, 'dgm:ptLst/mc:AlternateContent'):
        versions = [all_of(branch, 'dgm:pt') for branch in all_of(alternate, 'mc:Choice | mc:Fallback')]
        if not versions: continue
        ids = [collections.Counter(node.get('modelId') for node in version) for version in versions]
        if any(version != ids[0] for version in ids[1:]): yield 'different points in alternate versions', name
        common = set(ids[0]).intersection(*ids[1:])
        nodes.extend(one for one in versions[0] if one.get('modelId') in common)
    points = [one.get('modelId') for one in nodes]
    if twice(points + [one.get('modelId') for one in all_of(root, 'dgm:cxnLst/dgm:cxn')]): yield 'two points or connections of one id', name
    known = set(points)
    for one in all_of(root, 'dgm:cxnLst/dgm:cxn'):
        if one.get('srcId') not in known or one.get('destId') not in known: yield 'a connection from or to nowhere', name
        if any(one.get(key) not in (None, '0') and one.get(key) not in known for key in ('parTransId', 'sibTransId')): yield 'a connection with an arrow that is not there', name
    if sum(one.get('type') == 'doc' for one in nodes) != 1: yield 'a diagram without its first point', name

PARTS = [
    (r'^ppt/(slides|slideLayouts|slideMasters|notesSlides|notesMasters|handoutMasters)/[^/]+\.xml$', (sheet, tables, text)),
    (r'^ppt/charts/chart\d*\.xml$', (chart, numbers, text)), (r'^ppt/charts/chartEx\d*\.xml$', (numbers,)), (r'^ppt/diagrams/data\d*\.xml$', (diagram,)),
]
def problems(file):
    yield from package(file)
    yield from presentation(file)
    for name in file.names:
        if not name.endswith('.xml') or name.startswith('customXml/'): continue
        root = file.root(name)
        if name.startswith('ppt/'): yield from foreign(name, root)
        for pattern, rules in PARTS:
            if re.search(pattern, name):
                for rule in rules: yield from rule(name, root)

def is_offices(file):
    return 'docProps/app.xml' in file.names and re.search(rb'<Application>Microsoft (Office |Macintosh )?PowerPoint', file.zip.read('docProps/app.xml')) is not None

if __name__ == '__main__':
    arguments = [one for one in sys.argv[1:] if not one.startswith('--')]
    found, example, files, each = collections.Counter(), {}, 0, {}
    for argument in arguments:
        paths = [argument] if os.path.isfile(argument) else sorted(os.path.join(folder, name) for folder, _, names in os.walk(argument) for name in names if name.lower().endswith(('.pptx', '.ppsx', '.potx', '.pptm')))
        for path in paths:
            seen = {}
            try:
                file = File(path)
                if '--office' in sys.argv and not is_offices(file): continue
                for problem, part in problems(file): seen.setdefault(re.sub(r"[0-9]+", '#', problem) if 'http' not in problem else problem, part)
            except zipfile.BadZipFile: continue
            except Exception as error: seen = {f'{type(error).__name__}: {str(error)[:120]}': ''}
            files += 1
            each[os.path.basename(path)] = seen
            for problem, part in seen.items():
                found[problem] += 1
                example.setdefault(problem, f'{os.path.basename(path)} {part}')
    if '--json' in sys.argv: sys.exit(print(json.dumps(each)))
    print(f'{files} files')
    for problem, count in found.most_common(80): print(f'{count} × {problem}\n    {example[problem]}')
