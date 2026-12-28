// What is put on a slide, and where drawings are on it. The commands for it are loaded when somebody asks for one.
import type { AlignTo } from '../../../core/drawing/edit/align.ts';
import { linkAt } from '../../../slides/edit/text.ts';
import type { Control, Look } from '../../kit/control.ts';
import * as draw from '../../kit/icons/draw.ts';
import * as icons from '../../kit/icons/insert.ts';
import * as text from '../../kit/icons/text.ts';
import { sizePicker } from '../../kit/size-picker.ts';
import { DRAWING_CONTROLS } from '../../drawing/controls.ts';
import type { SlidesUi } from '../ui.ts';
import { off } from './text.ts';

const edits = () => import('../../../core/drawing/edit/index.ts');
const can = (ui: SlidesUi): Look => (ui.canInsert ? {} : { off: true });
const some = ({ drawn, isReadOnly }: SlidesUi): Look => (drawn.length && !isReadOnly ? {} : { off: true });
const EDGES: readonly (readonly [AlignTo, string, string])[] = [['left', 'Left', draw.alignLeft], ['center', 'Center', draw.alignCenter], ['right', 'Right', draw.alignRight], ['top', 'Top', draw.alignTop], ['middle', 'Middle', draw.alignMiddle], ['bottom', 'Bottom', draw.alignBottom]];

// To each other, or one alone to the slide.
async function alignTo(ui: SlidesUi, to: AlignTo, onSlide = ui.drawn.length < 2): Promise<void> {
  const { align } = await edits(), { width, height } = ui.document;
  ui.draw((document, selection, options) => align(document, selection, to, { ...options, ...(onSlide && { within: { x: 0, y: 0, width, height } }) }));
}

const MERGES = [['union', 'Union'], ['combine', 'Combine'], ['fragment', 'Fragment'], ['intersect', 'Intersect'], ['subtract', 'Subtract']] as const;

const linked = (ui: SlidesUi): boolean => (ui.isWriting && ui.at ? linkAt(ui.document, ui.at) !== undefined : ui.drawn.some(({ link }) => link !== undefined));

export const SLIDES_INSERT: readonly Control<SlidesUi>[] = [
  ...DRAWING_CONTROLS as readonly Control<SlidesUi>[],
  { id: 'line', label: 'Line', icon: draw.straight, group: 'Insert', more: 'line-kinds', words: 'arrow connector straight', look: can, run: (ui) => ui.tool({ line: {} }) },
  {
    id: 'line-kinds', label: 'Lines and arrows', icon: draw.straight, kind: 'menu', group: 'Insert', look: can,
    entries: () => ([['Line', draw.straight, {}], ['Arrow', draw.arrow, { arrow: 'end' }], ['Double arrow', draw.arrows, { arrow: 'both' }], ['Elbow connector', draw.connector, { preset: 'bentConnector3' }], ['Curved connector', draw.curve, { preset: 'curvedConnector3' }]] as const)
      .map(([label, icon, line]) => ({ label, icon, run: (ui) => ui.tool({ line }) })),
  },
  {
    id: 'table', label: 'Table', icon: icons.table, kind: 'panel', group: 'Insert', words: 'grid rows columns cells', look: can,
    panel: (ui, close) => sizePicker(10, 8, (columns, rows) => {
      close();
      void edits().then(({ table }) => { ui.put(({ width, height }) => table(rows, columns, { x: width * 0.1, y: height * 0.3, width: width * 0.8 })); });
    }),
  },
  { id: 'link', label: 'Link', icon: text.link, group: 'Insert', opens: true, keys: 'Mod+K', words: 'hyperlink url web address slide action', look: (ui) => ({ ...(ui.isReadOnly || !(ui.isWriting || ui.drawn.length) ? { off: true } : {}), on: linked(ui) }), run: async (ui) => { await (await import('../links.ts')).editLink(ui); } },
  {
    id: 'symbol', label: 'Symbol', icon: text.omega, kind: 'panel', group: 'Insert', width: 330, words: 'special character sign emoji', look: (ui) => (ui.isWriting ? off(ui) : { off: true }),
    panel: async (ui, close) => (await import('../../text/symbols.ts')).symbolPanel(ui.kit, (sign) => {
      close();
      void import('../../../core/text/edit/type.ts').then(({ typeText }) => { ui.text((document, at) => typeText(document, at, sign)); });
    }),
  },
  { id: 'equation', label: 'Equation', icon: text.formula, group: 'Insert', keys: 'Alt+=', typed: true, words: 'math formula', look: can, run: (ui) => { ui.input.run(ui.input.newEquation); ui.input.focus(); } },
  { id: 'media', label: 'Video or sound', icon: icons.video, group: 'Insert', words: 'film movie audio music', picks: true, look: can, run: async (ui) => { await (await import('../media.ts')).chooseMedia(ui); } },
  { id: 'draw-duplicate', label: 'Duplicate', icon: draw.duplicate, group: 'Picture and shape', keys: 'Mod+D', typed: true, look: some, run: async (ui) => { const { duplicateDrawings } = await import('../../../slides/edit/drawings.ts'); ui.drawings((document, selection) => duplicateDrawings(document, selection)); } },
  {
    id: 'draw-align', label: 'Align', icon: draw.alignLeft, kind: 'menu', group: 'Picture and shape', words: 'distribute arrange slide', look: some,
    entries: (ui) => [
      ...EDGES.flatMap(([to], i) => [...(i === 3 ? ['-'] : []), `draw-align-${to}`]), '-', 'draw-spread-across', 'draw-spread-down',
      ...(ui.drawn.length > 1 ? ['-', { label: 'Align to the slide', icon: draw.size, menu: EDGES.map(([to, label, icon]) => ({ label, icon, run: (ui: SlidesUi) => alignTo(ui, to, true) })) }] : []),
    ],
  },
  ...EDGES.map(([to, label, icon]): Control<SlidesUi> => ({ id: `draw-align-${to}`, label: `Align ${label.toLowerCase()}`, icon, group: 'Picture and shape', look: some, run: (ui) => alignTo(ui, to) })),
  {
    id: 'draw-merge', label: 'Merge shapes', icon: draw.merge, kind: 'menu', group: 'Picture and shape', words: 'union combine fragment intersect subtract', look: ({ drawn }) => (drawn.length > 1 ? {} : { off: true }),
    entries: () => MERGES.map(([how, label]) => ({ label, run: async (ui) => { const { merging } = await import('../../../slides/input/merge/index.ts'); ui.input.run(merging(how, ui.view.environment)); } })),
  },
];
