// The kinds of diagrams there are to choose from, each as the program that lays it out. They go by the names that Office has
// for its own of the same look, so that it knows them again. How large things are to each other was measured in its drawings.
import { xml, type XmlElement } from '../../../package/xml.ts';
import { box, by, each, eitherWay, says, space, then, thenAround, when, yields, type Definition } from './definition.ts';

const DIR = { dir: undefined, resizeHandles: 'exact' }, BULLETS = { bulletEnabled: 1 }, HEADING = { chMax: 0, bulletEnabled: 1 };
const margins = (aside: number, upright: number): readonly string[] => [`lMarg = primFontSz * ${aside}`, `rMarg = primFontSz * ${aside}`, `tMarg = primFontSz * ${upright}`, `bMarg = primFontSz * ${upright}`];
const SHRINKS = yields('primFontSz 5');
const nodes = (...content: readonly XmlElement[]): XmlElement => each('ch', 'node', {}, ...content);
// For the child of this number, or if there are not so many the other.
const ofChild = (nth: number, content: XmlElement, none?: XmlElement): XmlElement => {
  const one = each('ch', 'node', { st: nth, cnt: 1 }, content);
  return none ? when(`cnt ch node >= ${nth}`, [one], [none]) : one;
};
const HAS_CHILDREN = 'cnt ch node >= 1';

// ---- lists ----

const blocks: Definition = {
  id: 'default', title: 'Basic Block List', category: 'list',
  root: () => box('diagram', eitherWay('snake', { grDir: 'tL', flowDir: 'row', contDir: 'sameDir', off: 'ctr' }, { grDir: 'tR' }), { variables: DIR },
    says('w ch:node = w', 'h ch:node = w ch:node * 0.6', 'w ch:sibTrans = w ch:node * 0.1', 'sp = w ch:sibTrans', 'primFontSz ch:node equ 65'),
    nodes(
      box('node', by('tx'), { label: 'node1', shape: 'rect', shows: 'desOrSelf', variables: BULLETS }, says(...margins(0.3, 0.3)), SHRINKS),
      then(space('sibTrans')))),
};

const bulletList: Definition = {
  id: 'vList2', title: 'Vertical Bullet List', category: 'list',
  root: () => box('linear', by('lin', { linDir: 'fromT', vertAlign: 'mid' }), { variables: { animLvl: 'lvl', resizeHandles: 'exact' } },
    says('w ch:parentText = w', 'h ch:parentText = primFontSz ch:parentText * 0.52', 'w ch:childText = w', 'h ch:childText = primFontSz ch:parentText * 0.46', 'h ch:spacer = primFontSz ch:parentText * 0.08',
      'primFontSz ch:parentText equ 65', 'secFontSz ch:childText = primFontSz ch:parentText'),
    yields('primFontSz ch:parentText 5'),
    nodes(
      box('parentText', by('tx', { parTxLTRAlign: 'l' }), { label: 'node1', shape: 'roundRect', shows: 'self', variables: HEADING }, says(...margins(0.3, 0.3)), yields('h INF')),
      when(HAS_CHILDREN,
        [box('childText', by('tx', { stBulletLvl: 1, lnSpAfChP: 20 }), { label: 'revTx', shape: 'rect', shows: 'des', variables: BULLETS },
          says('primFontSz = secFontSz', 'lMarg = w * 0.09', 'tMarg = primFontSz * 0.1', 'bMarg = primFontSz * 0.1'), yields('h INF'))],
        [then(space('spacer'))]))),
};

const bulletColumns: Definition = {
  id: 'hList1', title: 'Horizontal Bullet List', category: 'list',
  root: () => box('Name0', eitherWay('lin', { linDir: 'fromL', nodeVertAlign: 't' }, { linDir: 'fromR' }), { variables: { dir: undefined, animLvl: 'lvl', resizeHandles: 'exact' } },
    says('w ch:composite = w', 'w ch:space = w ch:composite * 0.14', 'h des:parTx = primFontSz des:parTx * 0.8', 'primFontSz des:parTx equ 65', 'secFontSz des:desTx = primFontSz des:parTx', 'h des:parTx lte w ch:composite * 0.4', 'h des:desTx = primFontSz des:parTx * 1.22', 'h des:desTx equ'),
    yields('primFontSz des:parTx 5'),
    nodes(
      box('composite', by('composite'), {}, says('w ch:parTx = w', 'w ch:desTx = w', 't ch:desTx = h ch:parTx'), yields('h INF'),
        box('parTx', by('tx'), { label: 'alignNode1', shape: 'rect', shows: 'self', variables: HEADING }, says(...margins(0.56, 0.32)), yields('h INF')),
        box('desTx', by('tx', { stBulletLvl: 1 }), { label: 'alignAccFollowNode1', shape: 'rect', shows: 'des', variables: BULLETS },
          says('primFontSz = secFontSz', 'lMarg = primFontSz * 0.42', 'tMarg = primFontSz * 0.42', 'rMarg = primFontSz * 0.56', 'bMarg = primFontSz * 0.63'), yields('h INF'))),
      then(space('space')))),
};

