// Pictures, shapes and all else that is drawn, in the text of a Word document. How a drawing itself is changed is in
// core/drawing/edit, whose selections name it by the path of the object in the text and 'drawing'; `inText` puts what those
// commands do into the terms of text, where a drawing has no place of its own but an anchor.
import { applyAll, chain, get, mapPath, samePath, type Edit, type Op, type Path, type TextPosition } from '../../core/document/op.ts';
import { setProps } from '../../core/document/patch.ts';
import type { Media } from '../../core/document/document.ts';
// Not from its index.ts, which brings along what a page that only edits text has no use for.
import { Draft } from '../../core/drawing/edit/draft.ts';
import { insert as insertInto, picture, shape, textBox, type NewDrawing } from '../../core/drawing/edit/insert.ts';
import { addMedia, sizeOf } from '../../core/drawing/edit/media.ts';
import type { DrawingSelection } from '../../core/drawing/edit/places.ts';
import { canGroup, editList, type ListAction } from '../../core/drawing/edit/lists.ts';
import type { Drawing, Geometry } from '../../core/drawing/model.ts';
import { reachOf } from '../../core/drawing/paint/reach.ts';
import { equal } from '../../core/equal.ts';
import type { Patch } from '../../core/text/delta.ts';
import { blockAt, caret, deletion, edited, insertion, piecesIn, rangeOf, textOf, textsIn, type Splice, type TextEdit, type TextSelection } from '../../core/text/edit/index.ts';
import { embedAt, embeds, type RichText } from '../../core/text/text.ts';
import type { Anchor, AnchorPosition, InlineDrawing, WordDocument } from '../model.ts';
import { roomAt, sectionAt } from './tables/insert.ts';
import { insertEmbed, whole } from './whole.ts';

// ---- putting them in ----

// In front of the text, or with the text around it, where it is put.
const FLOATING: Anchor = { x: { relativeTo: 'column', offset: 0 }, y: { relativeTo: 'paragraph', offset: 0 }, wrap: 'none', overlap: true, inCell: true };
const GAP = { top: 0, right: 9, bottom: 0, left: 9 };

// Without an anchor it stands in the line.
export function insertDrawing(document: WordDocument, selection: TextSelection, drawing: NewDrawing, anchor?: Partial<Anchor>): TextEdit {
  // Its name and ids are given to it as in a list of all that there are.
  const drawings = drawingPaths(document).map((path) => get(document, path) as InlineDrawing['drawing']), all = { drawings };
  const made = applyAll(all, insertInto(all, ['drawings'], [drawing]).ops).drawings.at(-1);
  const overhang = reachOf(made!, document.theme);
  const embed: InlineDrawing = { type: 'drawing', drawing: made!, ...(overhang && { overhang }), ...(anchor && { anchor: { ...FLOATING, z: topmost(document) + 1, ...anchor }, ...(isWrapped(anchor.wrap) && { margin: GAP }) }) };
  return insertEmbed(document, selection, embed);
}

const isWrapped = (wrap: Anchor['wrap'] | undefined): boolean => wrap !== undefined && wrap !== 'none' && wrap !== 'topAndBottom';

// A picture from a file, in its own size, or as large as there is room for.
export function insertPicture(document: WordDocument, selection: TextSelection, media: Media, { description, anchor }: { readonly description?: string; readonly anchor?: Partial<Anchor> } = {}): TextEdit {
  const draft = new Draft<WordDocument>(document), id = addMedia(draft, media), { path, from } = rangeOf(document, selection);
  const size = sizeOf(media) ?? { width: 72, height: 72 }, { height, marginTop, marginBottom } = sectionAt(document, path, from);
  const scale = Math.min(1, roomAt(document, path, from) / size.width, Math.max(36, height - Math.abs(marginTop) - Math.abs(marginBottom)) / size.height);
  const frame = { x: 0, y: 0, width: size.width * scale, height: size.height * scale };
  const { ops, selection: after } = insertDrawing(draft.document, selection, picture(id, frame, description ? { description } : {}), anchor);
  return { ops: [...draft.ops, ...ops], selection: after };
}

export const insertShape = (document: WordDocument, selection: TextSelection, geometry: string | Geometry, size: { readonly width: number; readonly height: number }, anchor: Partial<Anchor> = {}): TextEdit =>
  insertDrawing(document, selection, shape(geometry, { x: 0, y: 0, ...size }), anchor);

