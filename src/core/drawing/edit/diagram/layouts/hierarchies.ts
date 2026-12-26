// Who is above whom.
import { xml, type XmlElement } from '../../../../package/xml.ts';
import { box, by, each, eitherWay, says, when, type Definition } from '../definition.ts';
import { margins, nodes, SHRINKS } from './parts.ts';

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

export const HIERARCHIES: readonly Definition[] = [organization, hierarchy, sideways];
