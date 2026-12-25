// The kinds of diagrams there are to choose from, each as the program that lays it out. They go by the names that Office has
// for its own of the same look, so that it knows them again. How large things are to each other was measured in its drawings.
import type { XmlElement } from '../../../package/xml.ts';
import { box, by, each, eitherWay, says, space, then, thenAround, when, yields, type Definition } from './definition.ts';

const DIR = { dir: undefined, resizeHandles: 'exact' };
const PAD = (...sides: readonly ('l' | 't' | 'r' | 'b')[]) => (share: number): readonly string[] => sides.map((side) => `${side}Marg = primFontSz * ${share}`);
const allAround = PAD('l', 't', 'r', 'b'), aside = PAD('l', 'r'), upright = PAD('t', 'b');
const SHRINKS = yields('primFontSz 5');
const nodes = (...content: readonly XmlElement[]): XmlElement => each('ch', 'node', {}, ...content);
const HAS_CHILDREN = 'cnt ch node >= 1';

// ---- lists ----

const blocks: Definition = {
  id: 'default', title: 'Basic Block List', category: 'list',
  root: () => box('diagram', eitherWay('snake', { grDir: 'tL', flowDir: 'row', contDir: 'sameDir', off: 'ctr' }, { grDir: 'tR' }), { variables: DIR },
    says('w ch:node = w', 'h ch:node = w ch:node * 0.6', 'w ch:sibTrans = w ch:node * 0.1', 'sp = w ch:sibTrans', 'primFontSz ch:node equ 65'),
    nodes(
      box('node', by('tx'), { label: 'node1', shape: 'rect', shows: 'desOrSelf', variables: { bulletEnabled: 1 } }, says(...allAround(0.3)), SHRINKS),
      then(space('sibTrans')))),
};

const bulletList: Definition = {
  id: 'vList2', title: 'Vertical Bullet List', category: 'list',
  root: () => box('linear', by('lin', { linDir: 'fromT', vertAlign: 'mid' }), { variables: { animLvl: 'lvl', resizeHandles: 'exact' } },
    says('w ch:parentText = w', 'h ch:parentText = primFontSz ch:parentText * 0.52', 'w ch:childText = w', 'h ch:childText = primFontSz ch:parentText * 0.46', 'h ch:spacer = primFontSz ch:parentText * 0.08',
      'primFontSz ch:parentText equ 65', 'secFontSz ch:childText = primFontSz ch:parentText * 0.78'),
    yields('primFontSz ch:parentText 5'),
    nodes(
      box('parentText', eitherWay('tx', { parTxLTRAlign: 'l' }, { parTxLTRAlign: 'r' }), { label: 'node1', shape: 'roundRect', shows: 'self', variables: { chMax: 0, bulletEnabled: 1 } },
        says('tMarg = primFontSz * 0.3', 'bMarg = primFontSz * 0.3', 'lMarg = primFontSz * 0.3', 'rMarg = primFontSz * 0.3'), yields('h INF')),
      when(HAS_CHILDREN,
        [box('childText', eitherWay('tx', { stBulletLvl: 1, lnSpAfChP: 20 }, { shpTxLTRAlignCh: 'r' }), { label: 'revTx', shape: 'rect', shows: 'des', variables: { bulletEnabled: 1 } },
          says('primFontSz = secFontSz', 'lMarg = w * 0.09', 'rMarg = primFontSz * 0.4', ...upright(0.1)), yields('h INF'))],
        [then(space('spacer'))]))),
};

const bulletColumns: Definition = {
  id: 'hList1', title: 'Horizontal Bullet List', category: 'list',
  root: () => box('Name0', eitherWay('lin', { linDir: 'fromL', nodeVertAlign: 't' }, { linDir: 'fromR' }), { variables: { dir: undefined, animLvl: 'lvl', resizeHandles: 'exact' } },
    says('w ch:composite = w', 'w ch:space = w ch:composite * 0.14', 'h des:parTx = w ch:composite * 0.4', 'primFontSz des:parTx equ 65', 'secFontSz des:desTx = primFontSz des:parTx', 'h des:desTx = primFontSz des:parTx * 1.22'),
    yields('primFontSz des:parTx 5'),
    nodes(
      box('composite', by('composite'), {}, says('l ch:parTx = 0', 'w ch:parTx = w', 't ch:parTx = 0', 'l ch:desTx = 0', 'w ch:desTx = w', 't ch:desTx = h ch:parTx'),
        box('parTx', by('tx'), { label: 'alignNode1', shape: 'rect', shows: 'self', variables: { chMax: 0, chPref: 0, bulletEnabled: 1 } }, says('h = w 0.4', ...aside(0.56), ...upright(0.32)).children.length ? says(...aside(0.56), ...upright(0.32)) : says()),
        box('desTx', by('tx', { stBulletLvl: 1 }), { label: 'alignAccFollowNode1', shape: 'rect', shows: 'des', variables: { bulletEnabled: 1 } },
          says('primFontSz = secFontSz', 'lMarg = primFontSz * 0.42', 'tMarg = primFontSz * 0.42', 'rMarg = primFontSz * 0.56', 'bMarg = primFontSz * 0.63'), yields('h INF'))),
      then(space('space')))),
};
