// Slides, layouts, masters and notes pages as scenes. Each drawing is painted once, and again only when it or what it
// takes its looks from has changed: while one shape is dragged, only that is painted.
import type { Drawing, Placeholder, Shape } from '../../core/drawing/model.ts';
import { paintDrawing } from '../../core/drawing/paint/drawing.ts';
import { fillItem } from '../../core/drawing/paint/fill.ts';
import type { DrawingEnvironment } from '../../core/drawing/paint/environment.ts';
import { coreOf, shiftOf, showsBackground } from '../../core/drawing/paint/moved.ts';
import { rectPath, translation, type GroupItem, type Item, type Rect, type Scene } from '../../core/paint/scene.ts';
import { richText, textLength, type RichText } from '../../core/text/text.ts';
import type { Presentation, Slide } from '../model.ts';
import { ancestorsOf, behind, isEmptyPlaceholder, resolveDrawing, sheetOf, sheetOfLayout, sheetOfMaster, sheetOfNotes, type Sheet } from '../resolve/index.ts';
import { slidePosition } from '../resolve/positions.ts';
import { Memory, remember } from '../resolve/remember.ts';
import { environmentFor, isNumbered, sizeOfSheet, type SlideEnvironment } from './environment.ts';

export { isEmptyPlaceholder };

// What a painted drawing is, as the `source` of its item in the scene.
export interface DrawingSource {
  readonly of: 'master' | 'layout' | 'slide'; // 'slide': the sheet itself that is shown, whatever it is
  readonly shape: string;                  // its id there
}

export const numberOf = ({ slides, firstSlideNumber = 1 }: Presentation, slide: Slide): number =>
  firstSlideNumber + Math.max(0, slidePosition(slides, slide.id));

export const paintSlide = (presentation: Presentation, slide: Slide, environment: SlideEnvironment): Scene => paintSheet(sheetOf(presentation, slide), environment);
export const paintLayout = (presentation: Presentation, id: string, environment: SlideEnvironment): Scene => paintSheet(sheetOfLayout(presentation, id), environment);
export const paintMaster = (presentation: Presentation, id: string, environment: SlideEnvironment): Scene => paintSheet(sheetOfMaster(presentation, id), environment);
export const paintNotes = (presentation: Presentation, slide: Slide, environment: SlideEnvironment): Scene => paintSheet(sheetOfNotes(presentation, slide), environment);

// Some of a slide's shapes alone, in the slide's order: what is moved over a picture of the rest.
export function paintShapes(presentation: Presentation, slide: Slide, ids: readonly string[], environment: SlideEnvironment): Scene {
  if (!ids.length) return [];
  const sheet = sheetOf(presentation, slide), own = environmentFor(sheet, environment);
  const selected = ids.length > 1 ? new Set(ids) : undefined, scene: Item[] = [];
  for (const shape of slide.shapes) {
    if (selected ? selected.has(shape.id) : shape.id === ids[0]) scene.push(...paintOn(sheet, 'slide', shape, environment, own));
  }
  return scene;
}

export function paintSheet(sheet: Sheet, environment: SlideEnvironment): Scene {
  const own = environmentFor(sheet, environment), hasNoNotes = sheet.notesMaster && sheet.slide && !sheet.notes;
  return [
    ...paintBackground(sheet, environment),
    ...behind(sheet).flatMap(({ of, shapes }) => shapes.flatMap((shape) => paintOn(sheet, of, shape, environment, own))),
    ...ownShapes(sheet).flatMap((shape) => (hasNoNotes && shape.placeholder?.type === 'body' ? [] : paintOn(sheet, 'slide', shape, environment, own))), // the master's text only says what to do
  ];
}

export const ownShapes = ({ slide, layout, master, notes, notesMaster }: Sheet): readonly Drawing[] =>
  (notesMaster ? notes?.shapes ?? notesMaster.shapes : (slide ?? layout ?? master)?.shapes) ?? [];

export const paintBackground = (sheet: Sheet, environment: SlideEnvironment): Scene => backgroundIn(environmentFor(sheet, environment));

// The same item each time, so that a canvas keeps what is costly to draw of it while a slide is edited.
const backgroundIn = remember((own: DrawingEnvironment): Scene => {
  const { background } = own, item = background && fillItem(rectPath(background.box), background.fill, background.box, own);
  return item ? [{ ...item, source: 'background' }] : [];
});

// ---- drawings ----

// A drawing of the sheet, or of what it stands on, as one item that says which it is.
export function paintOn(sheet: Sheet, of: DrawingSource['of'], drawing: Drawing, environment: SlideEnvironment, own = environmentFor(sheet, environment)): Item[] {
  if (drawing.hidden) return [];
  if (sheet.notesMaster && drawing.placeholder?.type === 'slideImage') return slideImage(sheet, drawing, environment);
  const known = of === 'slide' ? asBefore(drawing, own) : undefined;
  if (known) return known.items.length ? [known] : [];
  const seen = of === 'slide' ? visible(drawing, sheet, environment) : drawing;
  if (!seen) return [];
  const number = isNumbered(seen) ? sheet.page ?? (sheet.slide && numberOf(sheet.presentation, sheet.slide)) : undefined;
  const item = painted(seen, number === undefined ? own : environmentFor(sheet, environment, number), of, sheet);
  return item.items.length ? [item] : [];
}

