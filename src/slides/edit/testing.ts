// For tests: every command there is on presentations and drawings, each with what it takes chosen at random, and
// presentations to try them on.
import type { Dice } from '../../../test/dice.ts';
import { pick } from '../../../test/dice.ts';
import { randomChart, randomChartEdit } from '../../core/chart/edit/testing.ts';
import * as drawing from '../../core/drawing/edit/index.ts';
import { DIAGRAM_LAYOUTS, insertDiagram } from '../../core/drawing/edit/diagram/index.ts';
import { randomDiagramEdit } from '../../core/drawing/edit/diagram/testing.ts';
import { mergeShapes } from '../../core/drawing/edit/merge/index.ts';
import type { DrawingSelection, Handle, Place } from '../../core/drawing/edit/index.ts';
import type { Drawing, Fill, Picture, Shape, TableFrame } from '../../core/drawing/model.ts';
import type { Presets } from '../../core/drawing/geometry/presets.ts';
import { get, type Edit, type Path } from '../../core/document/op.ts';
import { encodePng } from '../../core/image/png.ts';
import * as text from '../../core/text/edit/index.ts';
import type { TextSelection } from '../../core/text/edit/index.ts';
import { paragraph, richText, run, textLength, type RichText } from '../../core/text/text.ts';
import { createPresentation } from '../create.ts';
import type { Presentation, Slide } from '../model.ts';
import { fitting, type SlideEnvironment } from '../layout/index.ts';
import { pasteHtml, pasteHtmlIntoText } from './clipboard/index.ts';
import { EFFECTS } from './effects/index.ts';
import * as slides from './index.ts';
import { BODIES, CHARACTERS, LOOKS, PARAGRAPHS, PICTURES, PROPERTIES, TRANSITIONS } from './testing-looks.ts';

export { oneOfEverything } from './testing-looks.ts';

// ---- presentations ----

const PNG = (color: number): Uint8Array => encodePng({ width: 4, height: 2, data: new Uint8Array(32).fill(color) });
const WORDS = ['one', 'two words', 'ox', 'a rather longer line of text that wraps', '', 'Ünïcode 😀', 'x\vy'];

// New ids come from the dice as well, so that a seed gives the same again. Undone by calling what it returns.
export function seedIds(roll: Dice): () => void {
  const { crypto } = globalThis, original = crypto.getRandomValues.bind(crypto);
  Object.defineProperty(crypto, 'getRandomValues', {
    configurable: true, writable: true, value: (array: Uint8Array | Uint32Array) => { for (let i = 0; i < array.length; i++) array[i] = roll(array instanceof Uint8Array ? 256 : 2 ** 32); return array; },
  });
  return () => void Object.defineProperty(crypto, 'getRandomValues', { configurable: true, writable: true, value: original });
}

const randomText = (roll: Dice): RichText => richText(Array.from({ length: 1 + roll(3) }, () => {
  const words = pick(roll, WORDS);
  return paragraph(words ? [run(words.slice(0, 2)), ...(words.length > 2 ? [run(words.slice(2), roll(2) ? { bold: true } : { size: 10 + roll(20) })] : [])] : [], roll(3) ? {} : { level: 1 + roll(3) });
}));
const randomFrame = (roll: Dice) => ({ x: roll(800), y: roll(400), width: 5 + roll(300), height: 5 + roll(200), ...(roll(4) === 0 && { rotation: roll(360) }), ...(roll(6) === 0 && { flipH: true }) });

function randomDrawing(roll: Dice, depth = 0, files: readonly string[] = ['p.png']): drawing.NewDrawing {
  const frame = randomFrame(roll);
  switch (roll(depth ? 4 : 7)) {
    case 0: return drawing.shape(pick(roll, ['rect', 'ellipse', 'roundRect', 'rightArrow', 'star5', 'bentConnector3']), frame, { text: randomText(roll), fill: { type: 'solid', color: { theme: 'accent2' } } });
    case 1: return drawing.textBox(frame, randomText(roll));
    case 2: return drawing.line([roll(500), roll(500)], [roll(500), roll(500)], { arrow: 'end' });
    case 3: return files.length ? drawing.picture(pick(roll, files), frame) : drawing.textBox(frame);
    case 4: return drawing.table(1 + roll(3), 1 + roll(3), frame);
    case 5: return drawing.chart(randomChart(roll), frame);
    default: return { type: 'group', name: 'Group', frame, inner: { x: 0, y: 0, width: 100, height: 100 }, children: Array.from({ length: 1 + roll(3) }, () => ({ ...randomDrawing(roll, depth + 1, files), id: drawing.newNumber() }) as Drawing) };
  }
}