const blockRows: Definition = {
  id: 'vList5', title: 'Vertical Block List', category: 'list',
  root: () => box('Name0', eitherWay('lin', { linDir: 'fromT', nodeHorzAlign: 'l' }, { linDir: 'fromT', nodeHorzAlign: 'r' }), { variables: { dir: undefined, animLvl: 'lvl', resizeHandles: 'exact' } },
    says('h ch:linNode = h', 'w ch:linNode = w', 'h ch:sp = h ch:linNode * 0.05', 'primFontSz des:parentText equ 65', 'secFontSz des:descendantText equ 65'),
    nodes(
      box('linNode', eitherWay('lin', { linDir: 'fromL' }, { linDir: 'fromR' }), {},
        says('w ch:parentText = w * 0.36', 'w ch:descendantText = w * 0.64', 'h ch:parentText = h', 'h ch:descendantText = h * 0.8'),
        box('parentText', by('tx'), { label: 'node1', shape: 'roundRect', shows: 'self', variables: { chMax: 1, bulletEnabled: 1 } }, says(...margins(0.3, 0.15)), SHRINKS),
        when(HAS_CHILDREN, [when('var dir = norm', [beside(90)], [beside(-90)])])),
      then(space('sp')))),
};

const beside = (turn: number): XmlElement => box('descendantText', by('tx', { stBulletLvl: 1, txAnchorVertCh: 'mid' }), { label: 'alignAccFollowNode1', shape: 'round2SameRect', turn, shows: 'des', variables: BULLETS },
  says('primFontSz = secFontSz', ...margins(0.3, 0.15)), yields('secFontSz 5'));

// ---- processes ----

const ARROW = { begPts: 'auto', endPts: 'auto' };
// An arrow to the next one, with the text of the transition on it.
const arrow = (name: string, parameters: Readonly<Record<string, string>> = ARROW, ...constraints: readonly string[]): XmlElement =>
  box(name, by('conn', parameters), { label: 'sibTrans2D1', shape: 'conn', shows: 'self' }, says(...constraints),
    box('connectorText', by('tx', { autoTxRot: 'grav' }), { label: 'sibTrans2D1', shape: 'conn', unseen: true, shows: 'self' }, says('lMarg = 0', 'rMarg = 0', 'tMarg = 0', 'bMarg = 0'), SHRINKS));
const rounded = (name: string, adjust = 0.1): XmlElement => box(name, by('tx'), { label: 'node1', shape: 'roundRect', adjust: { 1: adjust }, shows: 'desOrSelf', variables: BULLETS }, says(...margins(0.3, 0.3)), yields('primFontSz 18', 'h INF', 'primFontSz 5'));

const process: Definition = {
  id: 'process1', title: 'Basic Process', category: 'process',
  root: () => box('Name0', eitherWay('lin', { linDir: 'fromL' }, { linDir: 'fromR' }), { variables: DIR },
    says('w ch@node = w', 'h ch@node = w ch@node * 0.6', 'h ch@node equ', 'w ch@sibTrans = w ch@node * 0.4', 'primFontSz ch@node equ 65', 'primFontSz des:connectorText equ 55', 'primFontSz des:connectorText lte primFontSz ch@node'),
    nodes(rounded('node'), then(arrow('sibTrans', ARROW, 'h = w * 0.62', 'connDist', 'begPad = connDist * 0.25', 'endPad = connDist * 0.22')))),
};

