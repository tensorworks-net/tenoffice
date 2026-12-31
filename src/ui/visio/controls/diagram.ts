// What a sketch does without, and Visio is for: lines that find their way, what holds shapes together, and what is known about them.
import {
  actionsOf, addCallout, containerProps, containersOf, dataOf, disbandContainers, FIELDS, fitContainers, insertContainer, insertField, insertItem, insertLanes, isContainer, itemsOf, lineJumpsOf, listOf, makeContainer, mergeShapes, openText, headingAt, resetRoutes, reverseLines, routeOf, runAction, selectMembers, selectShapes, setContainer, setLineJumps, structureOf, takeOut, tidyShapes, type Made, type Merging, type Route, type ShapeAction, type TidyOptions,
} from '../../../visio/edit/index.ts';
import type { Rect } from '../../../core/paint/scene.ts';
import type { Control, Entries, Entry, Look } from '../../kit/control.ts';
import * as icons from '../../kit/icons/visio.ts';
import { picture } from '../../kit/icons/insert.ts';
import { cut, plus } from '../../kit/icons/base.ts';
import { link } from '../../kit/icons/text.ts';
import { chain } from '../../../core/document/op.ts';
import type { TextSelection } from '../../../core/text/edit/index.ts';
import { textOf } from '../../../core/text/edit/selection.ts';
import { textLength } from '../../../core/text/text.ts';
import { isText, shapesIn, type ChartSelection } from '../../../visio/input/index.ts';
import type { VisioDocument } from '../../../visio/model.ts';
import type { ChartUi } from '../ui.ts';

const forCharts = (look: Look = {}) => (ui: ChartUi): Look => ({ ...look, gone: ui.isSketch });
const some = (ui: ChartUi): Look => ({ off: !ui.picked.length, gone: ui.isSketch });
const lines = (ui: ChartUi): Look => ({ off: !ui.lines.length, gone: ui.isSketch });
const panel = (id: string, label: string, icon: string, words: string, show: (ui: ChartUi) => Promise<unknown>): Control<ChartUi> =>
  ({ id: `${id}-panel`, label, icon, group: 'View', words, opens: true, look: (ui) => ({ on: ui.shell.hasSide(id), gone: ui.isSketch }), run: async (ui) => { await show(ui); } });

// ---- lines ----

const ROUTES: readonly (readonly [Route, string, string])[] = [['corners', 'With corners', icons.corners], ['straight', 'Straight', icons.straight], ['curved', 'Curved', icons.curved]];
const routeNow = (ui: ChartUi): Route | undefined => { const [first] = ui.lines; return first ? routeOf(first.view) : ui.fresh.route; };
const JUMPS = [['page', 'Use page settings'], ['never', 'Never jump'], ['always', 'Always jump'], ['other', 'Other line jumps'], ['neither', 'Neither line jumps']] as const;

function lineEntries(ui: ChartUi): Entries<ChartUi> {
  const now = routeNow(ui), lines = ui.lines;
  return [
    ...ROUTES.map(([to, label, icon]) => ({ label, icon, one: true as const, on: now === to, run: (on: ChartUi) => { on.route(to); } })),
    !!lines.length && lines.every(({ view }) => view.number('ObjType') === 2) && {
      label: 'Line jumps', menu: JUMPS.map(([how, label]) => ({
        label, one: true, on: lines.every(({ view }) => lineJumpsOf(view) === how),
        run: (on: ChartUi) => on.shapes((document, selection) => setLineJumps(document, selection, how)),
      })),
    },
    ...(lines.length ? ['-' as const, { label: 'Reverse', run: (on: ChartUi) => on.shapes(reverseLines) }, { label: 'Reroute', run: (on: ChartUi) => on.shapes((document, selection) => resetRoutes(document, selection)) }] : []),
  ];
}

// ---- laying it all out ----

const TIDY: readonly (readonly [string, TidyOptions?])[] = [
  ['Top to bottom', { direction: 'down' }], ['Left to right', { direction: 'right' }], ['Bottom to top', { direction: 'up' }], ['Right to left', { direction: 'left' }], ['-'],
  ['Tree', { how: 'tree' }], ['Tree across', { how: 'tree', direction: 'right' }], ['Mind map', { how: 'tree', direction: 'both' }], ['Circle', { how: 'circle' }], ['Rows', { how: 'grid' }],
];
function tidy(ui: ChartUi, options: TidyOptions): void {
  const [first] = ui.picked, isPart = ui.picked.length > 1 || (first !== undefined && isContainer(first.view)); // one shape alone is nothing to lay out: then it is for all
  if (!ui.input.run((document, selection) => { const { ops } = tidyShapes(document, isPart ? shapesIn(selection) : { shapes: [] }, ui.path, options); return { ops, selection }; })) return;
  const { drawn } = ui.view;
  if (drawn) ui.bring(drawn);
  ui.focus();
}

