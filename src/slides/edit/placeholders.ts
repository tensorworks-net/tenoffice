// Placeholders: which ones a new slide gets from its layout, and what becomes of them when a slide takes another layout.
import { cropToFit, Draft, newNumber, sizeOf, wholeUnits } from '../../core/drawing/edit/index.ts';
import { tidy } from '../../core/drawing/edit/transform.ts';
import type { Drawing, Frame, Placeholder, Shape } from '../../core/drawing/model.ts';
import type { Path } from '../../core/document/op.ts';
import { entryOf } from '../../core/entries.ts';
import { formatParagraphRanges, formatRanges, plainCharacter, plainParagraph } from '../../core/text/edit/index.ts';
import { EMPTY_TEXT, textLength } from '../../core/text/text.ts';
import type { HeaderFooter, Presentation, Slide } from '../model.ts';
import { frameOf, isEmptyPlaceholder, onLayout, sheetOf, sheetOfLayout } from '../resolve/index.ts';

export type Holder = Drawing & { readonly placeholder: Placeholder };
export const isHolder = (drawing: Drawing): drawing is Holder => drawing.placeholder !== undefined;

// What stands at the edge of every slide, by the name of the setting that says whether new slides get it.
export const EDGE = { date: 'date', footer: 'footer', slideNumber: 'slideNumber', header: 'header' } as const satisfies Partial<Record<Placeholder['type'], keyof HeaderFooter>>;
export type Edge = keyof typeof EDGE;
export const isEdge = (type: Placeholder['type']): type is Edge => type in EDGE;
export const isTitle = ({ type }: Placeholder): boolean => type === 'title' || type === 'centeredTitle';

// The index of what has no place on its layout. PowerPoint uses the same.
export const NOWHERE = 4294967295;

// Those that hold something other than text begin without any.
const TEXTLESS: ReadonlySet<Placeholder['type']> = new Set(['picture', 'chart', 'table', 'clipArt', 'diagram', 'media', 'slideImage']);

// An empty placeholder for a slide after one of its layout, or for a notes page after one of the notes master. Those at
// the edge bring their text along. It says no more than which it is, so all else goes on following the layout.
export function holderLike(pattern: Holder, id: string, number: number): Shape {
  const { type, index, size, vertical } = pattern.placeholder, name = (pattern.name ?? 'Placeholder').replace(/ \d+$/, '');
  const text = isEdge(type) && pattern.type === 'shape' ? pattern.text ?? EMPTY_TEXT : EMPTY_TEXT;
  return {
    type: 'shape', id, name: `${name} ${number}`, locks: ['group'],
    placeholder: { type, ...(index !== undefined && { index }), ...(size && { size }), ...(vertical && { vertical }) },
    ...(!TEXTLESS.has(type) && { body: {}, text }),
  };
}

// The shapes that a new slide begins with.
export function shapesFor(presentation: Presentation, layout: string): Shape[] {
  const own = entryOf(presentation.layouts, layout), shown = own?.headerFooter ?? entryOf(presentation.masters, own?.master ?? '')?.headerFooter;
  return (own?.shapes ?? []).filter(isHolder)
    .filter(({ placeholder: { type } }) => !isEdge(type) || (shown !== undefined && shown[EDGE[type]] !== false))
    .map((pattern, i) => holderLike(pattern, String(i + 2), i + 1));
}

// ---- another layout ----

// Whether a placeholder can hold what is in one on a slide.
export function holds({ type }: Placeholder, drawing: Drawing): boolean {
  if (type === 'object' || isEmptyPlaceholder(drawing)) return true;
  switch (drawing.type) {
    case 'shape': return type === 'body' || type === 'subtitle';
    case 'picture': return drawing.media ? type === 'media' : type === 'picture' || type === 'clipArt';
    case 'chart': case 'table': case 'diagram': return type === drawing.type;
    default: return false;
  }
}

interface Kept {
  readonly path: Path;
  readonly drawing: Holder;
  readonly order: number;                  // of the one on the old layout that it fills
}