const chevrons: Definition = {
  id: 'chevron1', title: 'Basic Chevron Process', category: 'process',
  root: () => box('Name0', eitherWay('lin', { linDir: 'fromL', nodeVertAlign: 't' }, { linDir: 'fromR' }), { variables: { dir: undefined, animLvl: 'lvl', resizeHandles: 'exact' } },
    when('cnt des node >= 1', [
      when('cnt ch,ch node,node >= 1',
        [says('w ch:composite = w', 'w ch:space = -6', 'h des:parTx = primFontSz des:parTx * 1.5', 'primFontSz des:parTx equ 65', 'secFontSz des:desTx = primFontSz des:parTx', 'h des:desTx = primFontSz des:parTx * 0.5', 'h des:desTx equ'), yields('w ch:composite 0', 'primFontSz des:parTx 5')],
        [says('w ch:parTxOnly = w', 'h ch:parTxOnly = w ch:parTxOnly * 0.4', 'w ch:space = w ch:parTxOnly * -0.1', 'primFontSz ch:parTxOnly equ 65')]),
    ]),
    nodes(
      when('cnt root,ch,ch all,node,node >= 1',
        [box('composite', by('composite'), {}, when('var dir = norm', [says(...UNDER)], [says(...UNDER, 'l ch:desTx = w * 0.2')]), yields('h INF'),
          chevron('parTx', 'self', yields()),
          when(HAS_CHILDREN, [box('desTx', by('tx', { stBulletLvl: 1 }), { label: 'revTx', shape: 'rect', shows: 'des', variables: BULLETS }, says('primFontSz = secFontSz', 'lMarg = 0', 'rMarg = 0', 'tMarg = 0', 'bMarg = 0'), yields('h INF'))]))],
        [chevron('parTxOnly', 'desOrSelf', SHRINKS)]),
      then(space('space')))),
};
const UNDER = ['w ch:parTx = w', 'w ch:desTx = w * 0.8', 't ch:desTx = h ch:parTx * 1.125'];
const chevron = (name: string, shows: string, rules: XmlElement): XmlElement => when('var dir = norm',
  [box(name, by('tx'), { label: 'node1', shape: 'chevron', shows, variables: HEADING }, says('lMarg = primFontSz * 0.315', 'rMarg = primFontSz * 0.105', 'tMarg = primFontSz * 0.105', 'bMarg = primFontSz * 0.105'), rules)],
  [box(name, by('tx'), { label: 'node1', shape: 'chevron', turn: 180, shows, variables: HEADING }, says('lMarg = primFontSz * 0.105', 'rMarg = primFontSz * 0.315', 'tMarg = primFontSz * 0.105', 'bMarg = primFontSz * 0.105'), rules)]);

const LARGE = ['h ch:textNode = h', 'primFontSz ch:textNode equ 65'];
const alongArrow: Definition = {
  id: 'hProcess9', title: 'Continuous Block Process', category: 'process',
  root: () => box('CNodes', by('composite', { horzAlign: 'ctr', vertAlign: 'mid' }), { variables: { dir: undefined, resizeHandles: 'exact' } },
    says('w ch:arrow = w * 0.85', 'h ch:arrow = h', 'ctrX ch:arrow = w * 0.5', 'ctrY ch:arrow = h * 0.5', 'w ch:linearProcess = w', 'h ch:linearProcess = h * 0.4', 'ctrX ch:linearProcess = w * 0.5', 'ctrY ch:linearProcess = h * 0.5'),
    when('var dir = norm', [box('arrow', by('sp'), { label: 'bgShp', shape: 'rightArrow' })], [box('arrow', by('sp'), { label: 'bgShp', shape: 'leftArrow' })]),
    box('linearProcess', eitherWay('lin', { linDir: 'fromL' }, { linDir: 'fromR' }), {},
      // Few are not to become as wide as there is room.
      when('cnt ch node <= 3', [says('w ch:textNode = w * 0.3', 'w ch:sibTrans = w * 0.05', ...LARGE)], [says('w ch:textNode = w', 'w ch:sibTrans = w ch:textNode * 0.05', ...LARGE)]),
      nodes(box('textNode', by('tx'), { label: 'node1', shape: 'roundRect', shows: 'desOrSelf', variables: BULLETS }, says(...margins(0.3, 0.3)), SHRINKS), then(space('sibTrans'))))),
};