// ---- several into one, and what a shape offers itself ----

const MERGING: readonly (readonly [how: Merging, label: string, icon: string, forOne?: true])[] = [
  ['union', 'Union', icons.union], ['combine', 'Combine outlines', icons.combine], ['join', 'Join paths', icons.connector],
  ['intersect', 'Only what they share', icons.intersect], ['subtract', 'The first without the rest', icons.subtract], ['fragment', 'Into pieces', icons.fragment, true], ['trim', 'Cut where lines meet', cut, true],
];
function merge(ui: ChartUi, how: Merging): void {
  let isTooMuch = false;
  ui.shapes((document, selection) => { const { tooMuch = false, ...made } = mergeShapes(document, selection, how); isTooMuch = tooMuch; return made; });
  if (isTooMuch) ui.kit.say('These shapes are too intricate for that');
  ui.focus();
}
export const ownActions = (ui: ChartUi): ShapeAction[] => { const [first] = ui.picked; return first && !ui.isSketch ? actionsOf(first.view) : []; };

function actionMenu(ui: ChartUi): Entries<ChartUi> {
  const entries: Entry<ChartUi>[] = [];
  let group: string | undefined, items = entries;
  for (const { key, label, on = false, off = false, begins, flyout } of ownActions(ui)) {
    if (flyout && group !== flyout.key) {
      if (flyout.begins && entries.length) entries.push('-');
      items = [];
      entries.push({ label: flyout.label, off: !!flyout.off, menu: items });
    }
    group = flyout?.key;
    if (!flyout) items = entries;
    if (begins && items.length) items.push('-');
    items.push({ label, on, off, run: (now) => now.shapes((document, selection) => runAction(document, selection, key)) });
  }
  return entries;
}

// ---- containers ----

const middleBox = ({ view: { middle: [x, y] } }: ChartUi, width: number, height: number): Rect => ({ x: x - width / 2, y: y - height / 2, width, height });
// Something new, of which the heading is written next.
function put(ui: ChartUi, make: Parameters<ChartUi['shapes']>[0]): void {
  if (!ui.shapes(make)) return;
  const [first] = ui.picked, opened = first && openText(ui.document, headingAt(ui.document, first.path));
  if (opened) { const { path } = opened.selection.focus; ui.input.select({ anchor: { path, offset: 0 }, focus: { path, offset: textLength(textOf(ui.document, path)) - 1 } }); } // the next letter takes the place of all of it
  ui.focus();
}
const newContainer = (ui: ChartUi, isList = false): void => { put(ui, (document, selection): Made => (selection.shapes.length ? makeContainer(document, selection, { title: 'Title', list: isList }) : insertContainer(document, ui.path, middleBox(ui, 252, 180), { title: 'Title', list: isList }))); };
const newLanes = (ui: ChartUi, direction: 'across' | 'down'): void => { ui.shapes((document) => insertLanes(document, ui.path, middleBox(ui, direction === 'across' ? 540 : 432, direction === 'across' ? 270 : 360), { lanes: ['Who', 'Who', 'Who'], title: 'Process', direction })); ui.focus(); };

const SIZES = [['fixed', 'Keeps its size'], ['grow', 'Grows with it'], ['fit', 'Always fits']] as const;
function containerEntries(ui: ChartUi): Entries<ChartUi> {
  const [first] = ui.picked, own = first && isContainer(first.view) ? first : undefined, props = own && containerProps(own.view), list = first && (own && structureOf(own.view) === 'list' ? own.view : listOf(first.view)), isInside = first !== undefined && containersOf(first.view).length > 0;
  const beginning: Entries<ChartUi> = [
    { label: first && !own ? 'Container around it' : 'Container', icon: icons.container, run: (on) => { newContainer(on); } }, { label: first && !own ? 'List around it' : 'List', icon: icons.list, run: (on) => { newContainer(on, true); } }, '-',
    { label: 'Swimlanes across', run: (on) => { newLanes(on, 'across'); } }, { label: 'Swimlanes down', run: (on) => { newLanes(on, 'down'); } },
  ];
  if (!own && !isInside) return beginning;
  return [
    ...beginning, '-',
    ...(list?.shape ? [{ label: listItem(list.string('User.msvSDListRequiredCategories')), run: (on: ChartUi) => { on.shapes((document) => { const path = on.pathOf(list.id), items = itemsOf(list), at = first ? items.findIndex(({ id }) => id === first.view.id) : -1; return path && insertItem(document, path, at < 0 ? items.length : at + 1); }); } }] : []),
    ...(isInside ? [{ label: 'Take it out', run: (on: ChartUi) => on.shapes(takeOut) }] : []),
    ...(own && props ? [
      { label: 'Select what is in it', run: (on: ChartUi) => { on.select(selectMembers(on.document, selectShapes(own.path))); } }, { label: 'Fit it to what is in it', run: (on: ChartUi) => on.shapes(fitContainers) },
      { label: 'Size', menu: SIZES.map(([size, label]) => ({ label, one: true as const, on: props.size === size, run: (on: ChartUi) => on.shapes((document, selection) => setContainer(document, selection, { size })) })) },
      { label: 'Nothing goes in or out', on: props.locked ?? false, run: (on: ChartUi) => on.shapes((document, selection) => setContainer(document, selection, { locked: !props.locked })) },
      { label: 'Take away only the container', run: (on: ChartUi) => on.shapes(disbandContainers) },
    ] : []),
  ];
}
const listItem = (category: string): string => (/swimlane/i.test(category) ? 'Add a lane after it' : 'Add an item after it');