export function randomPresentation(roll: Dice): Presentation {
  const blank: Presentation = { ...createPresentation(), media: { 'p.png': { type: 'image/png', data: PNG(1), name: '/ppt/media/p.png' } }, commentAuthors: { 1: { name: 'Ann' }, '{A}': { name: 'Bob' } } };
  const layouts = Object.keys(blank.layouts);
  const all = Array.from({ length: 1 + roll(4) }, (_, i): Slide => {
    const layout = pick(roll, layouts), holders = slides.shapesFor(blank, layout).map((shape): Shape => (shape.text && roll(2) ? { ...shape, text: randomText(roll) } : shape));
    return { id: String(256 + i), layout, shapes: [...holders, ...Array.from({ length: roll(4) }, () => ({ ...randomDrawing(roll), id: drawing.newNumber() }) as Drawing)] };
  });
  return { ...blank, slides: all, ...(roll(3) === 0 && { sections: [{ id: '{S}', name: 'All', slides: all.map(({ id }) => id) }] }) };
}

// ---- choosing ----

const HANDLES = Object.keys(drawing.HANDLES) as Handle[];
const PATTERNS: readonly Fill[] = [{ type: 'none' }, { type: 'solid', color: { rgb: '00FF00' } }, { type: 'gradient', angle: 45, stops: [{ at: 0, color: { theme: 'accent1' } }, { at: 1, color: { rgb: '0000FF' } }] }];

// A slide mostly, now and then a layout or a master.
function sheet(document: Presentation, roll: Dice): Path {
  const kind = roll(12);
  if (kind === 0 && Object.keys(document.layouts).length) return ['layouts', pick(roll, Object.keys(document.layouts))];
  if (kind === 1 && document.masterOrder.length) return ['masters', pick(roll, document.masterOrder)];
  return ['slides', roll(document.slides.length)];
}

function placesIn(document: Presentation, list: Path): { readonly path: Path; readonly drawing: Drawing }[] {
  const found: { path: Path; drawing: Drawing }[] = [], look = (at: Path): void => {
    for (const [i, own] of ((get(document, at) as readonly Drawing[] | undefined) ?? []).entries()) { found.push({ path: [...at, i], drawing: own }); if (own.type === 'group') look([...at, i, 'children']); }
  };
  look(list);
  return found;
}

const some = <T>(roll: Dice, items: readonly T[]): T[] => { const share = 1 + roll(3); return items.filter(() => roll(4) < share); };
function chosen(document: Presentation, roll: Dice, fits: (own: Drawing) => boolean = () => true): DrawingSelection {
  const all = placesIn(document, [...sheet(document, roll), 'shapes']).filter((place) => fits(place.drawing)), found = some(roll, all);
  return { drawings: (found.length || !all.length ? found : [pick(roll, all)]).map(({ path }) => ({ path })) };
}
const isPicture = (own: Drawing): own is Picture => own.type === 'picture';
const isTable = (own: Drawing): own is TableFrame => own.type === 'table';

function textAt(document: Presentation, roll: Dice): TextSelection | undefined {
  const at = [...sheet(document, roll), ...(roll(6) ? [] : ['notes']), 'shapes'], texts = slides.textsOfDrawings(document, { drawings: placesIn(document, at) });
  if (!texts.length) return undefined;
  const path = pick(roll, texts), length = textLength(get(document, path) as RichText), from = roll(Math.max(1, length)), to = roll(2) ? from : roll(Math.max(1, length)), other = pick(roll, texts);
  return roll(8) === 0 ? { anchor: { path, offset: 0 }, focus: { path: other, offset: 0 } } : text.select(path, from, to);
}

function cells(document: Presentation, roll: Dice): drawing.CellSelection | undefined {
  const tables = document.slides.flatMap((_, i) => placesIn(document, ['slides', i, 'shapes'])).filter(({ drawing: own }) => isTable(own));
  if (!tables.length) return undefined;
  const { path, drawing: own } = pick(roll, tables), { rows, columns } = (own as TableFrame).table;
  const cell = (): Place => ({ path: drawing.cellPath(path, roll(rows.length), roll(columns.length)) });
  return rows.length && columns.length ? { anchor: cell(), focus: cell() } : undefined;
}

