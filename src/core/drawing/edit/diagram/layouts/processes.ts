// Processes, one step after the other.
import type { XmlElement } from '../../../../package/xml.ts';
import { box, by, each, eitherWay, says, space, next, when, yields, type Definition } from '../definition.ts';
import { ARROW, arrow, BULLETS, DIR, HAS_CHILDREN, HEADING, margins, nodes, SHRINKS } from './parts.ts';

const rounded = (name: string, adjust = 0.1): XmlElement => box(name, by('tx'), { label: 'node1', shape: 'roundRect', adjust: { 1: adjust }, shows: 'desOrSelf', variables: BULLETS }, says(...margins(0.3, 0.3)), yields('primFontSz 18', 'h INF', 'primFontSz 5'));

const process: Definition = {
  id: 'process1', title: 'Basic Process', category: 'process',
  root: () => box('Name0', eitherWay('lin', { linDir: 'fromL' }, { linDir: 'fromR' }), { variables: DIR },
    says('w ch@node = w', 'h ch@node = w ch@node * 0.6', 'h ch@node equ', 'w ch@sibTrans = w ch@node * 0.4', 'primFontSz ch@node equ 65', 'primFontSz des:connectorText equ 55', 'primFontSz des:connectorText lte primFontSz ch@node'),
    nodes(rounded('node'), next(arrow('sibTrans', ARROW, 'h = w * 0.62', 'connDist', 'begPad = connDist * 0.25', 'endPad = connDist * 0.22')))),
};

// Whether anything is below one of the points.
const BELOW_SOME = 'cnt ch,ch node,node >= 1';

const chevrons: Definition = {
  id: 'chevron1', title: 'Basic Chevron Process', category: 'process',
  root: () => box('Name0', eitherWay('lin', { linDir: 'fromL', nodeVertAlign: 't' }, { linDir: 'fromR' }), { variables: { dir: undefined, animLvl: 'lvl', resizeHandles: 'exact' } },
    when('cnt des node >= 1', [
      when(BELOW_SOME,
        [says('w ch:composite = w', 'w ch:space = -6', 'h des:parTx = primFontSz des:parTx * 1.5', 'primFontSz des:parTx equ 65', 'secFontSz des:desTx = primFontSz des:parTx', 'h des:desTx = primFontSz des:parTx * 0.5', 'h des:desTx equ'), yields('w ch:composite 0', 'primFontSz des:parTx 5')],
        [says('w ch:parTxOnly = w', 'h ch:parTxOnly = w ch:parTxOnly * 0.4', 'w ch:space = w ch:parTxOnly * -0.1', 'primFontSz ch:parTxOnly equ 65')]),
    ]),
    nodes(
      when('cnt root,ch,ch all,node,node >= 1',
        [box('composite', by('composite'), {}, when('var dir = norm', [says(...UNDER)], [says(...UNDER, 'l ch:desTx = w * 0.2')]), yields('h INF'),
          chevron('parTx', 'self', yields()),
          when(HAS_CHILDREN, [box('desTx', by('tx', { stBulletLvl: 1 }), { label: 'revTx', shape: 'rect', shows: 'des', variables: BULLETS }, says('primFontSz = secFontSz', 'lMarg = 0', 'rMarg = 0', 'tMarg = 0', 'bMarg = 0'), yields('h INF'))]))],
        [chevron('parTxOnly', 'desOrSelf', SHRINKS)]),
      next(space('space')))),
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
      nodes(box('textNode', by('tx'), { label: 'node1', shape: 'roundRect', shows: 'desOrSelf', variables: BULLETS }, says(...margins(0.3, 0.3)), SHRINKS), next(space('sibTrans'))))),
};

