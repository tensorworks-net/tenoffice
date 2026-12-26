// Lists: what is of the same kind, in any order.
import type { XmlElement } from '../../../../package/xml.ts';
import { box, by, each, eitherWay, says, space, next, when, yields, type Definition } from '../definition.ts';
import { ALL_OF_IT, BULLETS, DIR, HAS_CHILDREN, HEADING, margins, nodes, SHRINKS } from './parts.ts';

const blocks: Definition = {
  id: 'default', title: 'Basic Block List', category: 'list',
  root: () => box('diagram', eitherWay('snake', { grDir: 'tL', flowDir: 'row', contDir: 'sameDir', off: 'ctr' }, { grDir: 'tR' }), { variables: DIR },
    says('w ch:node = w', 'h ch:node = w ch:node * 0.6', 'w ch:sibTrans = w ch:node * 0.1', 'sp = w ch:sibTrans', 'primFontSz ch:node equ 65'),
    nodes(
      box('node', by('tx'), { label: 'node1', shape: 'rect', shows: 'desOrSelf', variables: BULLETS }, says(...margins(0.3, 0.3)), SHRINKS),
      next(space('sibTrans')))),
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
        [next(space('spacer'))]))),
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
      next(space('space')))),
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
      next(space('sp')))),
};

const beside = (turn: number): XmlElement => box('descendantText', by('tx', { stBulletLvl: 1, txAnchorVertCh: 'mid' }), { label: 'alignAccFollowNode1', shape: 'round2SameRect', turn, shows: 'des', variables: BULLETS },
  says('primFontSz = secFontSz', ...margins(0.3, 0.15)), yields('secFontSz 5'));

// A frame for what is below a point, with the point on its upper edge.
const boxList: Definition = {
  id: 'list1', title: 'Vertical Box List', category: 'list',
  root: () => box('linear', eitherWay('lin', { linDir: 'fromT', vertAlign: 'mid', horzAlign: 'l', nodeHorzAlign: 'l' }, { horzAlign: 'r', nodeHorzAlign: 'r' }), { variables: { dir: undefined, animLvl: 'lvl', resizeHandles: 'exact' } },
    says('w ch:parentLin = w', 'h ch:parentLin = primFontSz des:parentText * 0.82', 'h des:parentText = primFontSz des:parentText * 0.82', 'w des:parentLeftMargin = w * 0.05', 'w des:parentText = w * 0.7', 'lMarg des:parentText = w * 0.075', 'rMarg des:parentText = w * 0.075',
      'h ch:negativeSpace = primFontSz des:parentText * -0.41', 'w ch:childText = w', 'h ch:childText = primFontSz des:parentText * 0.7', 'h ch:spaceBetweenRectangles = primFontSz des:parentText * 0.15', 'primFontSz des:parentText equ 65', 'primFontSz ch:childText = primFontSz des:parentText'),
    yields('primFontSz des:parentText 5'),
    nodes(
      box('parentLin', eitherWay('lin', { linDir: 'fromL' }, { linDir: 'fromR' }), {},
        space('parentLeftMargin'),
        box('parentText', by('tx', { parTxLTRAlign: 'l' }), { label: 'node1', shape: 'roundRect', shows: 'self', variables: HEADING }, says('tMarg = 0', 'bMarg = 0'))),
      space('negativeSpace'),
      box('childText', by('tx', { stBulletLvl: 1 }), { label: 'conFgAcc1', shape: 'rect', behind: -2, shows: 'des', variables: BULLETS },
        says('secFontSz = primFontSz', 'lMarg = w * 0.22', 'rMarg = w * 0.22', 'tMarg = primFontSz * 1.45', 'bMarg = primFontSz * 0.5'), yields('h INF')),
      next(space('spaceBetweenRectangles')))),
};