const slideChoice = (document: Presentation, roll: Dice): slides.SlideSelection => slides.selectSlides(...some(roll, [...document.slides.keys()]));

// ---- commands ----

type Random = (document: Presentation, roll: Dice, presets: Presets | undefined) => (Edit<unknown> & { readonly detail?: string }) | undefined; // `detail`: which of several it was
const detailed = (made: { readonly name: string; readonly edit: Edit<unknown> } | undefined) => made && { ...made.edit, detail: made.name };
const by = (roll: Dice): readonly [number, number] => [roll(200) - 100, roll(200) - 100];
const onText = (command: (document: Presentation, selection: TextSelection, roll: Dice) => Edit<unknown>): Random => (document, roll) => { const at = textAt(document, roll); return at && command(document, at, roll); };
const onCells = (command: (document: Presentation, selection: drawing.CellSelection, roll: Dice) => Edit<unknown>): Random => (document, roll) => { const at = cells(document, roll); return at && command(document, at, roll); };
const onDrawings = (command: (document: Presentation, selection: DrawingSelection, roll: Dice, options: drawing.LookOptions) => Edit<unknown> | undefined, fits?: (own: Drawing) => boolean): Random => (document, roll, presets) => command(document, chosen(document, roll, fits), roll, slides.onSlides(document, presets));
const randomEffect = (roll: Dice): slides.Effect => pick(roll, Object.values<slides.Effect>(pick(roll, Object.values(EFFECTS))));
const randomPieces = (roll: Dice): slides.Pieces => ({ by: pick(roll, Object.values(slides.PIECES).flat()), level: 1 + roll(3), backwards: roll(3) === 0, ...(!roll(3) && { after: roll(3) }), ...(!roll(3) && { background: roll(2) === 0 }) });
const onAnimations = (command: (document: Presentation, selection: slides.AnimationSelection, roll: Dice) => Edit<unknown>): Random => (document, roll) => {
  const animated = document.slides.flatMap((_, i) => slides.animationsOf(document, ['slides', i])[0] ? [i] : []);
  return animated.length ? command(document, { animations: some(roll, slides.animationsOf(document, ['slides', pick(roll, animated)])) }, roll) : undefined;
};
const onComments = (command: (document: Presentation, selection: slides.SlideSelection, id: string) => Edit<unknown>): Random => (document, roll) => {
  const all = document.slides.flatMap(({ comments = [] }) => comments.map(({ id }) => id));
  return all.length ? command(document, slides.selectSlides(roll(document.slides.length)), pick(roll, all)) : undefined;
};
const anyLayout = (document: Presentation, roll: Dice): string => pick(roll, Object.keys(document.layouts)), anyMaster = (document: Presentation, roll: Dice): string => pick(roll, document.masterOrder);
const listFor = (document: Presentation, roll: Dice): Path => [...sheet(document, roll), 'shapes'];
const picturesOf = ({ media }: Presentation): string[] => Object.keys(media).filter((id) => media[id]!.type === 'image/png');
// Pictures that a look has are ones that this presentation has.
const withMedia = (document: Presentation, look: drawing.LookChange): drawing.LookChange => {
  const [media] = picturesOf(document);
  return look.fill?.type !== 'image' ? look : { ...look, fill: media === undefined ? PATTERNS[1]! : { ...look.fill, media } };
};
const HTML = ['<p>a <b>b</b></p><ul><li>c<ul><li>d</ul></ul>', '<table><tr><td>1<td rowspan=2>2<tr><td>3</table>', '<h1>T</h1><p style="color:red">x</p>'];

// Another presentation, to paste from.
const OTHER = ((): Presentation => {
  const blank = createPresentation(), theme = Object.keys(blank.themes)[0]!;
  return { ...blank, width: 720, height: 540, media: { 'p.png': { type: 'image/png', data: PNG(99), name: '/ppt/media/p.png' } }, themes: { [theme]: { ...blank.themes[theme]!, name: 'Other', colors: { ...blank.themes[theme]!.colors, accent1: { rgb: 'FF0000' } } } }, slides: [
    { id: '256', layout: Object.keys(blank.layouts)[1]!, shapes: [
      { type: 'shape', id: '2', placeholder: { type: 'title' }, text: richText('Other') }, { type: 'picture', id: '3', frame: { x: 9, y: 9, width: 40, height: 20 }, image: { type: 'image', media: 'p.png' } },
      { ...drawing.table(2, 2, { x: 50, y: 50, width: 200 }), id: '4' }, { ...drawing.textBox({ x: 5, y: 5, width: 50, height: 20 }, 'box'), id: '5' },
    ] },
  ] };
})();

