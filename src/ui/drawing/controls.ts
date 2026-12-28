// Pictures, shapes and charts: putting them in, and what is done to those that are selected. The same in all three applications.
import type { Drawing, Geometry, ImageFill } from '../../core/drawing/model.ts';
import type { Control, Look } from '../kit/control.ts';
import * as icons from '../kit/icons/draw.ts';
import * as insert from '../kit/icons/insert.ts';
import type { DrawingCommand, DrawingUi } from './ui.ts';

type Edits = typeof import('../../core/drawing/edit/index.ts');
const edits = (): Promise<Edits> => import('../../core/drawing/edit/index.ts');

const some = ({ drawn }: DrawingUi): Look => (drawn.length ? {} : { off: true });
const several = ({ drawn }: DrawingUi): Look => (drawn.length > 1 ? {} : { off: true });
const picture = ({ drawn }: DrawingUi): Look => (drawn.some(({ type }) => type === 'picture') ? {} : { off: true });
const hasLook = ({ drawn }: DrawingUi): Look => (drawn.some(({ type }) => type === 'shape' || type === 'picture') ? {} : { off: true });
export const canInsert = ({ canInsert: can }: DrawingUi): Look => (can ? {} : { off: true });

const act = (id: string, label: string, icon: string, look: (ui: DrawingUi) => Look, command: (all: Edits) => DrawingCommand, more: Partial<Control<DrawingUi>> = {}): Control<DrawingUi> =>
  ({ id: `draw-${id}`, label, icon, group: 'Picture and shape', look, run: async (ui: DrawingUi) => ui.draw(command(await edits())), ...more }) as Control<DrawingUi>;
const menu = (id: string, label: string, icon: string, look: (ui: DrawingUi) => Look, entries: readonly string[], words = ''): Control<DrawingUi> =>
  ({ id: `draw-${id}`, label, icon, kind: 'menu', group: 'Picture and shape', words, look, entries: () => entries.map((entry) => (entry === '-' ? entry : `draw-${entry}`)) });

type Looking = Extract<Drawing, { type: 'shape' | 'picture' }>;
const looking = ({ drawn }: DrawingUi): Looking | undefined => drawn.find((drawing): drawing is Looking => drawing.type === 'shape' || drawing.type === 'picture');
const WIDTHS = [0.25, 0.5, 1, 1.5, 2.25, 3, 4.5, 6], DASHES = [['solid', 'Solid'], ['sysDot', 'Dots'], ['sysDash', 'Short dashes'], ['dash', 'Dashes'], ['lgDash', 'Long dashes'], ['dashDot', 'Dash and dot'], ['lgDashDotDot', 'Dash and two dots']] as const;

export const pictureFile = 'image/png,image/jpeg,image/gif,image/webp,image/svg+xml,image/bmp,image/tiff';

// The computer's own window for a file. Nothing, if it is closed again.
export const chooseFile = (accept: string): Promise<File | undefined> => new Promise((resolve) => {
  const input = document.createElement('input');
  Object.assign(input, { type: 'file', accept });
  input.addEventListener('change', () => { resolve(input.files?.[0]); });
  input.addEventListener('cancel', () => { resolve(undefined); });
  input.click();
});

async function choosePicture(use: (media: ReturnType<typeof import('../../core/drawing/edit/media.ts').pictureFrom>) => unknown): Promise<void> {
  const [file, { pictureFrom }] = await Promise.all([chooseFile(pictureFile), import('../../core/drawing/edit/media.ts')]);
  if (file) use(pictureFrom(new Uint8Array(await file.arrayBuffer()), file.type, file.name));
}