// In a text box or a note Word can have none: there it goes beside that. Nothing happens in a comment.
export function insertTextBox(document: WordDocument, selection: TextSelection, size: { readonly width: number; readonly height: number }, text: string | RichText = '', anchor: Partial<Anchor> = {}): TextEdit {
  const box = textBox({ x: 0, y: 0, ...size }, text, { fill: { type: 'solid', color: { theme: 'lt1' } }, line: { width: 0.5, fill: { type: 'solid', color: { rgb: '000000' } } } });
  const at = outsideBoxes(document, selection);
  return at ? insertDrawing(document, at, box, { wrap: 'square', ...anchor }) : { ops: [], selection };
}

function outsideBoxes(document: WordDocument, selection: TextSelection): TextSelection | undefined {
  const { path } = rangeOf(document, selection);
  if (path[0] === 'comments') return undefined;
  for (let depth = 2; depth <= path.length; depth++) {
    const offset = path[depth - 1], above = path.slice(0, depth - 1);
    if (typeof offset === 'number' && BOXES.has((get(document, [...above, offset]) as InlineDrawing | undefined)?.type ?? '')) return caret(above, offset + 1);
  }
  return selection;
}
const BOXES: ReadonlySet<string> = new Set(['drawing', 'footnote', 'endnote']);

// ---- which one ----

// The path of the object that a drawing is in, whether it is itself or something in a group there.
export function objectOf(document: WordDocument, path: Path): Path | undefined {
  for (let depth = path.length; depth > 1; depth--) {
    const above = path.slice(0, depth);
    if (typeof above.at(-1) === 'number' && (get(document, above) as InlineDrawing | undefined)?.type === 'drawing') return above;
  }
  return undefined;
}

// The drawing that is all of the selection.
export function selectedDrawing(document: WordDocument, selection: TextSelection): DrawingSelection | undefined {
  const { path, from, to } = rangeOf(document, selection);
  return to === from + 1 && embedAt(textOf(document, path), from)?.type === 'drawing' ? { drawings: [{ path: [...path, from, 'drawing'] }] } : undefined;
}

// Those of the whole document, in the order of the text, for `nextDrawing` of core/drawing/edit to go through.
export const drawingPaths = (document: WordDocument): Path[] => [...textsIn({ body: document.body, headers: document.headers })].flatMap(({ path, text }) =>
  [...embeds(text)].flatMap(({ offset, embed }) => (embed.type === 'drawing' && !(embed as InlineDrawing).drawing.hidden ? [[...path, offset, 'drawing']] : [])));

// The objects in the text that are meant, each once.
function objects(document: WordDocument, { drawings }: DrawingSelection): { readonly path: Path; readonly embed: InlineDrawing }[] {
  const found = new Map<string, Path>();
  for (const { path } of drawings) {
    const object = objectOf(document, path);
    if (object) found.set(object.join('/'), object);
  }
  return [...found.values()].map((path) => ({ path, embed: get(document, path) as InlineDrawing }));
}

// Children are already in a list. Whole drawings, though, are single characters
// of the story they stand in. Work out the affected shapes on a temporary list
// and splice only their anchors. The text between them keeps its identity.
export function editDrawingList(document: WordDocument, selection: DrawingSelection, action: ListAction): Edit<DrawingSelection> {
  const roots = selection.drawings.filter(({ path }) => path.at(-1) === 'drawing');
  if (!roots.length) return inText(document, selection, (doc, at) => editList(doc, at, action));
  if (action !== 'duplicate' && action !== 'group' && action !== 'ungroup') return reorder(document, selection, action);
  const offset = ({ path }: { path: Path }): number => path.at(-1) as number;
  const parts = objects(document, { drawings: roots }).sort((a, b) => offset(a) - offset(b));
  const holder = parts[0]?.path.slice(0, -1);
  if (!holder || parts.length !== selection.drawings.length || !parts.every(({ path }) => samePath(holder, path.slice(0, -1))))
    throw new Error('Choose drawings in the same text or group.');
  const text = textOf(document, holder), splices: Splice[] = [], selected: { path: Path }[] = [];
  let shift = 0;
  function put(i: number, made: readonly Drawing[], keep = false): void {
    const part = parts[i]!, start = offset(part), at = start + Number(keep);
    const [piece] = piecesIn(text, start, start + 1);
    if (!keep) splices.push({ at, delete: 1 });
    const insert = made.map((drawing, j) => {
      const { anchor, margin } = part.embed;
      const embed: InlineDrawing = { type: 'drawing', drawing, ...(anchor && { anchor }), ...(margin && { margin }) };
      selected.push({ path: [...holder!, at + shift + j, 'drawing'] });
      return insertion(embed, piece?.props ?? {});
    });
    if (insert.length) splices.push({ at, insert });
    shift += insert.length - Number(!keep);
  }
  function onList(drawings: Drawing[]): Drawing[] {
    const page = { drawings }, places = drawings.map((_, i) => ({ path: ['drawings', i] }));
    return applyAll(page, editList(page, { drawings: places }, action).ops).drawings;
  }
  const drawings = parts.map(({ embed }) => embed.drawing);
  if (action === 'duplicate') {
    const copies = onList(drawings).slice(drawings.length);
    copies.forEach((copy, i) => put(i, [copy], true));
  } else if (action === 'ungroup') {
    drawings.forEach((drawing, i) => {
      if (drawing.type !== 'group' && drawing.type !== 'diagram') return;
      const freed = onList([drawing]);
      if (freed[0] !== drawing) put(i, freed);
    });
  } else if (drawings.length > 1 && drawings.every(canGroup)) {
    let edge = 0;
    const placed = drawings.map((drawing, i) => {
      const { anchor } = parts[i]!.embed, { frame } = drawing;
      if (!frame) return drawing;
      const x = anchor?.x.offset ?? edge, y = anchor?.y.offset ?? 0;
      edge = x + frame.width;
      return { ...drawing, frame: { ...frame, x, y } };
    });
    const grouped = onList(placed), group = grouped[0];
    if (grouped.length === 1 && group?.type === 'group' && group.frame) {
      const first = placed[0]!.frame!;
      put(0, [{ ...group, frame: { ...group.frame, x: group.frame.x - first.x, y: group.frame.y - first.y } }]);
      for (let i = 1; i < parts.length; i++) put(i, []);
    }
  }
  if (!splices.length) return { ops: [], selection };
  return inText(document, selection, () => ({ ops: edited(holder, splices), selection: { drawings: selected } }));
}