const down: Definition = {
  id: 'process2', title: 'Vertical Process', category: 'process',
  root: () => box('linearFlow', by('lin', { linDir: 'fromT' }), { variables: { resizeHandles: 'exact' } },
    says('h ch:node = h', 'w ch:node = h ch:node * 1.8', 'h ch:sibTrans = h ch:node * 0.5', 'primFontSz ch:node equ 65', 'primFontSz des:connectorText equ 55', 'primFontSz des:connectorText lte primFontSz ch:node'),
    nodes(
      box('node', by('tx', { txAnchorVertCh: 'mid' }), { label: 'node1', shape: 'roundRect', adjust: { 1: 0.1 }, shows: 'desOrSelf', variables: BULLETS }, says(...margins(0.3, 0.3)), SHRINKS),
      then(arrow('sibTrans', { begPts: 'bCtr', endPts: 'tCtr' }, 'w = h * 0.9', 'connDist', 'begPad = connDist * 0.125', 'endPad = connDist * 0.125')))),
};

// ---- cycles ----

const cycle: Definition = {
  id: 'cycle2', title: 'Basic Cycle', category: 'cycle',
  root: () => box('cycle', eitherWay('cycle', { stAng: 0, spanAng: 360 }, { spanAng: -360 }), { variables: DIR },
    says('w ch@node = w', 'sibSp = w ch@node * 0.5', 'primFontSz ch@node equ 65', 'primFontSz des:connectorText equ 55', 'primFontSz des:connectorText lte primFontSz ch@node'),
    nodes(
      box('node', by('tx', { txAnchorVertCh: 'mid' }), { label: 'node1', shape: 'ellipse', shows: 'desOrSelf', variables: BULLETS }, says('h = w', ...margins(0.1, 0.1)), SHRINKS),
      when('cnt par,ch doc,node > 1', [thenAround(arrow('sibTrans', ARROW, 'h = w * 0.3375', 'connDist', 'begPad = connDist * 0.25', 'endPad = connDist * 0.22'))]))),
};

const radial: Definition = {
  id: 'radial1', title: 'Basic Radial', category: 'cycle',
  root: () => box('cycle', when('cnt ch,ch node,node = 1', [eitherWay('cycle', { stAng: 90, spanAng: 360, ctrShpMap: 'fNode' }, { stAng: -90 })],
    [eitherWay('cycle', { stAng: 0, spanAng: 360, ctrShpMap: 'fNode' }, { spanAng: -360 })]), { variables: { chMax: 1, dir: undefined, animLvl: 'ctr', resizeHandles: 'exact' } },
    says('w ch:centerShape = w', 'w ch:node = w ch:centerShape', 'sp = w ch:centerShape * 0.3', 'sibSp = w ch:centerShape * 0.05', 'primFontSz ch:centerShape = 65', 'primFontSz ch:node equ 65', 'primFontSz ch:node lte primFontSz ch:centerShape'),
    each('ch', 'node', { cnt: 1 },
      box('centerShape', by('tx'), { label: 'node0', shape: 'ellipse', shows: 'self', variables: { chMax: 7 } }, says('h = w', ...margins(0.05, 0.05)), SHRINKS),
      each('ch', 'all', {},
        each('self', 'parTrans', {}, box('parTrans', by('conn', { dim: '1D', begPts: 'auto', endPts: 'auto', begSty: 'noArr', endSty: 'noArr', srcNode: 'centerShape' }), { label: 'parChTrans1D2', shape: 'conn', shows: 'self' }, says('connDist', 'begPad = 0', 'endPad = 0'))),
        each('self', 'node', {}, box('node', by('tx', { txAnchorVertCh: 'mid' }), { label: 'node1', shape: 'ellipse', shows: 'desOrSelf', variables: BULLETS }, says('h = w', ...margins(0.05, 0.05)), SHRINKS))))),
};

// ---- hierarchies ----

const line = (label: string, parameters: Readonly<Record<string, string>>): XmlElement => each('precedSib', 'parTrans', { st: -1, cnt: 1 },
  box('line', by('conn', { dim: '1D', begSty: 'noArr', endSty: 'noArr', ...parameters }), { label, shape: 'conn', behind: -99999, shows: 'self' }, says('begPad = 0', 'endPad = 0')));
const again = (name: string): XmlElement => ({ ...each('ch', 'node', {}), attributes: { name: `again ${name}`, ref: name } });
// What there is of each level, by the number that its label has: 2 right below the first, and 4 for all from there on.
const byLevel = (make: (level: number) => readonly XmlElement[]): XmlElement => when('depth self node <= 2', make(2), [when('depth self node <= 3', make(3), make(4))]);

// How far levels, and those of one level, are from each other.
const apart = (levels: string, beside: string): readonly string[] => [`sp = ${levels}`, `sp des = ${levels}`, `sibSp = ${beside}`, `sibSp des = ${beside}`];

