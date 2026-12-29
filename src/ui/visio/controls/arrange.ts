// Where shapes stand to one another: in line, evenly apart, before and behind, as one; and doing it all again.
import { alignShapes, deleteShapes, distributeShapes, duplicateShapes, flipShapes, groupShapes, locksOf, reorderShapes, rotateShapes, ungroupShapes } from '../../../visio/edit/index.ts';
import type { Control, Look } from '../../kit/control.ts';
import { selectAll, trash } from '../../kit/icons/base.ts';
import * as icons from '../../kit/icons/draw.ts';
import { lock, order } from '../../kit/icons/visio.ts';
import type { ChartUi, ShapeCommand } from '../ui.ts';

const some = ({ picked }: ChartUi): Look => (picked.length ? {} : { off: true });
const several = ({ picked }: ChartUi): Look => (picked.length > 1 ? {} : { off: true });
const three = ({ picked }: ChartUi): Look => (picked.length > 2 ? {} : { off: true });
const hasGroup = ({ picked }: ChartUi): Look => (picked.some(({ shape }) => shape.type === 'group') ? {} : { off: true });
const act = (id: string, label: string, icon: string, look: (ui: ChartUi) => Look, command: ShapeCommand, more: Partial<Control<ChartUi>> = {}): Control<ChartUi> => ({ id, label, icon, group: 'Arrange', look, run: (ui: ChartUi) => ui.shapes(command), ...more }) as Control<ChartUi>;

const EDGES = [['left', 'Align left', icons.alignLeft], ['center', 'Align centers', icons.alignCenter], ['right', 'Align right', icons.alignRight], ['top', 'Align top', icons.alignTop], ['middle', 'Align middles', icons.alignMiddle], ['bottom', 'Align bottom', icons.alignBottom]] as const;

export const ARRANGE_CONTROLS: readonly Control<ChartUi>[] = [
  ...EDGES.map(([to, label, icon]) => act(`align-${to === 'left' || to === 'center' || to === 'right' ? 'x' : 'y'}-${to}`, label, icon, several, (document, selection) => alignShapes(document, selection, to))),
  act('spread-across', 'Space evenly across', icons.spreadAcross, three, (document, selection) => distributeShapes(document, selection, 'horizontal'), { words: 'distribute' }),
  act('spread-down', 'Space evenly down', icons.spreadDown, three, (document, selection) => distributeShapes(document, selection, 'vertical'), { words: 'distribute' }),
  act('group', 'Group', icons.group, several, groupShapes, { keys: 'Mod+G', typed: true }),
  act('ungroup', 'Ungroup', icons.ungroup, hasGroup, ungroupShapes, { keys: 'Mod+Shift+G', typed: true }),
  act('front', 'Bring to front', icons.front, some, (document, selection) => reorderShapes(document, selection, 'front'), { keys: 'Mod+Shift+]' }),
  act('back', 'Send to back', icons.back, some, (document, selection) => reorderShapes(document, selection, 'back'), { keys: 'Mod+Shift+[' }),
  act('forward', 'Bring forward', icons.forward, some, (document, selection) => reorderShapes(document, selection, 'forward'), { keys: 'Mod+]' }),
  act('backward', 'Send backward', icons.backward, some, (document, selection) => reorderShapes(document, selection, 'backward'), { keys: 'Mod+[' }),
  { id: 'order', label: 'Order', icon: order, kind: 'menu', group: 'Arrange', look: some, entries: () => ['front', 'forward', 'backward', 'back'] },
  { id: 'turn', label: 'Rotate', icon: icons.rotateRight, kind: 'menu', group: 'Arrange', words: 'flip mirror', look: some, entries: () => ['rotate-right', 'rotate-left', '-', 'flip-across', 'flip-down'] },
  act('rotate-right', 'Rotate right 90°', icons.rotateRight, some, (document, selection) => rotateShapes(document, selection, 90)),
  act('rotate-left', 'Rotate left 90°', icons.rotateLeft, some, (document, selection) => rotateShapes(document, selection, -90)),
  act('flip-across', 'Flip horizontally', icons.flipAcross, some, (document, selection) => flipShapes(document, selection, 'horizontal')),
  act('flip-down', 'Flip vertically', icons.flipDown, some, (document, selection) => flipShapes(document, selection, 'vertical')),
  act('duplicate', 'Duplicate', icons.duplicate, some, (document, selection) => duplicateShapes(document, selection), { keys: 'Mod+D', typed: true, group: 'Edit' }),
  act('delete', 'Delete', trash, some, deleteShapes, { keys: 'Delete', typed: true, group: 'Edit' }),
  { id: 'select-all', label: 'Select all', icon: selectAll, group: 'Edit', keys: 'Mod+A', typed: true, look: (ui) => ({ off: ui.isEmpty }), run: (ui) => { ui.selectAll(); } },
  { id: 'lock', label: 'Locked', icon: lock, group: 'Arrange', words: 'protect fix', look: (ui) => ({ ...some(ui), on: ui.picked.length > 0 && ui.picked.every(({ view }) => locksOf(view).includes('move')) }), run: (ui) => { ui.toggleLock(); } },
];