// ---- where they are ----

export type Wrapping = 'inline' | Anchor['wrap'] | 'behind' | 'inFront';

// How the text goes around drawings. One that has stood in the line stays at that place of the text; `at` is where it was on the
// page, counted from its column and the paragraph.
export function setWrapping(document: WordDocument, selection: DrawingSelection, wrapping: Wrapping, at: { readonly x: number; readonly y: number } = { x: 0, y: 0 }): Edit<DrawingSelection> {
  const ops = objects(document, selection).flatMap(({ path, embed }): Op[] => {
    if (wrapping === 'inline') return embed.anchor ? [{ path: [...path, 'anchor'], set: undefined }] : [];
    const wrap = wrapping === 'behind' || wrapping === 'inFront' ? 'none' : wrapping, behind = wrapping === 'behind';
    if (!embed.anchor) {
      const set: Anchor = { ...FLOATING, x: { relativeTo: 'column', offset: at.x }, y: { relativeTo: 'paragraph', offset: at.y }, z: topmost(document) + 1, wrap, ...(behind && { behind }) };
      return [{ path: [...path, 'anchor'], set }, ...(embed.margin || !isWrapped(wrap) ? [] : [{ path: [...path, 'margin'], set: GAP }])];
    }
    return setProps<Anchor>(document, [...path, 'anchor'], { wrap, behind: behind || null });
  });
  return { ops, selection };
}

export const setAnchor = (document: WordDocument, selection: DrawingSelection, change: Patch<Anchor>): Edit<DrawingSelection> =>
  ({ ops: objects(document, selection).flatMap(({ path, embed }) => (embed.anchor ? setProps<Anchor>(document, [...path, 'anchor'], change) : [])), selection });

// Does something of core/drawing/edit to drawings in the text. Where that gives them another place, it is the anchor that changes; and
// if they reach beyond their box in another way than before, the text goes by that.
export function inText(document: WordDocument, selection: DrawingSelection, command: (document: WordDocument, selection: DrawingSelection) => Edit<DrawingSelection>): Edit<DrawingSelection> {
  return chain(document, selection, command, (after, selection) => {
    const ops = objects(after, selection).flatMap(({ path, embed: { drawing, anchor } }): Op[] => {
      const { x = 0, y = 0 } = drawing.frame ?? {}, before = (get(document, path) as InlineDrawing | undefined)?.drawing, reach = reachOf(drawing, after.theme);
      const overhang: Op[] = before === drawing || equal(before && reachOf(before, document.theme), reach) ? [] : [{ path: [...path, 'overhang'], set: reach }];
      if (!x && !y) return overhang; // in the text, that is where all are
      return [
        ...overhang,
        ...setProps(after, [...path, 'drawing', 'frame'], { x: 0, y: 0 }),
        ...(anchor ? setProps<Anchor>(after, [...path, 'anchor'], { x: shifted(anchor.x, x), y: shifted(anchor.y, y) }) : []),
      ];
    });
    return { ops, selection };
  });
}