const down: Definition = {
  id: 'process2', title: 'Vertical Process', category: 'process',
  root: () => box('linearFlow', by('lin', { linDir: 'fromT' }), { variables: { resizeHandles: 'exact' } },
    says('h ch:node = h', 'w ch:node = h ch:node * 1.8', 'h ch:sibTrans = h ch:node * 0.5', 'primFontSz ch:node equ 65', 'primFontSz des:connectorText equ 55', 'primFontSz des:connectorText lte primFontSz ch:node'),
    nodes(
      box('node', by('tx', { txAnchorVertCh: 'mid' }), { label: 'node1', shape: 'roundRect', adjust: { 1: 0.1 }, shows: 'desOrSelf', variables: BULLETS }, says(...margins(0.3, 0.3)), SHRINKS),
      next(arrow('sibTrans', { begPts: 'bCtr', endPts: 'tCtr' }, 'w = h * 0.9', 'connDist', 'begPad = connDist * 0.125', 'endPad = connDist * 0.125')))),
};

// Chevrons that point down one after the other, with what is below each beside it.
const CORNER = { label: 'alignAcc1', shape: 'round2SameRect', shows: 'des', variables: BULLETS } as const, POINTING = { label: 'alignNode1', shape: 'chevron', turn: 90, shows: 'self', variables: { chMax: 1, bulletEnabled: 1 } } as const;
const chevronList: Definition = {
  id: 'chevron2', title: 'Vertical Chevron List', category: 'process',
  root: () => box('linearFlow', eitherWay('lin', { linDir: 'fromT', nodeHorzAlign: 'l' }, { nodeHorzAlign: 'r' }), { variables: { dir: undefined, animLvl: 'lvl', resizeHandles: 'exact' } },
    says('w ch:composite = w', 'h ch:composite = h', 'h ch:sp = h ch:composite * -0.17', 'primFontSz des:parentText equ 65', 'primFontSz des:descendantText equ 65'),
    nodes(
      box('composite', by('composite'), {},
        says('w ch:parentText = h * 0.7', 'h ch:parentText = h', 'h ch:descendantText = h * 0.65', 't ch:descendantText = 0'),
        when('var dir = norm', [says('l ch:parentText = 0', 'l ch:descendantText = r ch:parentText', 'r ch:descendantText = w')], [says('r ch:parentText = w', 'l ch:descendantText = 0', 'r ch:descendantText = l ch:parentText')]),
        box('parentText', by('tx'), POINTING, says(...margins(0.05, 0.05)), SHRINKS),
        when('var dir = norm', [wordsBeside(90)], [wordsBeside(-90)])),
      next(space('sp')))),
};
const wordsBeside = (turn: number): XmlElement => box('descendantText', by('tx', { stBulletLvl: 1, txAnchorVertCh: 'mid' }), { ...CORNER, turn }, says('secFontSz = primFontSz', 'lMarg = primFontSz * 0.56', 'rMarg = primFontSz * 0.05', 'tMarg = primFontSz * 0.05', 'bMarg = primFontSz * 0.05'), SHRINKS);

// Boxes one below the other, all but the last pointing to the next, with what is below each side by side in it. It is built from
// the last one up.
const inRow = (name: string): XmlElement => box(name, eitherWay('lin', { linDir: 'fromL' }, { linDir: 'fromR' }), {}, says('w ch:childText = w', 'h ch:childText = h'),
  nodes(box('childText', by('tx'), { label: 'fgAccFollowNode1', shape: 'rect', shows: 'desOrSelf', variables: BULLETS }, says(...margins(0.56, 0.1)), SHRINKS)));
const stage = (name: string, shape: string, turn: number | undefined, words: number, top: number, high: number): XmlElement => box(name, by('composite'), {},
  says('w ch:back = w', 'h ch:back = h', 'w ch:parentText = w', 'w ch:row = w', `t ch:row = h * ${top}`, `h ch:row = h * ${high}`), when(HAS_CHILDREN, [says(`h ch:parentText = h * ${words}`)], [says(`h ch:parentText = h * ${turn ? 0.65 : 1}`)]),
  box('back', by('sp'), { label: 'node1', shape, ...(turn && { turn }), shows: 'self' }),
  box('parentText', by('tx'), { label: 'node1', shape: 'rect', unseen: true, shows: 'self', variables: HEADING }, says(...margins(0.56, 0.56)), SHRINKS),
  when(HAS_CHILDREN, [inRow('row')]));