// ---- what a text says of the drawing ----

const SAID: readonly (readonly [keyof typeof FIELDS, string])[] = [['pageNumber', 'Page number'], ['pages', 'Number of pages'], ['pageName', 'Name of the page'], ['title', 'Title of the drawing'], ['author', 'Author'], ['width', 'Width of the shape'], ['height', 'Height of the shape']];
const say = (formula: string, format?: string) => (ui: ChartUi): void => {
  ui.input.run((document, selection) => {
    const insert = (now: VisioDocument, at: TextSelection) => insertField(now, at, formula, format), [first] = ui.picked;
    if (isText(selection)) return insert(document, selection);
    const opened = first && openText(document, first.path);
    return opened && chain<VisioDocument, ChartSelection>(document, opened.selection, () => opened, (now, at) => (isText(at) ? insert(now, at) : { ops: [], selection: at }));
  });
  ui.focus();
};
function fieldEntries(ui: ChartUi): Entries<ChartUi> {
  const [first] = ui.picked, data = first ? dataOf(first.view) : [];
  return [...SAID.map(([name, label]) => ({ label, run: say(FIELDS[name], name === 'width' || name === 'height' ? '0.00 u' : undefined) })), ...(data.length ? ['-' as const, ...data.map(({ key, label }) => ({ label, run: say(`Prop.${key}`) }))] : [])];
}

const canCall = (ui: ChartUi): Look => ({ off: ui.picked.length !== 1 || ui.lines.length > 0, gone: ui.isSketch });

// What is behind the three dots, by what it is for.
const together = (id: string, label: string, icon: string, group: string, entries: Entries<ChartUi>): Control<ChartUi> => ({ id, label, icon, kind: 'menu', group, look: forCharts(), entries: () => entries });