// One that was placed by alignment has no distance to change; whoever drags it says where it was with `moveDrawing`.
const shifted = (position: AnchorPosition, by: number): AnchorPosition => (position.offset === undefined && (position.align || position.percent !== undefined) ? position : { ...position, offset: (position.offset ?? 0) + by });

// Puts a floating drawing somewhere else: at another place in the text, the paragraph it is over now, and at a distance from that.
export function moveDrawing(document: WordDocument, selection: DrawingSelection, to: TextPosition, at: { readonly x: AnchorPosition; readonly y: AnchorPosition }): Edit<DrawingSelection> {
  const [object] = objects(document, selection);
  if (!object?.embed.anchor) return { ops: [], selection };
  const { path, embed } = object, from = path.at(-1) as number, target = textOf(document, to.path);
  const stays = samePath(to.path, path.slice(0, -1)) && blockAt(target, from).index === blockAt(target, to.offset).index;
  if (stays || path.every((key, i) => key === to.path[i])) return { ops: setProps<Anchor>(document, [...path, 'anchor'], at), selection }; // it cannot go into itself
  return moveObject(document, path, to, { ...embed, anchor: { ...embed.anchor, ...at } as Anchor });
}

// Takes an object out of the text and puts it in elsewhere, as dragging one that stands in the line does.
export function moveObject(document: WordDocument, path: Path, to: TextPosition, embed = get(document, path) as InlineDrawing): Edit<DrawingSelection> {
  const holder = path.slice(0, -1), from = path.at(-1) as number, [piece] = piecesIn(textOf(document, holder), from, from + 1);
  const insert = [insertion(embed, piece?.props ?? {})], put = { at: to.offset, insert }, take = { at: from, delete: 1 };
  if (samePath(holder, to.path)) {
    const now = to.offset > from ? to.offset - 1 : to.offset;
    return { ops: now === from ? [] : edited(holder, [take, put]), selection: { drawings: [{ path: [...holder, now, 'drawing'] }] } };
  }
  // First out, then in, for either may be in what comes after the other.
  const ops = edited(holder, [take]), there = mapPath(to.path, ops[0]!);
  if (!there) return { ops: [], selection: { drawings: [{ path: [...path, 'drawing'] }] } };
  return { ops: [...ops, ...edited(there, [put])], selection: { drawings: [{ path: [...there, to.offset, 'drawing'] }] } };
}

export function deleteDrawings(document: WordDocument, selection: DrawingSelection): TextEdit | undefined {
  const found = objects(document, selection);
  if (!found.length) return undefined;
  const [first] = found, holder = first!.path.slice(0, -1);
  const here = found.filter(({ path }) => samePath(path.slice(0, -1), holder)).map(({ path }) => path.at(-1) as number).sort((a, b) => a - b), text = textOf(document, holder);
  return whole(document, { ops: edited(holder, here.flatMap((at) => deletion(text, at, at + 1))), selection: caret(holder, here[0]!) });
}

// ---- in front of each other ----

function* anchored(document: WordDocument): Generator<{ readonly path: Path; readonly anchor: Anchor }> {
  for (const { path, text } of textsIn({ body: document.body, headers: document.headers })) {
    for (const { offset, embed } of embeds(text)) if (embed.type === 'drawing' && (embed as InlineDrawing).anchor) yield { path: [...path, offset], anchor: (embed as InlineDrawing).anchor! };
  }
}
const topmost = (document: WordDocument): number => [...anchored(document)].reduce((most, { anchor }) => Math.max(most, anchor.z ?? 0), 0);

// To the front or the back of all, or past the next one.
export function reorder(document: WordDocument, selection: DrawingSelection, to: 'front' | 'back' | 'forward' | 'backward'): Edit<DrawingSelection> {
  const [object] = objects(document, selection);
  if (!object?.embed.anchor) return { ops: [], selection };
  const { path, embed } = object, all = [...anchored(document)].filter(({ anchor }) => !anchor.behind === !embed.anchor!.behind).sort((a, b) => (a.anchor.z ?? 0) - (b.anchor.z ?? 0));
  const from = all.findIndex((other) => samePath(other.path, path)), last = all.length - 1;
  const place = { front: last, back: 0, forward: Math.min(last, from + 1), backward: Math.max(0, from - 1) }[to];
  if (place === from) return { ops: [], selection };
  all.splice(place, 0, ...all.splice(from, 1));
  // Only as many are numbered again as have to be for each to be above the one before.
  const ops: Op[] = [];
  let below = -1;
  for (const { path, anchor } of all) {
    const z = Math.max(below + 1, samePath(path, object.path) && to !== 'front' ? 0 : anchor.z ?? 0);
    if (z !== anchor.z) ops.push({ path: [...path, 'anchor', 'z'], set: z });
    below = z;
  }
  return { ops, selection };
}