export const DRAWING_CONTROLS: readonly Control<DrawingUi>[] = [
  { id: 'picture', label: 'Picture', icon: insert.picture, group: 'Insert', words: 'image photo file', picks: true, look: canInsert, run: (ui) => choosePicture((media) => ui.putPicture(media)) },
  { id: 'shapes', label: 'Shapes', icon: insert.shapes, kind: 'panel', group: 'Insert', width: 330, words: 'rectangle circle arrow line draw', look: canInsert, panel: async (ui, close) => (await import('./shapes.ts')).shapePanel(ui, close) },
  { id: 'text-box', label: 'Text box', icon: insert.textBox, group: 'Insert', look: canInsert, run: async (ui) => { const { textBox } = await edits(); await ui.tool({ make: (frame) => textBox(frame), size: [160, 60] }); } },
  { id: 'chart', label: 'Chart', icon: insert.chart, kind: 'panel', group: 'Insert', width: 300, words: 'graph columns pie line', look: canInsert, panel: async (ui, close) => (await import('./charts.ts')).newChartPanel(ui, close) },
  { id: 'pen', label: 'Pen', icon: insert.pen, kind: 'menu', group: 'Insert', words: 'ink draw freehand highlighter eraser', look: canInsert, entries: async () => (await import('./shapes.ts')).penEntries() },

  {
    id: 'draw-fill', label: 'Fill', icon: icons.fill, kind: 'color', group: 'Picture and shape', none: 'No fill', words: 'color background', look: hasLook, palette: ({ palette }) => palette,
    pick: async (ui, color) => { const { setLook } = await edits(); ui.draw((document, selection, options) => setLook(document, selection, { fill: color ? { type: 'solid', color } : { type: 'none' } }, options)); },
  },
  {
    id: 'draw-line', label: 'Outline', icon: icons.line, kind: 'color', group: 'Picture and shape', none: 'No outline', words: 'border line color', look: hasLook, palette: ({ palette }) => palette,
    pick: async (ui, color) => { const { setLook } = await edits(); ui.draw((document, selection, options) => setLook(document, selection, { line: { fill: color ? { type: 'solid', color } : { type: 'none' } } }, options)); },
  },
  {
    id: 'draw-width', label: 'Line width and dashes', icon: icons.width, kind: 'menu', group: 'Picture and shape', words: 'outline thickness', look: hasLook,
    entries(ui) {
      const line = looking(ui)?.line, change = (to: object) => async () => { const { setLook } = await edits(); ui.draw((document, selection, options) => setLook(document, selection, { line: to }, options)); };
      return [...WIDTHS.map((width) => ({ label: `${width} pt`, on: line?.width === width, one: true, run: change({ width }) })), '-', ...DASHES.map(([dash, label]) => ({ label, on: (line?.dash ?? 'solid') === dash, one: true, run: change({ dash }) }))];
    },
  },
  {
    id: 'draw-arrows', label: 'Arrowheads', icon: icons.arrows, kind: 'menu', group: 'Picture and shape', look: hasLook,
    entries: (ui) => ([['None', 'none', 'none'], ['At the end', 'none', 'triangle'], ['At the start', 'triangle', 'none'], ['At both ends', 'triangle', 'triangle']] as const).map(([label, head, tail]) => ({
      label, run: async () => { const { setLook } = await edits(); ui.draw((document, selection, options) => setLook(document, selection, { line: { head: { type: head }, tail: { type: tail } } }, options)); },
    })),
  },
  {
    id: 'draw-effects', label: 'Shadow and glow', icon: icons.effects, kind: 'menu', group: 'Picture and shape', words: 'effects soft edges reflection', look: hasLook,
    entries: (ui) => {
      const set = (label: string, effects: object | null) => ({ label, run: async () => { const { setLook } = await edits(); ui.draw((document, selection, options) => setLook(document, selection, { effects }, options)); } }), black = { rgb: '000000', changes: [['alpha', 0.4]] as const };
      return [
        set('No effects', null), '-', set('Shadow below', { outerShadow: { blur: 5, distance: 3, direction: 90, color: black } }), set('Shadow to the right', { outerShadow: { blur: 5, distance: 4, direction: 45, color: black } }), set('Shadow all around', { outerShadow: { blur: 9, distance: 0, direction: 0, color: black } }),
        set('Glow', { glow: { radius: 8, color: { theme: 'accent1', changes: [['alpha', 0.4]] } } }), set('Soft edges', { softEdge: { radius: 5 } }), set('Reflection', { reflection: { blur: 0.5, distance: 0, direction: 90, startOpacity: 0.4, endOpacity: 0, startAt: 0, endAt: 0.5, fadeDirection: 90, scaleY: -1, align: 'bl', rotateWithShape: false } }),
      ];
    },
  },
  { id: 'draw-shape', label: 'Change shape', icon: insert.shapes, kind: 'panel', group: 'Picture and shape', width: 330, look: hasLook, panel: async (ui, close) => (await import('./shapes.ts')).changePanel(async (geometry: Geometry) => { close(); const { setGeometry } = await edits(); ui.draw((document, selection) => setGeometry(document, selection, geometry)); }) },
  { id: 'draw-points', label: 'Edit points', icon: icons.points, group: 'Picture and shape', words: 'freeform curve', look: hasLook, run: async (ui) => { const { PointEditing } = await import('../../core/drawing/edit/pointer/modes/index.ts'); await ui.mode(new PointEditing()); } },
  { id: 'draw-crop', label: 'Crop', icon: icons.crop, group: 'Picture and shape', words: 'cut trim', look: picture, run: async (ui) => { const { cropping } = await import('../../core/drawing/edit/pointer/modes/index.ts'); await ui.mode(cropping); } },
  { id: 'draw-replace', label: 'Replace picture', icon: icons.replace, group: 'Picture and shape', picks: true, look: picture, run: (ui) => choosePicture(async (media) => { const { replacePicture } = await edits(); ui.draw((document, selection, options) => replacePicture(document, selection, media, options)); }) },
  act('reset', 'Reset picture', icons.replace, picture, ({ resetPicture }) => (document, selection, options) => resetPicture(document, selection, options)),
  {
    id: 'draw-opacity', label: 'Transparency', icon: icons.opacity, kind: 'menu', group: 'Picture and shape', words: 'opacity', look: picture,
    entries: (ui) => [0, 15, 30, 50, 65, 80, 95].map((percent) => ({
      label: `${percent}%`, on: Math.round((1 - ((ui.drawn.find((drawing) => drawing.type === 'picture') as { image?: ImageFill } | undefined)?.image?.opacity ?? 1)) * 100) === percent, one: true,
      run: async () => { const { setPicture } = await edits(); ui.draw((document, selection) => setPicture(document, selection, { opacity: percent ? 1 - percent / 100 : null })); },
    })),
  },

  menu('order', 'Order', icons.front, some, ['front', 'forward', 'backward', 'back'], 'front back arrange'),
  act('front', 'Bring to front', icons.front, some, ({ reorder }) => (document, selection) => reorder(document, selection, 'front')),
  act('forward', 'Bring forward', icons.forward, some, ({ reorder }) => (document, selection) => reorder(document, selection, 'forward')),
  act('backward', 'Send backward', icons.backward, some, ({ reorder }) => (document, selection) => reorder(document, selection, 'backward')),
  act('back', 'Send to back', icons.back, some, ({ reorder }) => (document, selection) => reorder(document, selection, 'back')),
  menu('align', 'Align', icons.alignLeft, several, ['align-left', 'align-center', 'align-right', '-', 'align-top', 'align-middle', 'align-bottom', '-', 'spread-across', 'spread-down'], 'distribute arrange'),
  ...([['left', 'Align left edges', icons.alignLeft], ['center', 'Align centers', icons.alignCenter], ['right', 'Align right edges', icons.alignRight], ['top', 'Align top edges', icons.alignTop], ['middle', 'Align middles', icons.alignMiddle], ['bottom', 'Align bottom edges', icons.alignBottom]] as const)
    .map(([to, label, icon]) => act(`align-${to}`, label, icon, several, ({ align }) => (document, selection, options) => align(document, selection, to, options))),
  act('spread-across', 'Even spaces across', icons.spreadAcross, ({ drawn }) => (drawn.length > 2 ? {} : { off: true }), ({ distribute }) => (document, selection, options) => distribute(document, selection, 'horizontal', options)),
  act('spread-down', 'Even spaces down', icons.spreadDown, ({ drawn }) => (drawn.length > 2 ? {} : { off: true }), ({ distribute }) => (document, selection, options) => distribute(document, selection, 'vertical', options)),
  menu('turn', 'Rotate', icons.rotateRight, some, ['rotate-right', 'rotate-left', '-', 'flip-across', 'flip-down'], 'flip turn mirror'),
  act('rotate-right', 'Rotate right 90°', icons.rotateRight, some, ({ rotate }) => (document, selection, options) => rotate(document, selection, 90, options)),
  act('rotate-left', 'Rotate left 90°', icons.rotateLeft, some, ({ rotate }) => (document, selection, options) => rotate(document, selection, -90, options)),
  act('flip-across', 'Flip horizontally', icons.flipAcross, some, ({ flip }) => (document, selection, options) => flip(document, selection, 'horizontal', options)),
  act('flip-down', 'Flip vertically', icons.flipDown, some, ({ flip }) => (document, selection, options) => flip(document, selection, 'vertical', options)),
  act('group', 'Group', icons.group, several, ({ group }) => (document, selection, options) => group(document, selection, options), { keys: 'Mod+G' }),
  act('ungroup', 'Ungroup', icons.ungroup, ({ drawn }) => (drawn.some(({ type }) => type === 'group') ? {} : { off: true }), ({ ungroup }) => (document, selection) => ungroup(document, selection), { keys: 'Mod+Shift+G' }),
  act('duplicate', 'Duplicate', icons.duplicate, some, ({ duplicate }) => (document, selection, options) => duplicate(document, selection, options), { keys: 'Mod+D' }),
  { id: 'draw-size', label: 'Size and position', icon: icons.size, group: 'Picture and shape', words: 'width height rotation', look: some, run: async (ui) => { await (await import('./dialogs.ts')).sizeDialog(ui); } },
  { id: 'draw-alt', label: 'Description', icon: icons.alt, group: 'Picture and shape', words: 'alt text accessibility', look: some, run: async (ui) => { await (await import('./dialogs.ts')).altDialog(ui); } },
];