const stages: Definition = {
  id: 'process4', title: 'Process List', category: 'process',
  root: () => box('Name0', by('lin', { linDir: 'fromB' }), { variables: { dir: undefined, animLvl: 'lvl', resizeHandles: 'exact' } },
    says('w ch:boxAndChildren = w', 'h ch:boxAndChildren = h', 'w ch:arrowAndChildren = w', 'h ch:arrowAndChildren = h ch:boxAndChildren * 1.538', 'h ch:sp = h ch:boxAndChildren * -0.015', 'primFontSz des:parentText equ 65', 'primFontSz des:childText equ 65'),
    each('ch', 'node', { st: -1, step: -1 },
      when('cnt followSib node = 0', [stage('boxAndChildren', 'rect', undefined, 0.52, 0.52, 0.46)], [stage('arrowAndChildren', 'upArrowCallout', 180, 0.36, 0.374, 0.3)]),
      each('precedSib', 'sibTrans', { st: -1, cnt: 1 }, space('sp')))),
};

// Words along an arrow, which is as high as two lines of them, and below it what is below each.
const overArrow: Definition = {
  id: 'hProcess3', title: 'Continuous Arrow Process', category: 'process',
  root: () => box('Name0', by('composite'), { variables: { dir: undefined, animLvl: 'lvl', resizeHandles: 'exact' } },
    says('w ch:backgroundArrow = w', 'h ch:backgroundArrow = primFontSz des:parTx * 2', 'w ch:linH = w', 'h ch:linH = h', 'primFontSz des:parTx equ 65', 'primFontSz des:desTx equ 65', 'primFontSz des:desTx lte primFontSz des:parTx'),
    when(BELOW_SOME, [says('h ch:backgroundArrow lte h * 0.6', 'ctrY ch:backgroundArrow = h * 0.3')], [says('h ch:backgroundArrow lte h', 'ctrY ch:backgroundArrow = h * 0.5')]),
    when('var dir = norm', [box('backgroundArrow', by('sp'), { label: 'bgShp', shape: 'rightArrow' })], [box('backgroundArrow', by('sp'), { label: 'bgShp', shape: 'leftArrow' })]),
    box('linH', eitherWay('lin', { linDir: 'fromL' }, { linDir: 'fromR' }), {},
      says('w ch:linV = w', 'h ch:linV = h', 'w ch:space = w ch:linV * 0.2', 'w ch:padding1 = w ch:linV * 0.336', 'w ch:padding2 = w ch:linV * 0.415'),
      space('padding1'),
      nodes(
        box('linV', by('composite'), {}, says('w ch:room = w', 'h ch:room = h', 'w ch:parTx = w', 'h ch:parTx = primFontSz ch:parTx', 'w ch:desTx = w', 'h ch:desTx = h * 0.4', 't ch:desTx = h * 0.6'),
          when('cnt par,ch,ch all,node,node >= 1', [says('h ch:parTx lte h * 0.3', 'ctrY ch:parTx = h * 0.3')], [says('h ch:parTx lte h * 0.5', 'ctrY ch:parTx = h * 0.5')]),
          space('room'), // so that the column is as high as the whole, whatever is in it
          box('parTx', by('tx'), { label: 'revTx', shape: 'rect', shows: 'self', variables: HEADING }, says(...margins(0, 0)), SHRINKS),
          when(HAS_CHILDREN, [box('desTx', by('tx', { stBulletLvl: 1 }), { label: 'revTx', shape: 'rect', shows: 'des', variables: BULLETS }, says('secFontSz = primFontSz', ...margins(0, 0)), SHRINKS)])),
        next(space('space'))),
      space('padding2'))),
};

export const PROCESSES: readonly Definition[] = [process, chevrons, chevronList, alongArrow, overArrow, down, stages];
