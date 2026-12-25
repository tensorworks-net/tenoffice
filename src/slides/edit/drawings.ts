// What is put on slides, copied there and taken away. Moving, resizing, coloring and the like are the commands of
// core/drawing/edit, with `onSlides(presentation)` for their options; only here do placeholders matter.
import {
  addMedia, copies, cropToFit, Draft, drawingAt, duplicate, insert, insertPicture, isConnector, newNumber, picture, remove, sizeOf, slotOf, type DrawingSelection, type NewDrawing,
} from '../../core/drawing/edit/index.ts';
import type { Drawing, Frame, ListStyle, Picture, Placeholder, Shape } from '../../core/drawing/model.ts';
import type { Media } from '../../core/document/document.ts';
import { mapPath, type Edit, type Path } from '../../core/document/op.ts';
import { fontOf } from '../../core/drawing/paint/look.ts';
import { entryOf } from '../../core/entries.ts';
import type { PictureOf } from '../content.ts';
import type { Presentation, Slide } from '../model.ts';
import { ancestorsOf, frameOf, isEmptyPlaceholder, resolveDrawing, stylesOf, type Sheet } from '../resolve/index.ts';
import { addPlayer, copyAnimations, playerFor } from './animations.ts';
import { sheetOfDrawing } from './timing-check.ts';
import { onSlides, sheetAt } from './context.ts';
import { fill, holderLike, isEdge, isHolder, isTitle, within, type Holder } from './placeholders.ts';
import { flat, type Styles } from './styles.ts';

// ---- out of their placeholders ----

// What text that is in no placeholder stands on.
export const underText = ({ master, presentation }: Sheet): Styles => [master?.otherStyle, presentation.defaultText];

// All that a shape's text takes from around it, as defaults of the shape's own, for a shape that is in no placeholder
// and may stand on something else.
export function ownStyles(shape: Shape, sheet: Sheet, below: Styles | undefined = underText(sheet)): ListStyle {
  const font = resolveDrawing(shape, sheet).style?.font;
  return flat(stylesOf(shape, sheet, font ? { ...fontOf(font.role), ...(font.color && { color: font.color }) } : {}), below);
}

// The drawing with all that it takes from its placeholder said by itself, and no placeholder any more.
export function released(drawing: Drawing, sheet: Sheet): Drawing {
  if (!drawing.placeholder) return drawing;
  const { placeholder: _, locks, ...rest } = resolveDrawing(drawing, sheet), left = locks?.filter((lock) => lock !== 'group');
  const free = { ...rest, ...(left?.length && { locks: left }) } as Drawing;
  return drawing.type === 'shape' && free.type === 'shape' ? { ...free, textBox: true, geometry: free.geometry ?? { preset: 'rect' }, listStyle: ownStyles(drawing, sheet) } : free;
}

// What a drawing from one sheet is on another, or on the same once more. On a slide it is no placeholder any more, for its
// layout has each place only once. A layout may have more places, but one title, date, footer and number; a master has one
// of each kind. `taken` are the places there are, as `placeOf` names them.
export function landed(drawing: Drawing, from: Sheet, to: 'slide' | 'layout' | 'master', taken: ReadonlySet<string>): Drawing {
  const { placeholder } = drawing;
  if (!placeholder || (to !== 'slide' && !taken.has(placeOf(placeholder)))) return drawing;
  if (to !== 'layout' || isTitle(placeholder) || isEdge(placeholder.type)) return released(drawing, from);
  return { ...resolveDrawing(drawing, from), placeholder: { ...placeholder, index: Number(newNumber(100, 2 ** 31)) } };
}
export const placeOf = ({ type, index = 0 }: Placeholder): string => (isTitle({ type }) ? 'title' : isEdge(type) ? type : String(index));
export const kindOf = ({ slide, layout, notesMaster }: Sheet): 'slide' | 'layout' | 'master' => (slide ? 'slide' : layout && !notesMaster ? 'layout' : 'master');

// Copies beside their originals.
export function duplicateDrawings(document: Presentation, selection: DrawingSelection, by?: readonly [x: number, y: number]): Edit<DrawingSelection> {
  const { ops, selection: made, ids } = duplicate(document, selection, { ...onSlides(document), ...(by && { by }) }), at = sheetOfDrawing(selection.drawings[0]?.path ?? []);
  const draft = new Draft(document);
  draft.add(...ops);
  const all = new Set((at ? draft.get<readonly Drawing[]>([...at, 'shapes']) ?? [] : []).flatMap(({ placeholder }) => (placeholder ? placeOf(placeholder) : [])));
  for (const { path } of made.drawings) {
    const drawing = drawingAt(draft.document, path), sheet = sheetAt(draft.document, path);
    if (drawing?.placeholder && sheet) draft.set(path, landed(drawing, sheet, kindOf(sheet), all));
  }
  // Put in as they are in the end, and then what they do in the show.
  const last = new Draft(document);
  last.add(...ops.map((op) => ('insert' in op ? { ...op, insert: op.insert.map((_, i) => draft.get([...op.path, op.at + i])) } : op)));
  if (at) copyAnimations(last, at, draft.get<Slide>(at)?.timing, ids);
  return { selection: made, ops: last.ops };
}