// How those below a box hang: side by side, on both sides of the line that comes from it, or on one side.
const HANGING = {
  std: ['tCtrCh', { linDir: 'fromL' }, 'tCtr'], hang: ['tCtrCh', { linDir: 'fromL', secLinDir: 'fromT', chAlign: 't' }, 'midL midR'],
  l: ['tR', { linDir: 'fromT', chAlign: 'r' }, 'midR'], r: ['tL', { linDir: 'fromT', chAlign: 'l' }, 'midL'],
} as const;
type Hanging = keyof typeof HANGING;
// As somebody has said, for the box itself or, with `of`, for the one above it. Else side by side, but the lowest on the right
// of their line, unless they are right below the first.
const hung = (make: (hanging: Hanging) => readonly XmlElement[], automatic: readonly XmlElement[]): XmlElement =>
  when('var hierBranch = std', make('std'), [when('var hierBranch = hang', make('hang'), [when('var hierBranch = l', make('l'), [when('var hierBranch = r', make('r'), automatic)])])]);
const lowest = (of: 'self' | 'par', make: (hanging: Hanging) => readonly XmlElement[]): readonly XmlElement[] =>
  [when(`cnt ${of},ch,ch node,node,node >= 1`, make('std'), [when(`depth self node <= ${of === 'self' ? 1 : 2}`, make('std'), make('r'))])];

// The connector is what lines come from: near the side on which those below hang.
const person = (label: string): XmlElement => box('rootComposite', by('composite'), {},
  hung(besideText, lowest('self', besideText)),
  box('rootText', by('tx'), { label, shape: 'rect', shows: 'self', variables: { chPref: 3 } }, says(...margins(0.05, 0.05)), SHRINKS),
  box('rootConnector', by('sp'), { label, shape: 'rect', unseen: true, shows: 'self' }));
const besideText = (hanging: Hanging): readonly XmlElement[] => [says('w ch:rootText = w', 'h ch:rootText = h', 'h ch:rootConnector = h',
  ...(hanging === 'r' ? ['w ch:rootConnector = w * 0.2'] : hanging === 'l' ? ['w ch:rootConnector = w * 0.2', 'l ch:rootConnector = w * 0.8'] : ['w ch:rootConnector = w']))];
const PEOPLE = [again('below'), again('helpers')];
const tree = (name: string, looks: XmlElement, helpers: readonly XmlElement[], others: readonly XmlElement[]): XmlElement => {
  const aligned = (hanging: Hanging): readonly XmlElement[] => [by('hierRoot', { hierAlign: HANGING[hanging][0] }), ...(hanging === 'l' || hanging === 'r' ? [says('alignOff = 0.25')] : [])];
  const inRow = (hanging: Hanging): readonly XmlElement[] => [below(HANGING[hanging][1])];
  const { children, ...node } = box(name, by('composite'), { variables: { hierBranch: 'init' } });
  return {
    ...node, children: [
      ...children.filter((one) => typeof one === 'object' && 'name' in one && one.name === 'dgm:varLst'),
      hung(aligned, lowest('self', aligned)), xml('dgm:shape'), xml('dgm:presOf'), looks,
      container('others', hung(inRow, lowest('self', inRow)), others), container('assistants', below({ linDir: 'fromL', secLinDir: 'fromT' }), helpers),
    ],
  };
};
const below = ({ linDir, ...more }: Readonly<Record<string, string>>): XmlElement => (linDir === 'fromT' ? by('hierChild', { linDir, ...more }) : eitherWay('hierChild', { linDir: 'fromL', ...more }, { linDir: 'fromR' }));
const container = (name: string, algorithm: XmlElement, content: readonly XmlElement[]): XmlElement => box(name, algorithm, {}, ...content);
const BENT = { connRout: 'bend', bendPt: 'end', begPts: 'bCtr' }, FROM_TEXT = { ...BENT, srcNode: 'rootConnector' };

