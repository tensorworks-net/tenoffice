// What goes round, or has a middle.
import type { XmlElement } from '../../../../package/xml.ts';
import { box, by, each, eitherWay, says, nextAround, when, type Definition } from '../definition.ts';
import { ARROW, arrow, BULLETS, DIR, margins, nodes, SHRINKS } from './parts.ts';

const cycle: Definition = {
  id: 'cycle2', title: 'Basic Cycle', category: 'cycle',
  root: () => box('cycle', eitherWay('cycle', { stAng: 0, spanAng: 360 }, { spanAng: -360 }), { variables: DIR },
    says('w ch@node = w', 'sibSp = w ch@node * 0.5', 'primFontSz ch@node equ 65', 'primFontSz des:connectorText equ 55', 'primFontSz des:connectorText lte primFontSz ch@node'),
    nodes(
      box('node', by('tx', { txAnchorVertCh: 'mid' }), { label: 'node1', shape: 'ellipse', shows: 'desOrSelf', variables: BULLETS }, says('h = w', ...margins(0.1, 0.1)), SHRINKS),
      when('cnt par,ch doc,node > 1', [nextAround(arrow('sibTrans', ARROW, 'h = w * 0.3375', 'connDist', 'begPad = connDist * 0.25', 'endPad = connDist * 0.22'))]))),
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

export const CYCLES: readonly Definition[] = [cycle, radial];