const paintings = new Memory<GroupItem>(); // one for the slide itself, its thumbnail, a show
const painted = (drawing: Drawing, environment: DrawingEnvironment, of: DrawingSource['of'], sheet: Sheet): GroupItem => paintings.get([drawing, environment, of], () => {
  const source: DrawingSource = { of, shape: drawing.id };
  const item: GroupItem = { type: 'group', items: paintDrawing(resolveDrawing(drawing, sheet), environment), source, ...(of !== 'slide' && { tag: { role: 'Artifact' } }) }; // on every slide, and so of none
  const core = of === 'slide' && !showsBackground(drawing) ? coreOf(drawing) : undefined;
  if (core) {
    if (!standing.has(core)) standing.set(core, new Map());
    standing.get(core)!.set(drawing.id, { drawing, environment, item });
  }
  return item;
});

// Where each was painted last. One that has only been moved since is that, moved, and the same object as long as it stays there: what is
// drawn is told from what was by that, and to compare a thousand shapes takes longer than a letter may.
interface Standing { readonly drawing: Drawing; readonly environment: DrawingEnvironment; readonly item: GroupItem; moved?: { readonly drawing: Drawing; readonly item: GroupItem } }
const standing = new WeakMap<object, Map<string, Standing>>();
function asBefore(drawing: Drawing, environment: DrawingEnvironment): GroupItem | undefined {
  const core = coreOf(drawing), known = core && standing.get(core)?.get(drawing.id);
  if (known?.environment !== environment) return undefined;
  if (known.drawing === drawing) return known.item;
  if (known.moved?.drawing !== drawing) {
    const shift = shiftOf(known.drawing, drawing);
    if (!shift) return undefined;
    known.moved = { drawing, item: { ...known.item, transform: translation(...shift) } };
  }
  return known.moved.item;
}

// An empty placeholder is a place to put something, which nobody but its author sees; a fill or line it has all see.
function visible(drawing: Drawing, sheet: Sheet, { prompts }: SlideEnvironment): Drawing | undefined {
  if (!isEmptyPlaceholder(drawing) || (!sheet.slide && !sheet.notesMaster)) return drawing;
  return prompts ? prompted(drawing, ancestorsOf(drawing, sheet)[0]) : drawing;
}

const PROMPTS: Readonly<Record<Placeholder['type'], string>> = {
  title: 'Click to add title', centeredTitle: 'Click to add title', subtitle: 'Click to add subtitle', body: 'Click to add text', object: 'Click to add text',
  picture: 'Click icon to add picture', chart: 'Click icon to add chart', table: 'Click icon to add table', clipArt: 'Click icon to add picture',
  diagram: 'Click icon to add SmartArt graphic', media: 'Click icon to add media', slideImage: '', date: '', footer: '', header: '', slideNumber: '',
};
const prompted = remember((drawing: Shape, pattern: Drawing | undefined): Shape => {
  const own = pattern?.type === 'shape' && pattern.placeholder?.customPrompt ? pattern.text : undefined;
  const text: RichText = own ?? richText(PROMPTS[drawing.placeholder?.type ?? 'body']);
  return { ...drawing, text };
});

// On a notes page the slide itself stands in the frame for its picture.
function slideImage(sheet: Sheet, holder: Drawing, environment: SlideEnvironment): Item[] {
  const { presentation, slide } = sheet, resolved = resolveDrawing(holder, sheet), { frame } = resolved;
  if (!slide || !frame) return [];
  const { item, rect } = slideIn(presentation, slide, frame, environment), source: DrawingSource = { of: 'slide', shape: holder.id };
  return [{ ...item, source }, { type: 'group', items: paintDrawing({ ...resolved, frame: { ...frame, ...rect } }, environmentFor(sheet, environment)), source }];
}

// A slide as large as there is room for it, in the middle.
export function slideIn(presentation: Presentation, slide: Slide, room: Rect, environment: SlideEnvironment): { readonly item: GroupItem; readonly rect: Rect } {
  const { width, height } = presentation, scale = Math.min(room.width / width, room.height / height);
  const rect = { x: room.x + (room.width - width * scale) / 2, y: room.y + (room.height - height * scale) / 2, width: width * scale, height: height * scale };
  return { rect, item: { type: 'group', items: paintSlide(presentation, slide, environment), transform: [scale, 0, 0, scale, rect.x, rect.y], clip: rectPath({ x: 0, y: 0, width, height }) } };
}