// Columns, with the points of each in boxes one below the other.
const groups: Definition = {
  id: 'lProcess2', title: 'Grouped List', category: 'list',
  root: () => box('theList', eitherWay('lin', { linDir: 'fromL' }, { linDir: 'fromR' }), { variables: { dir: undefined, animLvl: 'lvl', resizeHandles: 'exact' } },
    says('w ch:compNode = w', 'h ch:compNode = h', 'w ch:aSpace = w ch:compNode * 0.075', 'primFontSz des:textNode equ 65', 'primFontSz des:childNode equ 65'),
    nodes(
      box('compNode', by('composite'), {},
        says('w ch:aNode = w', 'h ch:aNode = h', 'w ch:textNode = w', 'h ch:textNode = h * 0.3', 'w ch:compChildNode = w * 0.8', 'h ch:compChildNode = h * 0.65', 'ctrX ch:compChildNode = w * 0.5', 't ch:compChildNode = h * 0.3'),
        box('aNode', by('sp'), { label: 'bgShp', shape: 'roundRect', adjust: { 1: 0.1 } }),
        box('textNode', by('tx'), { label: 'bgShp', shape: 'rect', unseen: true, shows: 'self', variables: HEADING }, says(...margins(0.3, 0.3)), SHRINKS),
        when(HAS_CHILDREN, [box('compChildNode', by('lin', { linDir: 'fromT' }), {}, says('w ch:childNode = w', 'h ch:childNode = h', 'h ch:aSpace2 = h ch:childNode * 0.15'),
          nodes(box('childNode', by('tx'), { label: 'node1', shape: 'roundRect', adjust: { 1: 0.1 }, shows: 'desOrSelf', variables: BULLETS }, says(...margins(0.2, 0.15)), SHRINKS), next(space('aSpace2'))))])),
      next(space('aSpace')))),
};

// Hexagons in two columns that fit into each other, the first of each pair with its words, and what is below it beside the two. All
// in parts of how high a hexagon is.
const HEXAGON = { label: 'node1', shape: 'hexagon', turn: 90 } as const;
const pair = (own: number, other: number, words: number, wide: number): XmlElement => says(
  ...['Parent1', 'Accent1Text'].flatMap((name, i) => [`h ch:${name} = h`, `w ch:${name} = h * 0.87`, `ctrX ch:${name} = h * ${i ? other : own}`]), `l ch:Childtext1 = h * ${words}`, `w ch:Childtext1 = h * ${wide}`, 'h ch:Childtext1 = h * 0.6', 'ctrY ch:Childtext1 = h * 0.5');
const hexagons: Definition = {
  id: 'AlternatingHexagons', title: 'Alternating Hexagons', category: 'list', urn: 'urn:microsoft.com/office/officeart/2008/',
  root: () => box('Name0', by('lin', { linDir: 'fromT' }), { variables: { chMax: undefined, chPref: undefined, dir: undefined, animLvl: 'lvl' } },
    says('h ch:composite = h', 'w ch:composite = h ch:composite * 3.6', 'h ch:spaceBetweenRectangles = h ch:composite * -0.1515', 'primFontSz des:Parent1 equ 65', 'primFontSz des:Childtext1 equ 65', 'primFontSz des:Childtext1 lte primFontSz des:Parent1'),
    nodes(
      box('composite', by('composite'), {},
        when('var dir = norm', [when('posOdd self node = 1', [pair(2.02, 1.08, 2.485, 1.115)], [pair(1.55, 2.49, 0, 1.08)])], [when('posOdd self node = 1', [pair(1.58, 2.52, 0, 1.115)], [pair(2.05, 1.11, 2.52, 1.08)])]),
        ...ALL_OF_IT,
        box('Parent1', by('tx'), { ...HEXAGON, shows: 'self', variables: { chMax: 1, chPref: 1, bulletEnabled: 1 } }, says(...margins(0.3, 0.3)), SHRINKS),
        box('Childtext1', when('var dir = norm', [sideText(1)], [sideText(0)]), { label: 'revTx', shape: 'rect', shows: 'des', variables: { chMax: 0, chPref: 0, bulletEnabled: 1 } }, says(...margins(0.3, 0.3)), SHRINKS),
        box('Accent1Text', by('sp'), HEXAGON)),
      next(space('spaceBetweenRectangles')))),
};
// On the right of its hexagon it begins at the left, and the other way round.
const sideText = (odd: 0 | 1): XmlElement => when(`posOdd self node = ${odd}`, [by('tx', { parTxLTRAlign: 'l' })], [by('tx', { parTxLTRAlign: 'r' })]);

export const LISTS: readonly Definition[] = [blocks, bulletList, bulletColumns, blockRows, boxList, groups, hexagons];