// Gives a slide a layout, the same or another. The titles go to the title, what else there is to the places for content:
// first to those of the same kind, then to those that can hold it, each time in order. What is full and finds no place
// stays where it was, what is empty goes, and what the layout has beyond that comes in empty.
export function relayout(draft: Draft<Presentation>, path: Path, to: string): void {
  const slide = draft.get<Slide>(path), layout = entryOf(draft.document.layouts, to);
  if (!slide || !layout) return;
  const old = sheetOf(draft.document, slide), from = old.layout?.shapes ?? [], patterns = layout.shapes.filter(isHolder), same = slide.layout === to;
  const own = slide.shapes.flatMap((drawing, i): Kept[] => {
    if (!isHolder(drawing)) return [];
    const pattern = onLayout(drawing.placeholder, from);
    return [{ path: [...path, 'shapes', i], drawing, order: pattern ? from.indexOf(pattern) : from.length + i }];
  }).sort((a, b) => Number(isEmptyPlaceholder(a.drawing)) - Number(isEmptyPlaceholder(b.drawing)) || a.order - b.order);

  const matched = new Map<Kept, Holder>(), taken = new Set<Holder>();
  const match = (fits: (kept: Kept, pattern: Holder) => boolean): void => {
    for (const kept of own) {
      const pattern = matched.has(kept) ? undefined : patterns.find((other) => !taken.has(other) && fits(kept, other));
      if (!pattern) continue;
      taken.add(pattern);
      matched.set(kept, pattern);
    }
  };
  const isContent = ({ placeholder }: Holder): boolean => !isTitle(placeholder) && !isEdge(placeholder.type);
  if (same) match(({ drawing }, pattern) => onLayout(drawing.placeholder, patterns) === pattern);
  match(({ drawing }, pattern) => (isTitle(drawing.placeholder) ? isTitle(pattern.placeholder) : isEdge(drawing.placeholder.type) && drawing.placeholder.type === pattern.placeholder.type));
  match(({ drawing }, pattern) => isContent(drawing) && isContent(pattern) && drawing.placeholder.type === pattern.placeholder.type && holds(pattern.placeholder, drawing));
  match(({ drawing }, pattern) => isContent(drawing) && isContent(pattern) && holds(pattern.placeholder, drawing));

  draft.set([...path, 'layout'], to);
  const gone: number[] = [], sheet = sheetOfLayout(draft.document, to);
  for (const kept of own) {
    const { drawing, path: at } = kept, pattern = matched.get(kept);
    if (pattern) {
      const { type, index, size, vertical } = pattern.placeholder;
      draft.patch([...at, 'placeholder'], { type, index, size, vertical });
      fill(draft, at, drawing, frameOf(pattern, sheet), type);
    } else if (isEmptyPlaceholder(drawing) || isEdge(drawing.placeholder.type)) gone.push(at.at(-1) as number);
    else {
      if (!drawing.frame) draft.set([...at, 'frame'], frameOf(drawing, old));
      draft.set([...at, 'placeholder', 'index'], NOWHERE);
    }
  }
  for (const index of gone.sort((a, b) => b - a)) draft.remove([...path, 'shapes'], index);
  const count = draft.get<Slide>(path)!.shapes.length;
  const missing = patterns.filter((pattern) => !taken.has(pattern) && !isEdge(pattern.placeholder.type));
  draft.insert([...path, 'shapes'], count, missing.map((pattern, i) => holderLike(pattern, newNumber(), count + i + 1)));
}

// Puts what is in a placeholder where the layout has it. Text just follows it. Pictures fill places that are made for
// them, being cropped, and fit into others; tables take the width; charts and the like all of the room.
export function fill(draft: Draft<Presentation>, path: Path, drawing: Drawing, room: Frame | undefined, type: Placeholder['type']): void {
  if (drawing.type === 'shape') return draft.set([...path, 'frame'], undefined);
  if (!room) return;
  const { x, y, width, height } = room;
  if (drawing.type === 'picture') {
    const size = sizeOf(entryOf(draft.document.media, drawing.image.media ?? '')) ?? drawing.frame ?? room;
    if (type === 'picture') {
      draft.set([...path, 'frame'], room);
      return draft.set([...path, 'image', 'crop'], cropToFit(size, room, 'fill'));
    }
    const { crop = { left: 0, top: 0, right: 0, bottom: 0 } } = drawing.image;
    const shown = { width: size.width * (1 - crop.left - crop.right), height: size.height * (1 - crop.top - crop.bottom) };
    if (shown.width > 0 && shown.height > 0) draft.set([...path, 'frame'], { ...drawing.frame, ...within(shown, room) });
  } else if (drawing.type === 'table') {
    const total = drawing.table.columns.reduce((sum, column) => sum + column.width, 0);
    if (total > 0) for (const [i, column] of drawing.table.columns.entries()) draft.set([...path, 'table', 'columns', i, 'width'], wholeUnits((column.width * width) / total));
    draft.set([...path, 'frame'], { ...drawing.frame, x, y, width, height: drawing.frame?.height ?? drawing.table.rows.reduce((sum, row) => sum + row.height, 0) });
  } else draft.set([...path, 'frame'], { x, y, width, height });
}

// As large as fits, in the middle.
export function within({ width, height }: { readonly width: number; readonly height: number }, room: Frame): Frame {
  const scale = Math.min(room.width / width, room.height / height);
  return tidy({ ...room, x: room.x + (room.width - width * scale) / 2, y: room.y + (room.height - height * scale) / 2, width: width * scale, height: height * scale });
}

// Takes all from the placeholders of a slide that they say of their looks, down to the text, and puts them in their places.
export function clear(draft: Draft<Presentation>, path: Path): void {
  for (const [i, drawing] of draft.get<Slide>(path)!.shapes.entries()) {
    if (!isHolder(drawing) || drawing.type !== 'shape') continue;
    const at = [...path, 'shapes', i];
    draft.patch(at, { fill: undefined, line: undefined, effects: undefined, style: undefined, scene3d: undefined, geometry: undefined, listStyle: undefined });
    if (Object.keys(drawing.body ?? {}).length) draft.set([...at, 'body'], {});
    if (!drawing.text) continue;
    const all = [{ path: [...at, 'text'], from: 0, to: textLength(drawing.text) }];
    draft.add(...formatRanges(draft.document, all, ({ props }) => plainCharacter(props, 'link', 'language', 'languageEastAsian', 'languageComplex')));
    draft.add(...formatParagraphRanges(draft.document, all, ({ paragraph }) => plainParagraph(paragraph.props, 'level')));
  }
}