const organization: Definition = {
  id: 'orgChart1', title: 'Organization Chart', category: 'hierarchy',
  root: () => box('hierChild1', eitherWay('hierChild', { linDir: 'fromL' }, { linDir: 'fromR' }), { variables: { orgChart: 1, chPref: 1, dir: undefined, animOne: 'branch', animLvl: 'lvl', resizeHandles: 'rel' } },
    says('w des:rootComposite = w', 'h des:rootComposite = w des:rootComposite * 0.5', ...apart('w des:rootComposite * 0.21', 'w des:rootComposite * 0.21'), 'primFontSz des:rootText equ 65'),
    nodes(tree('hierRoot1', person('node0'),
      [each('ch', 'asst', { name: 'helpers' }, line('parChTrans1D2', { ...FROM_TEXT, endPts: 'midL midR' }), tree('hierRoot3', person('asst0'), PEOPLE.slice(1), PEOPLE.slice(0, 1)))],
      [each('ch', 'nonAsst', { name: 'below' },
        byLevel((level) => [hung((hanging) => [line(`parChTrans1D${level}`, { ...FROM_TEXT, endPts: HANGING[hanging][2] })], lowest('par', (hanging) => [line(`parChTrans1D${level}`, { ...FROM_TEXT, endPts: HANGING[hanging][2] })]))]),
        tree('hierRoot2', byLevel((level) => [person(`node${level}`)]), PEOPLE.slice(1), PEOPLE.slice(0, 1)))]))),
};

const card = (level: number): XmlElement => box('composite', by('composite'), {}, says('w ch:background = w * 0.9', 'h ch:background = h * 0.8575', 'w ch:text = w * 0.9', 'h ch:text = h * 0.8575', 'l ch:text = w * 0.1', 't ch:text = h * 0.1425'),
  box('background', by('sp'), { label: `node${level}`, shape: 'roundRect', adjust: { 1: 0.1 }, shows: 'self' }),
  box('text', by('tx'), { label: `fgAcc${level}`, shape: 'roundRect', adjust: { 1: 0.1 }, shows: 'self', variables: { chPref: 3 } }, says(...margins(0.3, 0.3)), SHRINKS));
const simple = (name: string, align: string, looks: XmlElement, content: readonly XmlElement[]): XmlElement =>
  box(name, by('hierRoot', { hierAlign: align }), {}, looks, box('hierChild', below({ linDir: align === 'tCtrCh' ? 'fromL' : 'fromT' }), {}, ...content));

const hierarchy: Definition = {
  id: 'hierarchy1', title: 'Hierarchy', category: 'hierarchy',
  root: () => box('hierChild1', eitherWay('hierChild', { linDir: 'fromL' }, { linDir: 'fromR' }), { variables: { chPref: 1, dir: undefined, animOne: 'branch', animLvl: 'lvl', resizeHandles: undefined } },
    says('w des:composite = w', 'h des:composite = w des:composite * 0.667', ...apart('h des:composite * 0.25', 'w des:composite * 0.1'), 'primFontSz des:text equ 65'),
    nodes(simple('hierRoot1', 'tCtrCh', card(0), [each('ch', 'node', { name: 'below' },
      byLevel((level) => [line(`parChTrans1D${level}`, { ...BENT, endPts: 'tCtr', srcNode: 'background', dstNode: 'background' })]), simple('hierRoot2', 'tCtrCh', byLevel((level) => [card(level)]), [again('below')]))]))),
};

const slab = (label: string): XmlElement => box('LevelTextShape', by('tx'), { label, shape: 'roundRect', adjust: { 1: 0.1 }, shows: 'self', variables: { chPref: 3 } }, says(...margins(0.05, 0.05)), SHRINKS);
const sideways: Definition = {
  id: 'hierarchy2', title: 'Horizontal Hierarchy', category: 'hierarchy',
  root: () => box('diagram', by('hierChild', { linDir: 'fromT' }), { variables: { chPref: 1, dir: undefined, animOne: 'branch', animLvl: 'lvl', resizeHandles: 'exact' } },
    says('h des:LevelTextShape = h', 'w des:LevelTextShape = h des:LevelTextShape * 2', ...apart('w des:LevelTextShape * 0.4', 'h des:LevelTextShape * 0.15'), 'primFontSz des:LevelTextShape equ 65'),
    nodes(when('var dir = norm', [levels('lCtrCh', 'midR', 'midL')], [levels('rCtrCh', 'midL', 'midR')]))),
};
const levels = (align: string, begPts: string, endPts: string): XmlElement => simple('root1', align, slab('node0'), [each('ch', 'node', { name: `below ${align}` },
  byLevel((level) => [line(`parChTrans1D${level}`, { begPts, endPts })]), simple('root2', align, byLevel((level) => [slab(`node${level}`)]), [again(`below ${align}`)]))]);