// ---- taking away ----

// A placeholder that is full is only emptied, and goes if it is taken away once more.
export function removeDrawings(document: Presentation, selection: DrawingSelection): Edit<DrawingSelection> {
  const draft = new Draft(document), emptied: Path[] = [], gone: { readonly path: Path }[] = [];
  for (const { path } of selection.drawings) {
    const drawing = drawingAt(document, path), sheet = sheetAt(document, path), slot = slotOf(path);
    const pattern = drawing && sheet?.slide && isHolder(drawing) && !isEmptyPlaceholder(drawing) ? ancestorsOf(drawing, sheet)[0] : undefined;
    if (!pattern || !isHolder(pattern) || !slot) gone.push({ path });
    else {
      draft.add({ path: slot.list, at: slot.index, remove: 1, insert: [{ ...holderLike(pattern, newNumber(), slot.index + 1), placeholder: drawing!.placeholder }] });
      emptied.push(path);
    }
  }
  const { ops } = remove(draft.document, { drawings: gone }, onSlides(draft.document));
  draft.add(...ops);
  const left = emptied.flatMap((path) => { const now = ops.reduce<Path | undefined>((at, op) => at && mapPath(at, op), path); return now ? { path: now } : []; });
  return { ops: draft.ops, selection: { drawings: left } };
}

// ---- putting in ----

const FILLS: Readonly<Partial<Record<Drawing['type'], readonly Placeholder['type'][]>>> = {
  picture: ['picture', 'clipArt', 'object'], chart: ['chart', 'object'], table: ['table', 'object'], diagram: ['diagram', 'object'],
};

// The empty placeholder that something new would go into: the selected one, or the first that is for it.
function vacancy(document: Presentation, list: Path, type: Drawing['type'], selection: DrawingSelection | undefined): { readonly path: Path; readonly holder: Holder } | undefined {
  const kinds = FILLS[type] ?? [], fits = (drawing: Drawing | undefined): drawing is Holder => drawing !== undefined && isHolder(drawing) && isEmptyPlaceholder(drawing) && kinds.includes(drawing.placeholder.type);
  for (const { path } of selection?.drawings ?? []) { const drawing = drawingAt(document, path); if (fits(drawing)) return { path, holder: drawing }; }
  const shapes = new Draft(document).get<readonly Drawing[]>(list) ?? [];
  for (const kind of kinds) for (const [i, drawing] of shapes.entries()) if (fits(drawing) && drawing.placeholder.type === kind) return { path: [...list, i], holder: drawing };
  return undefined;
}

// Puts a table, a chart, a shape on a slide, into an empty placeholder for such things if there is one. What has no frame
// goes where the text of the slide would be.
export function insertDrawing(document: Presentation, list: Path, given: NewDrawing | PictureOf, selection?: DrawingSelection): Edit<DrawingSelection> {
  const draft = new Draft(document), place = vacancy(document, list, given.type, selection), drawing = isPictureOf(given) ? pictureOf(draft, given) : given;
  if (place) {
    const made = settleIn(draft, place, drawing);
    addPlayerOf(draft, place.path);
    return made;
  }
  const { ops, selection: made } = insert(draft.document, list, [drawing]);
  draft.add(...ops);
  for (const { path } of made.drawings) addPlayerOf(draft, path);
  if (!drawing.frame) for (const { path } of made.drawings) fill(draft, path, draft.get<Drawing>(path)!, usualRoom(document), 'object');
  return { ops: draft.ops, selection: made };
}
const usualRoom = ({ width, height }: Presentation): Frame => ({ x: width * 0.06875, y: height * 0.2662, width: width * 0.8625, height: height * 0.6345 });

// A picture as content.ts has it, its file being put in.
export const isPictureOf = (drawing: NewDrawing | PictureOf): drawing is PictureOf => drawing.type === 'picture' && 'file' in drawing;
export function pictureOf(draft: Draft<Presentation>, { file, crop = false, frame: place, image, plays, ...more }: PictureOf): Omit<Picture, 'id'> {
  const media = typeof file === 'string' ? file : addMedia(draft, file), size = sizeOf(entryOf(draft.document.media, media)) ?? { width: 72, height: 72 };
  const drawing: Omit<Picture, 'id'> = { name: 'Picture', locks: ['aspect'], ...(plays && playing(draft, plays)), ...more, type: 'picture', image: { ...image, type: 'image', media } };
  if (!place) return drawing;
  const { width = place.height === undefined ? size.width : (place.height * size.width) / size.height, height = (width * size.height) / size.width } = place, room = { ...place, width, height };
  const cut = crop ? cropToFit(size, room, 'fill') : undefined;
  return { ...drawing, frame: crop ? room : within(size, room), image: { ...drawing.image, ...(cut && { crop: cut }) } };
}

