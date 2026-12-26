// Relations, matrices and pyramids.
import { xml, type XmlElement } from '../../../../package/xml.ts';
import { box, by, says, space, when, yields, type Definition } from '../definition.ts';
import { BULLETS, HAS_CHILDREN, margins, nodes, ofChild, SHRINKS } from './parts.ts';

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

// Circles within circles that stand on one another: how large each is, by how many there are. The words are above the next.
const LARGEST = 7, STEPS = [0, 0.25, 0.25, 0.2, 0.15, 0.12, 0.1];
const stacked: Definition = {
  id: 'venn2', title: 'Stacked Venn', category: 'relationship',
  root: () => box('Name0', by('composite', { ar: 1 }), { variables: { chMax: LARGEST, resizeHandles: 'exact' } },
    STEPS.slice(0, -1).reduceRight((more, step, i) => when(`cnt ch node <= ${i + 1}`, [within(step, i + 1)], [more]), within(STEPS.at(-1)!, LARGEST)),
    ...Array.from({ length: LARGEST }, (_, i) => ofChild(i + 1, xml('dgm:layoutNode', { name: `comp${i + 1}` }, by('composite'), xml('dgm:shape'), xml('dgm:presOf'), says(`w ch:circle${i + 1} = w`, `h ch:circle${i + 1} = h`),
      box(`circle${i + 1}`, by('sp'), { label: 'node1', shape: 'ellipse', shows: 'desOrSelf' })))),
    ...Array.from({ length: LARGEST }, (_, i) => ofChild(i + 1, box(`c${i + 1}text`, by('tx', { txAnchorVertCh: 'mid' }), { label: 'node1', shape: 'rect', unseen: true, shows: 'desOrSelf', variables: BULLETS }, says(...margins(0.1, 0.1)), SHRINKS)))),
};
const within = (step: number, count: number): XmlElement => says('primFontSz des equ 65', ...Array.from({ length: count }, (_, i) => i).flatMap((i) => {
  const size = 1 - step * i, isLast = i === count - 1, part = (value: number): number => Number(value.toFixed(4)), [text, wide, high] = [`c${i + 1}text`, size * (isLast ? 0.7 : 0.45), isLast ? size * 0.7 : step * 0.8];
  return [
    `w ch:comp${i + 1} = w * ${part(size)}`, `h ch:comp${i + 1} = h * ${part(size)}`, `ctrX ch:comp${i + 1} = w * 0.5`, `b ch:comp${i + 1} = h`,
    `w ch:${text} = w * ${part(wide)}`, `h ch:${text} = h * ${part(high)}`, `ctrX ch:${text} = w * 0.5`, `t ch:${text} = h * ${part(1 - size + (isLast ? size * 0.15 : step * 0.15))}`,
  ];
}));

// A list over the half of a triangle.
const besidePyramid: Definition = {
  id: 'pyramid2', title: 'Pyramid List', category: 'pyramid',
  root: () => box('compositeShape', by('composite', { ar: 1.15 }), { variables: { dir: undefined, resizeHandles: undefined } },
    says('h ch:pyramid = h', 'w ch:pyramid = h', 'w ch:theList = h * 0.65', 'h ch:theList = h * 0.8', 't ch:theList = h * 0.1'),
    when('var dir = norm', [says('l ch:pyramid = 0', 'l ch:theList = h * 0.5')], [says('r ch:pyramid = w', 'l ch:theList = 0')]),
    box('pyramid', by('sp'), { label: 'node1', shape: 'triangle' }),
    box('theList', by('lin', { linDir: 'fromT' }), {}, says('w ch:aNode = w', 'h ch:aNode = h', 'h ch:aSpace = h ch:aNode * 0.125', 'primFontSz ch:aNode equ 65'),
      nodes(box('aNode', by('tx'), { label: 'fgAcc1', shape: 'roundRect', shows: 'desOrSelf', variables: BULLETS }, says(...margins(0.3, 0.3)), SHRINKS), space('aSpace')))),
};

export const RELATIONS: readonly Definition[] = [venn, stacked, matrix, pyramid('pyramid1', 'Basic Pyramid', 'fromB'), pyramid('pyramid3', 'Inverted Pyramid', 'fromT', 180), besidePyramid];