// ---- relations, matrices, pyramids ----

// Circles that overlap, by how many there are: the sides of the whole, how large a circle is, how far from the middle and how
// far down that is, as parts of the height. Five and more have their text beside them: the places of those from the top down
// on the right, the others are across from them.
interface Circles { readonly sides: number; readonly size: number; readonly out: number; readonly down: number; readonly start?: number; readonly texts?: readonly (readonly [x: number, y: number, width: number, height: number])[] }
const CIRCLES: readonly Circles[] = [
  { sides: 1, size: 1, out: 0, down: 0.5 },
  { sides: 1.8, size: 1, out: 0.36, down: 0.5, start: -90 },
  { sides: 1, size: 0.6, out: 0.25, down: 0.5625 },
  { sides: 1, size: 0.52, out: 0.23, down: 0.5 },
  { sides: 1.4, size: 0.35, out: 0.14, down: 0.6, texts: [[0, 0, 0.4, 0.23], [0.34, 0.31, 0.36, 0.25], [0.28, 0.75, 0.36, 0.25]] },
  { sides: 1.4, size: 0.31, out: 0.115, down: 0.5, texts: [[0, 0, 0.38, 0.21], [0.28, 0.2, 0.36, 0.23], [0.28, 0.54, 0.36, 0.26], [0, 0.79, 0.38, 0.21]] },
  { sides: 1.4, size: 0.325, out: 0.12, down: 0.54, texts: [[0, 0, 0.37, 0.2], [0.3, 0.19, 0.35, 0.22], [0.33, 0.47, 0.35, 0.235], [0.18, 0.785, 0.37, 0.215]] },
];
const byCount = (make: (circles: Circles, count: number) => readonly XmlElement[]): XmlElement =>
  CIRCLES.slice(0, -1).reduceRight((more, one, i) => when(`cnt ch node <= ${i + 1}`, make(one, i + 1), [more]), when('cnt ch node >= 1', make(CIRCLES.at(-1)!, CIRCLES.length)));
const venn: Definition = {
  id: 'venn1', title: 'Basic Venn', category: 'relationship',
  root: () => box('compositeShape', byCount(({ sides }) => [by('composite', { ar: sides })]), { variables: { chMax: 7, dir: undefined, resizeHandles: 'exact' } },
    byCount((one, count) => [when('var dir = norm', [says(...placed(one, count, 1))], [says(...placed(one, count, -1))]), ...Array.from({ length: count }, (_, i) => i + 1).flatMap((nth) => (one.texts
      ? [box(`circle${nth}`, by('sp'), { label: 'vennNode1', shape: 'ellipse' }), ofChild(nth, box(`text${nth}`, by('tx', { txAnchorVertCh: 'mid' }), { label: 'revTx', shape: 'rect', unseen: true, shows: 'desOrSelf', variables: BULLETS }, says(...margins(0, 0)), SHRINKS))]
      : [ofChild(nth, box(`circle${nth}`, by('tx', { txAnchorVertCh: 'mid', txAnchorHorzCh: 'ctr' }), { label: 'vennNode1', shape: 'ellipse', shows: 'desOrSelf', variables: BULLETS }, says(...margins(0.12, 0.12)), SHRINKS))]))])),
};
function placed({ sides, size, out, down, start = 0, texts }: Circles, count: number, way: 1 | -1): readonly string[] {
  const part = (value: number): number => Number(value.toFixed(4));
  return ['primFontSz ch@node equ 65', ...Array.from({ length: count }, (_, i) => i).flatMap((i) => {
    const angle = ((start + (360 * i) / count) * Math.PI) / 180, isAcross = i >= (texts?.length ?? count), [x = 0, y = 0, width = 0, height = 0] = texts?.[isAcross ? count - i : i] ?? [];
    return [
      `w ch:circle${i + 1} = h * ${size}`, `h ch:circle${i + 1} = h * ${size}`, `ctrX ch:circle${i + 1} = w * ${part(0.5 + (way * out * Math.sin(angle)) / sides)}`, `ctrY ch:circle${i + 1} = h * ${part(down - out * Math.cos(angle))}`,
      // From the middle of the whole.
      ...(texts ? [`w ch:text${i + 1} = h * ${width}`, `h ch:text${i + 1} = h * ${height}`, `ctrX ch:text${i + 1} = w * ${part(0.5 + (x ? (way * (isAcross ? -1 : 1) * (x + width / 2)) / sides : 0))}`, `t ch:text${i + 1} = h * ${y}`] : []),
    ];
  })];
}