export function insertPictureOn(document: Presentation, list: Path, media: Media, options: { readonly selection?: DrawingSelection; readonly at?: readonly [x: number, y: number]; readonly description?: string } = {}): Edit<DrawingSelection> {
  const place = options.at ? undefined : vacancy(document, list, 'picture', options.selection), { description, at } = options;
  if (!place) return insertPicture(document, list, media, { x: 0, y: 0, width: document.width, height: document.height }, { ...(at && { at }), ...(description && { description }) });
  const draft = new Draft(document), id = addMedia(draft, media);
  return settleIn(draft, place, picture(id, { x: 0, y: 0, width: 1, height: 1 }, description ? { description } : {}));
}

// A video or a sound, shown by a picture of it: its first image, say, or a speaker. It plays when it is clicked; for it to
// play in turn with the animations there is `addAnimation` with `EFFECTS.media.play`.
export function insertMedia(document: Presentation, list: Path, file: Media, poster: Media, options: { readonly at?: readonly [x: number, y: number]; readonly description?: string } = {}): Edit<DrawingSelection> {
  const { ops, selection } = insertPicture(document, list, poster, { x: 0, y: 0, width: document.width, height: document.height }, options), draft = new Draft(document);
  draft.add(...ops);
  const [place] = selection.drawings, sheet = place && sheetOfDrawing(place.path);
  if (!place || !sheet) return { ops: [], selection };
  const made = draft.get<Drawing>(place.path)!, whole = new Draft(document), plays = playing(whole, file);
  whole.add(...ops.map((op) => ('insert' in op ? { ...op, insert: [{ ...made, ...plays }] } : op)));
  addPlayerOf(whole, place.path);
  return { ops: whole.ops, selection };
}

const playing = (draft: Draft<Presentation>, file: Media): Pick<Picture, 'media' | 'link'> =>
  ({ media: { kind: file.type.startsWith('audio/') ? 'audio' : 'video', media: addMedia(draft, file) }, link: { action: 'ppaction://media' } });

// What a film or a sound that has been put on a sheet needs in the timing there.
export function addPlayerOf(draft: Draft<Presentation>, path: Path): void {
  const drawing = draft.get<Drawing>(path), sheet = sheetOfDrawing(path);
  if (sheet && drawing?.type === 'picture' && drawing.media) addPlayer(draft, sheet, playerFor(drawing.id, drawing.media.kind));
}

export function settleIn(draft: Draft<Presentation>, { path, holder }: { readonly path: Path; readonly holder: Holder }, drawing: NewDrawing): Edit<DrawingSelection> {
  occupy(draft, path, holder, { ...copies([{ ...drawing, id: newNumber() } as Drawing]).drawings[0]!, name: `${drawing.name ?? 'Object'} ${slotOf(path)!.index + 1}` });
  return { ops: draft.ops, selection: { drawings: [{ path }] } };
}

// Puts a drawing where an empty placeholder is, as what fills it.
export function occupy(draft: Draft<Presentation>, path: Path, holder: Holder, drawing: Drawing): void {
  const { document } = draft, { list, index } = slotOf(path)!, sheet = sheetAt(document, path), made = { ...drawing, placeholder: holder.placeholder };
  const inner = new Draft(document);
  inner.add({ path: list, at: index, remove: 1, insert: [made] });
  fill(inner, path, made, sheet && frameOf(holder, sheet), holder.placeholder.type);
  draft.add({ path: list, at: index, remove: 1, insert: [inner.get(path)] });
  for (const { path: other, drawing: { connector } } of connectorsIn(draft.get<readonly Drawing[]>(list)!, list)) {
    for (const end of ['start', 'end'] as const) if (connector[end]?.shape === holder.id) draft.set([...other, 'connector', end, 'shape'], made.id);
  }
}

function* connectorsIn(drawings: readonly Drawing[], list: Path): Generator<{ readonly path: Path; readonly drawing: Shape & Required<Pick<Shape, 'connector'>> }> {
  for (const [i, drawing] of drawings.entries()) {
    if (isConnector(drawing)) yield { path: [...list, i], drawing };
    if (drawing.type === 'group') yield* connectorsIn(drawing.children, [...list, i, 'children']);
  }
}
