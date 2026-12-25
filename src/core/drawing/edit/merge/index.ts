// Merging shapes: PowerPoint's union, combine, fragment, intersect and subtract. The first that was selected gives the
// result its looks and its text, and is what the others are taken from. An entry point of its own, for it is seldom needed.
import type { Drawing, ImageFill, Picture, Shape } from '../../model.ts';
import { samePath, type Edit } from '../../../document/op.ts';
import { invertMatrix, type PathData, type Rect } from '../../../paint/scene.ts';
import { isParagraph } from '../../../text/text.ts';
import { resolveGeometry } from '../../geometry/shape.ts';
import { transformPath } from '../../geometry/path.ts';
import { frameMatrix } from '../../geometry/transform.ts';
import { refit, settle } from '../arrange.ts';
import { Draft } from '../draft.ts';
import { newNumber } from '../ids.ts';
import { letGo, removeAt } from '../lists.ts';
import { mergeOutlines, type Merging } from './outlines.ts';
import { cropToPart } from '../picture.ts';
import { listAround, placedIn, setFrame, slotOf, type DrawingOptions, type DrawingSelection, type Placed } from '../places.ts';
import { contoursIn, drawn, moved } from '../points.ts';
import { groupsAround } from '../transform.ts';

export type { Merging };

export interface MergeOptions extends DrawingOptions {
  // The outlines of a shape's letters on the page. A shape that is nothing but text is merged as its letters, if they are given.
  readonly letters?: (shape: Placed) => readonly PathData[] | undefined;
}

type Whole = Shape | Picture;
type Member = Placed & { readonly drawing: Whole; readonly paths: readonly PathData[]; readonly isLetters?: boolean };

// A placeholder's looks are its layout's, which its pieces would not have.
const isWhole = (drawing: Drawing): drawing is Whole => drawing.type === 'picture' || (drawing.type === 'shape' && !drawing.connector && !drawing.placeholder);
const isBare = ({ fill, style, backgroundFill }: Shape): boolean => !backgroundFill && (fill ? fill.type === 'none' : !style?.fill?.index);
const isSaid = ({ text }: Shape): boolean => text?.blocks.some((block) => isParagraph(block) && block.content.some((inline) => inline.text?.trim())) ?? false;

function memberOf(placed: Placed, { letters, presets }: MergeOptions): Member | undefined {
  const { drawing, frame } = placed;
  if (!isWhole(drawing)) return undefined;
  const said = drawing.type === 'shape' && isBare(drawing) && isSaid(drawing) ? letters?.(placed) : undefined;
  if (said?.length) return { ...placed, drawing, paths: said, isLetters: true };
  const { paths } = resolveGeometry(drawing.geometry ?? { preset: 'rect' }, frame.width, frame.height, presets), filled = paths.filter(({ fill }) => fill !== 'none');
  return { ...placed, drawing, paths: (filled.length ? filled : paths).map(({ path }) => transformPath(path, frameMatrix(frame))) };
}

// Those that are in the same group, or in none, as the first. Without a result, as when nothing overlaps, nothing changes;
// nor when there is so much to cut that it would take an application's breath away, which `tooMuch` says.
export function mergeShapes<D>(document: D, selection: DrawingSelection, how: Merging, options: MergeOptions = {}): Edit<DrawingSelection> & { readonly tooMuch?: true } {
  const members = placedIn(document, selection, options, 'points').flatMap((placed) => memberOf(placed, options) ?? []);
  const first = selection.drawings.flatMap(({ path }) => members.find((member) => samePath(member.path, path)) ?? [])[0], slot = first && slotOf(first.path);
  if (!first || !slot) return { ops: [], selection };
  const others = members.filter((member) => member !== first && samePath(slotOf(member.path)!.list, slot.list));
  if (!others.length && how !== 'fragment') return { ops: [], selection };
  // In the first one's own box, so that it stays turned, and a picture stays where it is.
  const into = invertMatrix(frameMatrix(first.frame)), areas = [first, ...others].map(({ paths }) => paths.map((path) => transformPath(path, into)));
  const outlines = mergeOutlines(areas, how);
  if (!outlines) return { ops: [], selection, tooMuch: true };
  const pieces = outlines.map((path) => drawn(contoursIn(path)));
  if (!pieces.length || (pieces.length === 1 && !others.length)) return { ops: [], selection };

  const draft = new Draft<unknown>(document), largest = pieces.reduce((best, piece) => (piece.frame.width * piece.frame.height > best.frame.width * best.frame.height ? piece : best));
  for (const { path } of others) removeAt(draft, path, {});
  letGo(draft, listAround(document, first.path), new Set([first.drawing.id]), options); // it has no sites any more to hold on to
  const list = draft.now(slot.list)!, before = draft.get<Drawing>(draft.now(first.path)!) as Whole;
  const shaped = (drawing: Whole, { geometry, frame }: (typeof pieces)[number]): Whole => {
    const made = { ...(first.isLetters ? asLetters(drawing as Shape) : drawing), geometry };
    return made.type === 'picture' ? { ...made, image: cut(made.image, first.frame, frame) } : made.fill?.type === 'image' ? { ...made, fill: cut(made.fill, first.frame, frame) } : made;
  };
  const place = (index: number, { frame }: (typeof pieces)[number]): void => setFrame(draft, [...list, index], moved(first.frame, frame));
  // In front of what the others were behind of.
  const from = slotOf(draft.now(first.path)!)!.index, at = Math.max(slot.index, ...others.map(({ path }) => slotOf(path)!.index)) - others.length;
  if (at !== from) draft.move(list, from, 1, at);
  draft.turn([...list, at], shaped(before, largest));
  place(at, largest);
  const more = pieces.filter((piece) => piece !== largest);
  const { text: _, listStyle: __, link: ___, placeholder: ____, ...plain } = before as Shape;
  draft.insert(list, at + 1, more.map((piece) => ({ ...shaped(plain as Whole, piece), id: newNumber() })));
  for (const [i, piece] of more.entries()) place(at + 1 + i, piece);
  for (const { path } of groupsAround(draft.document, [...list, at])) refit(draft, path, options);
  settle(draft, pieces.map((_, i) => [...list, at + i]), options);
  return { ops: draft.ops, selection: { drawings: pieces.map((_, i) => ({ path: [...list, at + i] })) } };
}

const cut = (image: ImageFill, old: Rect, part: Rect): ImageFill => (image.tile || image.stretch ? image : cropToPart(image, old, part));

// Letters that have become a shape are filled with what they were written in.
function asLetters({ text, textBox: _, body: __, listStyle: ___, ...shape }: Shape): Shape {
  const props = text?.blocks.flatMap((block) => (isParagraph(block) ? block.content : [])).find((inline) => inline.text?.trim())?.props;
  return { ...shape, fill: props?.fill ?? { type: 'solid', color: props?.color ?? { theme: 'tx1' } } };
}