export const COMMANDS: Readonly<Record<string, Random>> = {
  // Drawings
  insert: (document, roll) => drawing.insert(document, listFor(document, roll), [randomDrawing(roll, 0, picturesOf(document))], roll(2) ? undefined : 0),
  insertDrawing: (document, roll) => slides.insertDrawing(document, ['slides', roll(document.slides.length), 'shapes'], randomDrawing(roll, 0, picturesOf(document))),
  insertPicture: (document, roll) => slides.insertPictureOn(document, ['slides', roll(document.slides.length), 'shapes'], { type: 'image/png', data: PNG(roll(3)) }),
  insertMedia: (document, roll) => slides.insertMedia(document, ['slides', roll(document.slides.length), 'shapes'], { type: pick(roll, ['video/mp4', 'audio/mpeg']), data: Uint8Array.of(roll(3)) }, { type: 'image/png', data: PNG(7) }),
  insertConnector: (document, roll, presets) => {
    const list = ['slides', roll(document.slides.length), 'shapes'], shapes = placesIn(document, list).filter(({ path, drawing: own }) => path.length === 4 && own.type === 'shape' && !own.connector);
    const options = slides.onSlides(document, presets), end = (): drawing.EndPlace => {
      const to = shapes.length && roll(3) ? pick(roll, shapes) : undefined, frame = to && (to.drawing.frame ?? options.frameOf!(to.drawing, to.path)), sites = frame ? drawing.sitesOf(to.drawing, frame, options) : [];
      return sites.length ? { shape: to!.drawing.id, site: roll(sites.length) } : [roll(500), roll(500)];
    };
    return drawing.insertConnector(document, list, end(), end(), { preset: pick(roll, ['line', 'bentConnector3', 'curvedConnector3']) }, options);
  },
  duplicate: onDrawings((document, selection) => slides.duplicateDrawings(document, selection)),
  remove: onDrawings((document, selection) => slides.deleteDrawings(document, selection)),
  move: onDrawings((document, selection, roll, options) => drawing.move(document, selection, by(roll), options)),
  resize: onDrawings((document, selection, roll, options) => drawing.resize(document, selection, pick(roll, HANDLES), by(roll), { ...options, ...(roll(2) && { proportional: true }), ...(roll(2) && { centered: true }) })),
  place: onDrawings((document, selection, roll, options) => drawing.place(document, selection, { width: roll(300), x: roll(100) }, options)),
  rotate: onDrawings((document, selection, roll, options) => drawing.rotate(document, selection, roll(360), { ...options, together: roll(2) === 0 })),
  flip: onDrawings((document, selection, roll, options) => drawing.flip(document, selection, pick(roll, ['horizontal', 'vertical']), options)),
  nudge: onDrawings((document, selection, roll, options) => drawing.nudge(document, selection, pick(roll, ['left', 'right', 'up', 'down']), options)),
  group: onDrawings((document, selection, _, options) => drawing.group(document, selection, options)),
  ungroup: onDrawings((document, selection) => drawing.ungroup(document, selection), ({ type }) => type === 'group' || type === 'diagram'),
  reorder: onDrawings((document, selection, roll) => drawing.reorder(document, selection, pick(roll, ['front', 'back', 'forward', 'backward']))),
  align: onDrawings((document, selection, roll, options) => drawing.align(document, selection, pick(roll, ['left', 'center', 'right', 'top', 'middle', 'bottom']), options)),
  distribute: onDrawings((document, selection, roll, options) => drawing.distribute(document, selection, pick(roll, ['horizontal', 'vertical']), options)),
  adjust: onDrawings((document, selection, roll, options) => drawing.adjust(document, selection, 0, [roll(100), roll(100)], options)),
  editPoints: onDrawings((document, selection, roll, options) => drawing.editPoints(document, selection, pick(roll, [
    drawing.movePoint({ contour: 0, node: 1 }, [roll(100), roll(100)]), drawing.addPoint({ contour: 0, node: 0 }), drawing.removePoint({ contour: 0, node: 1 }), drawing.setSegment({ contour: 0, node: 0 }, 'curve'), drawing.setClosed(0, roll(2) === 0),
    drawing.moveControl({ contour: 0, node: 1 }, 'out', [roll(100), roll(100)], pick(roll, ['corner', 'smooth', 'symmetric'])),
  ]), options)),
  mergeShapes: onDrawings((document, selection, roll, options) => mergeShapes(document, selection, pick(roll, ['union', 'combine', 'fragment', 'intersect', 'subtract']), options)),
  setLook: onDrawings((document, selection, roll, options) => drawing.setLook(document, selection, withMedia(document, pick(roll, LOOKS)), options)),
  setConnectorEnd: onDrawings((document, selection, roll, options) => drawing.setConnectorEnd(document, selection, pick(roll, ['start', 'end']), [roll(500), roll(500)], options), drawing.isConnector),
  setGeometry: onDrawings((document, selection, roll) => drawing.setGeometry(document, selection, { preset: pick(roll, ['cube', 'heart', 'hexagon']) })),
  setBody: onDrawings((document, selection, roll) => drawing.setBody(document, selection, pick(roll, BODIES))),
  setProperties: onDrawings((document, selection, roll) => drawing.setProperties(document, selection, pick(roll, PROPERTIES))),
  applyFormat: (document, roll) => { const from = placesIn(document, listFor(document, roll))[0], format = from && drawing.formatOf(from.drawing); return format && drawing.applyFormat(document, chosen(document, roll), format); },
  crop: onDrawings((document, selection, roll, options) => drawing.crop(document, selection, pick(roll, HANDLES), by(roll), options), isPicture),
  cropToAspect: onDrawings((document, selection, roll, options) => drawing.cropToAspect(document, selection, 0.5 + roll(3), options), isPicture),
  replacePicture: onDrawings((document, selection, roll, options) => drawing.replacePicture(document, selection, { type: 'image/png', data: PNG(roll(4)) }, options), isPicture),
  fitPicture: onDrawings((document, selection, roll, options) => drawing.fitPicture(document, selection, pick(roll, ['fill', 'fit']), options), isPicture),
  setPicture: onDrawings((document, selection, roll) => drawing.setPicture(document, selection, pick(roll, PICTURES)), isPicture),
  resetPicture: onDrawings((document, selection, _, options) => drawing.resetPicture(document, selection, { ...options, size: true }), isPicture),

  // Charts
  editChart: (document, roll) => {
    const charts = document.slides.flatMap((_, i) => placesIn(document, ['slides', i, 'shapes'])).filter((place) => place.drawing.type === 'chart');
    return detailed(charts.length ? randomChartEdit(document, pick(roll, charts).path, roll) : undefined);
  },

  // Diagrams
  insertDiagram: (document, roll) => insertDiagram(document, listFor(document, roll), { x: roll(100), y: roll(100), width: 100 + roll(400), height: 100 + roll(300) }, { layout: pick(roll, DIAGRAM_LAYOUTS).id }),
  editDiagram: (document, roll) => {
    const diagrams = document.slides.flatMap((_, i) => placesIn(document, ['slides', i, 'shapes'])).filter((place) => place.drawing.type === 'diagram');
    return detailed(diagrams.length ? randomDiagramEdit(document, pick(roll, diagrams).path, roll) : undefined);
  },

  // Tables
  insertRows: onCells((document, at, roll) => drawing.insertRows(document, at, pick(roll, ['above', 'below']))),
  insertColumns: onCells((document, at, roll) => drawing.insertColumns(document, at, pick(roll, ['before', 'after']))),
  deleteRows: onCells((document, at) => drawing.deleteRows(document, at)),
  deleteColumns: onCells((document, at) => drawing.deleteColumns(document, at)),
  moveRows: onCells((document, at, roll) => drawing.moveRows(document, at, roll(4))),
  moveColumns: onCells((document, at, roll) => drawing.moveColumns(document, at, roll(4))),
  mergeCells: onCells((document, at) => drawing.mergeCells(document, at)),
  unmergeCells: onCells((document, at) => drawing.unmergeCells(document, at)),
  splitCell: onCells((document, at, roll) => drawing.splitCell(document, at, 1 + roll(2), 1 + roll(3))),
  resizeColumn: onCells((document, at, roll) => drawing.resizeColumn(document, at, roll(3), roll(60) - 30, roll(2) === 0)),
  resizeRow: onCells((document, at, roll) => drawing.resizeRow(document, at, roll(3), roll(60) - 30)),
  distributeColumns: onCells((document, at) => drawing.distributeColumns(document, at)),
  distributeRows: onCells((document, at) => drawing.distributeRows(document, at)),
  setColumnWidth: onCells((document, at, roll) => drawing.setColumnWidth(document, at, roll(200))),
  setRowHeight: onCells((document, at, roll) => drawing.setRowHeight(document, at, roll(100))),
  setCellBody: onCells((document, at, roll) => drawing.setCellBody(document, at, { anchor: pick(roll, ['top', 'center']) })),
  setTableStyle: onDrawings((document, { drawings: [place] }, roll) => place && drawing.setTableStyle(document, place, { style: roll(2) ? '{2D5ABB26-0587-4C30-8999-92F81FD0307C}' : null, parts: { bandedRows: roll(2) === 0 } }, roll(2) === 0), isTable),
  setCellFill: onCells((document, at, roll) => drawing.setCellFill(document, at, pick(roll, PATTERNS))),
  setCellBorders: onCells((document, at, roll) => drawing.setCellBorders(document, at, pick(roll, ['all', 'outside', 'inside']), { width: 1, fill: PATTERNS[1]! })),

  // Text
  type: onText((document, at, roll) => text.typeText(document, at, pick(roll, WORDS))),
  enter: onText((document, at) => text.splitParagraph(document, at)),
  backspace: onText((document, at) => text.deleteBackward(document, at)),
  delete: onText((document, at) => text.deleteForward(document, at)),
  link: onText((document, at, roll) => slides.setLink(document, at, roll(3) ? { url: 'https://b' } : null)),
  bold: onText((document, at) => slides.toggleText(document, at, 'bold')),
  larger: onText((document, at, roll) => slides.resizeText(document, at, pick(roll, [1, -1]))),
  indent: onText((document, at, roll) => slides.indentParagraphs(document, at, pick(roll, [1, -1]))),
  bullets: onText((document, at) => slides.toggleBullets(document, at)),
  formatText: onText((document, at, roll) => slides.formatText(document, at, pick(roll, CHARACTERS))),
  formatParagraphs: onText((document, at, roll) => slides.formatParagraphs(document, at, pick(roll, PARAGRAPHS))),
  clearFormatting: onText((document, at) => slides.clearFormatting(document, at)),
  replaceAll: (document, roll) => slides.replaceAll(document, undefined, { text: pick(roll, ['o', 'on', 'x']) }, { text: pick(roll, ['', 'zero', 'O']) }, { layouts: roll(3) === 0 }),
  openText: (document, roll) => { const { drawings: [first] } = chosen(document, roll); return first && slides.openText(document, first.path); },

  // Slides
  addSlide: (document, roll) => slides.addSlide(document, slideChoice(document, roll), roll(2) ? { layout: anyLayout(document, roll) } : {}),
  duplicateSlides: (document, roll) => (document.slides.length < 12 ? slides.duplicateSlides(document, slideChoice(document, roll)) : undefined),
  moveSlides: (document, roll) => slides.moveSlides(document, slideChoice(document, roll), roll(document.slides.length + 1)),
  deleteSlides: (document, roll) => (document.slides.length > 1 ? slides.deleteSlides(document, slides.selectSlides(roll(document.slides.length))) : undefined),
  renameSlide: (document, roll) => slides.renameSlide(document, slideChoice(document, roll), pick(roll, WORDS)),
  showMasterShapes: (document, roll) => slides.showMasterShapes(document, slideChoice(document, roll), roll(2) === 0),
  transitionForAll: (document, roll) => slides.transitionForAll(document, slideChoice(document, roll)),
  insertOutline: (document, roll) => (document.slides.length < 12 ? slides.insertOutline(document, roll(document.slides.length + 1), 'A\n\tb\n\t\tc\nB') : undefined),
  hideSlides: (document, roll) => slides.hideSlides(document, slideChoice(document, roll)),
  setSlideLayout: (document, roll) => slides.setSlideLayout(document, slideChoice(document, roll), anyLayout(document, roll)),
  resetSlides: (document, roll) => slides.resetSlides(document, slideChoice(document, roll)),
  addSection: (document, roll) => slides.addSection(document, slideChoice(document, roll), 'New'),
  renameSection: (document, roll) => document.sections && slides.renameSection(document, undefined, roll(document.sections.length), 'Other'),
  removeAllSections: (document) => slides.removeAllSections(document, undefined),
  removeSection: (document, roll) => document.sections && slides.removeSection(document, slideChoice(document, roll), roll(document.sections.length)),
  moveSection: (document, roll) => document.sections && slides.moveSection(document, slideChoice(document, roll), roll(document.sections.length), roll(4)),
  setFooters: (document, roll) => slides.setFooters(document, slideChoice(document, roll), { slideNumber: roll(2) === 0, footer: roll(2) ? 'Footer' : null }, { all: roll(2) === 0 }),
  setTransition: (document, roll) => slides.setTransition(document, slideChoice(document, roll), roll(8) ? pick(roll, TRANSITIONS) : null),
  setBackground: (document, roll) => slides.setBackground(document, slideChoice(document, roll), roll(3) ? { fill: pick(roll, PATTERNS) } : null, roll(4) === 0),
  setNotes: (document, roll) => slides.setNotes(document, undefined, roll(document.slides.length), pick(roll, WORDS)),
  openNotes: (document, roll) => slides.openNotes(document, roll(document.slides.length)),
  removeNotes: (document, roll) => slides.removeNotes(document, undefined, roll(document.slides.length)),
  setNotesFooters: (document, roll) => slides.setNotesFooters(document, undefined, { header: roll(2) ? 'H' : null, slideNumber: roll(2) === 0 }),
  outline: (document, roll) => slides.setOutline(document, undefined, slides.outlineText(document).split('\n').filter(() => roll(6)).map((line) => (roll(6) ? line : `${line}!`)).join('\n') || 'New'),
  setShow: (document, roll) => slides.setShow(document, undefined, { slides: some(roll, document.slides).map(({ id }) => id) }, roll(2) ? document.customShows?.[0]?.id : undefined),
  removeShow: (document) => (document.customShows?.length ? slides.removeShow(document, undefined, document.customShows[0]!.id) : undefined),
  splitSlide: onText((document, at) => slides.splitSlide(document, at.focus)),
  joinSlide: (document, roll) => slides.joinSlide(document, roll(document.slides.length)),
  setSlideSize: (document, roll) => slides.setSlideSize(document, undefined, pick(roll, [{ width: 720, height: 540 }, { width: 960, height: 540 }]), pick(roll, ['fit', 'fill', 'keep'])),

  // Design
  setTheme: (document, roll) => slides.setTheme(document, slideChoice(document, roll), { colors: { accent1: { rgb: `0000${10 + roll(89)}` } } }),
  duplicateMaster: (document, roll) => (document.masterOrder.length < 3 ? slides.duplicateMaster(document, undefined, anyMaster(document, roll)) : undefined),
  removeMaster: (document, roll) => slides.removeMaster(document, undefined, anyMaster(document, roll)),
  addLayout: (document, roll) => slides.addLayout(document, undefined, anyMaster(document, roll)),
  duplicateLayout: (document, roll) => slides.duplicateLayout(document, undefined, anyLayout(document, roll)),
  removeLayout: (document, roll) => slides.removeLayout(document, undefined, anyLayout(document, roll)),
  moveLayout: (document, roll) => slides.moveLayout(document, undefined, anyLayout(document, roll), roll(6)),
  insertPlaceholder: (document, roll) => slides.insertPlaceholder(document, anyLayout(document, roll), pick(roll, ['object', 'picture', 'body']), randomFrame(roll)),
  renameLayout: (document, roll) => slides.renameLayout(document, undefined, anyLayout(document, roll), 'Mine'),
  renameMaster: (document, roll) => slides.renameMaster(document, undefined, anyMaster(document, roll), 'Mine'),
  setPlaceholders: (document, roll) => slides.setPlaceholders(document, undefined, { layout: anyLayout(document, roll) }, pick(roll, ['title', 'footer']), roll(2) === 0),

  // Animations and comments
  addAnimation: onDrawings((document, selection, roll) => slides.addAnimation(document, selection, { effect: randomEffect(roll), trigger: pick(roll, ['click', 'with', 'after']), ...(roll(2) && { pieces: randomPieces(roll) }), ...(!roll(4) && { letters: { by: pick(roll, ['word', 'letter']), delay: { share: 0.1 } } }) })),
  clickedAnimation: onDrawings((document, { drawings: [clicked, ...drawings] }) => (drawings.length ? slides.addAnimation(document, { drawings }, { effect: EFFECTS.entrance.zoom, clicked: clicked! }) : undefined)),
  paintAnimations: onDrawings((document, { drawings: [from, ...drawings] }) => from && slides.paintAnimations(document, from, { drawings })),
  removeAnimations: onAnimations((document, at) => slides.removeAnimations(document, at)),
  moveAnimations: onAnimations((document, at, roll) => slides.moveAnimations(document, at, roll(5))),
  setAnimations: onAnimations((document, at, roll) => slides.setAnimations(document, at, pick(roll, [{ duration: 1 + roll(3) }, { smooth: { start: 0.2, bounce: 0.5 } }, { delay: roll(3) }, { trigger: 'after' }, { effect: randomEffect(roll) }, { afterwards: pick(roll, ['hide', 'hideAtClick', 'nothing', { color: { rgb: 'FF0000' } }]) }, { smooth: { start: 0.3 }, andBack: roll(2) === 0 }, { letters: roll(2) ? null : { by: 'word', delay: 0.1 } }]))),
  setPieces: onAnimations((document, at, roll) => slides.setPieces(document, at, roll(4) ? randomPieces(roll) : null)),
  addComment: (document, roll) => { const { drawings: [first] } = chosen(document, roll); return first?.path[0] === 'slides' ? slides.addComment(document, { drawings: [first] }, { author: pick(roll, ['Ann', 'Bob']), text: 'c', date: new Date(0) }) : undefined; },
  replyToComment: onComments((document, at, id) => slides.replyToComment(document, at, id, { author: { name: 'Bob' }, text: 'r', date: new Date(0) })),
  resolveComment: onComments((document, at, id) => slides.resolveComment(document, at, id)),
  removeComment: onComments((document, at, id) => slides.removeComment(document, at, id)),

  // The clipboard
  pasteSlides: (document, roll) => {
    const clip = document.slides.length < 12 ? slides.copySlides(roll(2) ? OTHER : document, slides.selectSlides(0), 'x') : undefined;
    return clip && slides.pasteSlides(document, slideChoice(document, roll), clip, { formatting: pick(roll, ['source', 'destination']), into: 'x' });
  },
  pasteDrawings: (document, roll) => {
    const clip = roll(2) ? slides.copyDrawings(OTHER, { drawings: [0, 1, 2, 3].map((i) => ({ path: ['slides', 0, 'shapes', i] })) }) : slides.copyDrawings(document, chosen(document, roll));
    return clip && slides.pasteDrawings(document, listFor(document, roll), clip, { formatting: pick(roll, ['source', 'destination']) });
  },
  applyDesign: (document, roll) => slides.applyDesign(document, slideChoice(document, roll), OTHER),
  pasteHtml: (document, roll) => pasteHtml(document, ['slides', roll(document.slides.length), 'shapes'], pick(roll, HTML), roll(2) ? { looks: true } : {}),
  pasteText: (document, roll) => slides.pasteText(document, listFor(document, roll), pick(roll, WORDS), { at: [roll(500), roll(500)] }),
  pastePicture: (document, roll) => slides.pastePicture(document, listFor(document, roll), { type: 'image/png', data: PNG(roll(3)) }),
  copyText: onText((document, at, roll) => slides.pasteIntoText(document, at, { fragment: slides.copyText(document, textAt(document, roll) ?? at, roll(2) === 0) })),
  pasteIntoText: onText((document, at, roll) => pasteHtmlIntoText(document, at, pick(roll, HTML))),
};

// One of all commands there are, or of those named.
export const COMMAND_NAMES: readonly string[] = Object.keys(COMMANDS);
export function randomEdit(document: Presentation, roll: Dice, environment?: SlideEnvironment, among = COMMAND_NAMES): { readonly name: string; readonly detail?: string; readonly edit: Edit<unknown> } | undefined {
  const name = pick(roll, among);
  if (!document.slides.length) return { name: 'addSlide', edit: slides.addSlide(document, slides.selectSlides()) };
  const edit = COMMANDS[name]!(document, roll, environment?.presets);
  return edit && { name, ...(edit.detail && { detail: edit.detail }), edit: slides.settled(document, edit, environment && fitting(environment)) };
}