const PLACES = [['l', 't'], ['r', 't'], ['l', 'b'], ['r', 'b']] as const;
const matrix: Definition = {
  id: 'matrix3', title: 'Basic Matrix', category: 'matrix',
  root: () => box('matrix', by('composite', { ar: 1 }), { variables: { chMax: 4, dir: undefined, resizeHandles: 'exact' } },
    says('w ch:diamond = w', 'h ch:diamond = h', 'primFontSz ch@node equ 65', ...PLACES.flatMap(([x, y], i) => [
      `w ch:quad${i + 1} = w * 0.39`, `h ch:quad${i + 1} = h * 0.39`, `l ch:quad${i + 1} = w * ${x === 'l' ? 0.095 : 0.515}`, `t ch:quad${i + 1} = h * ${y === 't' ? 0.095 : 0.515}`])),
    box('diamond', by('sp'), { label: 'bgShp', shape: 'diamond' }),
    ...PLACES.map(([x], i) => {
      const quarter = (nth: number): XmlElement => ofChild(nth, box(`quad${i + 1}`, by('tx'), { label: 'node1', shape: 'roundRect', shows: 'desOrSelf', variables: { chMax: 0, chPref: 0, bulletEnabled: 1 } }, says(...margins(0.3, 0.3)), SHRINKS),
        box(`quad${i + 1}`, by('sp'), { label: 'node1', shape: 'roundRect' }));
      return when('var dir = norm', [quarter(i + 1)], [quarter(i + (x === 'l' ? 2 : 0))]);
    })),
};

const step = (turn?: number): XmlElement => box('Name8', by('composite', { horzAlign: 'none' }), {}, says('w ch:level = 1', 'ctrX ch:levelTx = ctrX ch:level', 'ctrY ch:levelTx = ctrY ch:level', 'w ch:levelTx = w ch:level', 'h ch:levelTx = h ch:level'),
  when(HAS_CHILDREN, [
    box('acctBkgd', by('sp'), { label: 'alignAcc1', shape: 'nonIsoscelesTrapezoid', ...(turn !== undefined && { turn }), shows: 'des' }),
    box('acctTx', by('tx', { stBulletLvl: 1, txAnchorVertCh: 'mid' }), { label: 'alignAcc1', shape: 'nonIsoscelesTrapezoid', unseen: true, shows: 'des', variables: BULLETS }, says('primFontSz = secFontSz', ...margins(0.3, 0.3)), yields('secFontSz 5'))]),
  box('level', by('sp'), { label: 'node1', shape: 'trapezoid', ...(turn !== undefined && { turn }), shows: 'self', variables: { chMax: 1, bulletEnabled: 1 } }),
  box('levelTx', by('tx'), { label: 'revTx', shape: 'rect', unseen: true, shows: 'self', variables: { chMax: 1, bulletEnabled: 1 } }, says(...margins(0.1, 0.1)), SHRINKS));
const pyramid = (id: string, title: string, linDir: string, turn?: number): Definition => ({
  id, title, category: 'pyramid',
  root: () => box('Name0', when('var dir = norm', [by('pyra', { linDir, txDir: 'fromT', pyraAcctPos: 'aft', pyraAcctBkgdNode: 'acctBkgd', pyraAcctTxNode: 'acctTx', pyraLvlNode: 'level' })],
    [by('pyra', { linDir, txDir: 'fromT', pyraAcctPos: 'bef', pyraAcctBkgdNode: 'acctBkgd', pyraAcctTxNode: 'acctTx', pyraLvlNode: 'level' })]), { variables: { dir: undefined, animLvl: 'lvl', resizeHandles: 'exact' } },
    when('cnt root,ch,ch all,node,node >= 1', [says('primFontSz des:levelTx equ 65', 'secFontSz des:acctTx equ 65', 'pyraAcctRatio = 0.32')], [says('primFontSz des:levelTx equ 65')]),
    nodes(step(turn))),
});

export const LAYOUTS: readonly Definition[] = [
  blocks, bulletList, bulletColumns, blockRows, process, chevrons, alongArrow, down, cycle, radial, organization, hierarchy, sideways, venn, matrix, pyramid('pyramid1', 'Basic Pyramid', 'fromB'), pyramid('pyramid3', 'Inverted Pyramid', 'fromT', 180),
];