export const DIAGRAM_CONTROLS: readonly Control<ChartUi>[] = [
  together('insert', 'Insert', plus, 'Insert', [{ label: 'Image', icon: picture, picks: true, run: (ui) => ui.shell.act('picture') }, 'containers', 'callout', 'comment', 'link', 'field', '-', 'import']),
  together('arrange-more', 'Arrange', icons.arrange, 'Arrange', ['order', 'turn', 'position', 'lock', '-', 'change-shape', 'merge', '-', 'tidy', 'reroute']),
  together('design', 'Design', icons.theme, 'Style', ['theme', 'shape-style', 'page-setup', 'header']),
  together('beside', 'Panels', icons.data, 'View', ['shapes-panel', 'data-panel', 'layers-panel', 'comments-panel', 'sheet-panel']),
  { id: 'connectors', label: 'Connectors', icon: icons.connector, kind: 'menu', group: 'Style', words: 'line route corners curved straight', look: (ui) => ({ gone: ui.isSketch, icon: ROUTES.find(([one]) => one === routeNow(ui))?.[2] ?? icons.connector }), entries: lineEntries },
  { id: 'tidy', label: 'Lay out', icon: icons.diagram, kind: 'menu', group: 'Arrange', words: 'automatic layout tidy tree circle flowchart', look: forCharts(), entries: () => TIDY.map(([label, options]) => (options ? { label, run: (ui) => { tidy(ui, options); } } : '-')) },
  { id: 'theme', label: 'Theme', icon: icons.theme, kind: 'panel', group: 'Style', words: 'colors design variant', look: forCharts(), panel: async (ui) => (await import('../themes.ts')).themePanel(ui) },
  { id: 'shape-style', label: 'Shape style', icon: icons.master, kind: 'panel', group: 'Style', words: 'quick style theme look', look: some, panel: async (ui, close) => (await import('../themes.ts')).stylePanel(ui, close) },
  { id: 'change-shape', label: 'Change shape', icon: icons.replace, kind: 'panel', group: 'Style', words: 'replace another kind convert', look: (ui) => ({ off: ui.picked.length === ui.lines.length, gone: ui.isSketch }), panel: async (ui, close) => (await import('../change.ts')).shapePanel(ui, close) },
  { id: 'change-outline', label: 'Change shape', icon: icons.replace, kind: 'menu', group: 'Style', words: 'replace another kind convert', look: (ui) => ({ off: ui.picked.length === ui.lines.length, gone: !ui.isSketch }), entries: async () => (await import('../change.ts')).outlineEntries() },
  { id: 'merge', label: 'Combine', icon: icons.union, kind: 'menu', group: 'Arrange', words: 'union join paths intersect subtract fragment trim offset merge boolean', look: some, entries: (ui) => [
    ...MERGING.map(([how, label, icon, forOne = false]) => ({ label, icon, off: !forOne && ui.picked.length < 2, run: (on: ChartUi) => { merge(on, how); } })),
    { label: 'Lines beside the outline…', icon: icons.fitPage, run: async (on) => (await import('../dialogs/shape.ts')).linesBeside(on) },
  ] },
  { id: 'keep-shape', label: 'Add to shapes', icon: icons.master, group: 'Insert', words: 'stencil master library', opens: true, look: some, run: async (ui) => (await import('../change.ts')).keepShape(ui) },
  { id: 'options', label: 'Options', icon: icons.data, kind: 'menu', group: 'Style', words: 'actions of the shape', look: (ui) => ({ off: !ownActions(ui).length, gone: ui.isSketch }), entries: actionMenu },
  { id: 'reverse', label: 'Reverse lines', icon: icons.connector, group: 'Arrange', look: lines, run: (ui) => ui.shapes(reverseLines) },
  { id: 'reroute', label: 'Reroute all lines', icon: icons.connector, group: 'Arrange', words: 'reroute connectors', look: forCharts(), run: (ui) => ui.change((document, selection) => resetRoutes(document, selection, ui.path)) },
  { id: 'containers', label: 'Container', icon: icons.container, kind: 'menu', group: 'Insert', words: 'swimlane list group', look: forCharts(), entries: containerEntries },
  { id: 'callout', label: 'Callout', icon: icons.callout, group: 'Insert', words: 'note comment bubble', look: canCall, run: (ui) => { const [first] = ui.picked; if (first) put(ui, (document) => addCallout(document, first.path)); } },
  { id: 'comment', label: 'Comment', icon: icons.comment, group: 'Insert', words: 'note remark', opens: true, look: forCharts(), run: async (ui) => { (await import('../sides/comments.ts')).newComment(ui); } },
  { id: 'field', label: 'Field', icon: icons.field, kind: 'menu', group: 'Insert', words: 'page number name date title', look: (ui) => ({ off: ui.picked.length !== 1, gone: ui.isSketch }), entries: fieldEntries },
  { id: 'link', label: 'Link', icon: link, group: 'Insert', keys: 'Mod+K', words: 'hyperlink address url', opens: true, look: some, run: async (ui) => (await import('../dialogs/shape.ts')).linkShape(ui) },
  { id: 'position', label: 'Size and position', icon: icons.scale, group: 'Arrange', words: 'width height angle move', opens: true, look: (ui) => ({ off: ui.picked.length === ui.lines.length }), run: async (ui) => (await import('../dialogs/shape.ts')).placeByNumber(ui) },
  { id: 'page-setup', label: 'Page setup', icon: icons.pages, group: 'File', words: 'size paper orientation scale background line jumps crossings', opens: true, look: forCharts(), run: async (ui) => (await import('../dialogs/page.ts')).setUpPage(ui) },
  { id: 'header', label: 'Header and footer', icon: icons.field, group: 'File', words: 'print page number', opens: true, look: forCharts(), run: async (ui) => (await import('../dialogs/page.ts')).setUpHeader(ui) },
  panel('shapes', 'More shapes', icons.shapes, 'stencil library symbols flowchart network', async (ui) => (await import('../sides/shapes.ts')).showShapes(ui)),
  panel('data', 'Shape data', icons.data, 'properties fields', async (ui) => (await import('../sides/data.ts')).showData(ui)),
  panel('layers', 'Layers', icons.layers, 'visible hide lock', async (ui) => (await import('../sides/layers.ts')).showLayers(ui)),
  panel('comments', 'Comments', icons.comment, 'notes remarks', async (ui) => (await import('../sides/comments.ts')).showComments(ui)),
  panel('sheet', 'ShapeSheet', icons.cells, 'cells formulas', async (ui) => (await import('../sides/sheet.ts')).showSheet(ui)),
];
