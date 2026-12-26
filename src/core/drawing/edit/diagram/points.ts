// The points of a diagram (SmartArt): added, removed, moved, and put above or below each other. They are an outline, and a
// point is below the last one before it that has a lower level; so what is below a point follows it, wherever it goes.
// Their texts are changed with the commands for texts: each is at [...diagram, 'content', 'points', 3, 'text'].
import { mapPath, samePath, type Edit, type Path, type TextPosition } from '../../../document/op.ts';
import { sliceText, toDelta } from '../../../text/delta.ts';
import { caret, settle, type TextSelection } from '../../../text/edit/index.ts';
import { EMPTY_TEXT, textLength, type RichText } from '../../../text/text.ts';
import type { DiagramFrame, DiagramPoint, ShapeLook } from '../../model.ts';
import { Draft } from '../draft.ts';
import { newGuid } from '../ids.ts';
import type { Place } from '../places.ts';

export interface DiagramSelection {
  readonly diagram: Place;
  readonly points: readonly Place[];       // [...diagram, 'content', 'points', 3]. None: all of the diagram
}

export type Command<A extends readonly unknown[] = []> = <D>(document: D, selection: DiagramSelection, ...rest: A) => Edit<DiagramSelection>;

export const pointPath = (diagram: Path, index: number): Path => [...diagram, 'content', 'points', index];
export const selectPoints = (diagram: Path, ...indexes: readonly number[]): DiagramSelection => ({ diagram: { path: diagram }, points: indexes.map((index) => ({ path: pointPath(diagram, index) })) });

// ---- the outline ----

type Points = readonly DiagramPoint[];

// Where what is below a point ends.
export function endOf(points: Points, index: number): number {
  const { level } = points[index]!;
  let end = index + 1;
  while (end < points.length && points[end]!.level > level) end++;
  return end;
}

export function parentOf(points: Points, index: number): number | undefined {
  for (let i = index - 1; i >= 0; i--) if (points[i]!.level < points[index]!.level) return i;
  return undefined;
}

// The points next to one, below the same.
function before(points: Points, index: number): number | undefined {
  const { level } = points[index]!;
  for (let i = index - 1; i >= 0 && points[i]!.level >= level; i--) if (points[i]!.level === level) return i;
  return undefined;
}
function after(points: Points, index: number): number | undefined {
  const end = endOf(points, index);
  return points[end]?.level === points[index]!.level ? end : undefined;
}

const childrenOf = (points: Points, index: number): number[] => {
  const found: number[] = [];
  for (let i = index + 1, end = endOf(points, index); i < end; i = endOf(points, i)) found.push(i);
  return found;
};

// ---- commands ----

export function diagramIn(document: unknown, { diagram: { path } }: DiagramSelection): DiagramFrame | undefined {
  const drawing = new Draft(document).get<DiagramFrame>(path);
  return drawing?.type === 'diagram' ? drawing : undefined;
}

// The points that are selected, in their order, without those below others that are.
function chosen(points: Points, { diagram, points: places }: DiagramSelection): number[] {
  const wanted = places.flatMap(({ path }) => (samePath(path.slice(0, -1), [...diagram.path, 'content', 'points']) ? [path.at(-1) as number] : [])).filter((index) => points[index]);
  const all = [...new Set(wanted)].sort((a, b) => a - b);
  return all.filter((index) => !all.some((other) => other < index && endOf(points, other) > index));
}

// Runs a command on the selected points. What it gives is selected afterwards, or else what was.
function onPoints(document: unknown, selection: DiagramSelection, command: (draft: Draft<unknown>, at: Path, points: Points, indexes: readonly number[]) => readonly number[] | undefined): Edit<DiagramSelection> {
  const content = diagramIn(document, selection)?.content, draft = new Draft(document), { path } = selection.diagram, at: Path = [...path, 'content', 'points'];
  if (!content) return { ops: [], selection };
  const found = command(draft, at, content.points, chosen(content.points, selection));
  return { ops: draft.ops, selection: found ? selectPoints(path, ...found) : { ...selection, points: selection.points.map((place) => draft.now(place.path)).filter((now) => now !== undefined).map((now) => ({ path: now })) } };
}

const relevel = (draft: Draft<unknown>, at: Path, from: number, to: number, by: number): void => {
  for (let i = from; i < to && by; i++) draft.set([...at, i, 'level'], draft.get<DiagramPoint>([...at, i])!.level + by);
};
const pointsIn = (draft: Draft<unknown>, at: Path): Points => draft.get<Points>(at)!;

export type Where = 'after' | 'before' | 'above' | 'below' | 'assistant';

// A new point beside, above or below the selected one, or without one at the end. It looks like its neighbor.
export const addPoint: Command<[where?: Where, text?: RichText]> = (document, selection, where = 'after', text = EMPTY_TEXT) => onPoints(document, selection, (draft, at, points, indexes) => {
  const index = where === 'before' ? indexes[0] : indexes.at(-1), made: DiagramPoint = { id: newGuid(), level: 0, text };
  const put = (place: number, level: number, more: Partial<DiagramPoint> = {}): readonly number[] => { draft.insert(at, place, [{ ...made, level, ...more }]); return [place]; };
  if (index === undefined) return put(points.length, 0);
  const { level, look, assistant } = points[index]!, beside: Partial<DiagramPoint> = { ...(look && { look }), ...(assistant && { assistant }) };
  switch (where) {
    case 'before': return put(index, level, beside);
    case 'after': return put(endOf(points, index), level, beside);
    case 'above': {
      const end = endOf(points, index);
      relevel(draft, at, index, end, 1);
      if (assistant) draft.set([...at, index, 'assistant'], undefined);
      return put(index, level, assistant ? { assistant } : {});
    }
    case 'below': return put(endOf(points, index), level + 1);
    case 'assistant': {
      const last = childrenOf(points, index).findLast((child) => points[child]!.assistant);
      return put(last === undefined ? index + 1 : endOf(points, last), level + 1, { assistant: true });
    }
  }
});

// The first of those below a point that goes takes its place. With `withBelow` they all go.
export const removePoints: Command<[withBelow?: boolean]> = (document, selection, withBelow = false) => onPoints(document, selection, (draft, at, points) => {
  const wanted = new Set(selection.points.map(({ path }) => path.at(-1) as number).filter((index) => points[index]));
  if (withBelow) for (const index of [...wanted]) for (let i = index; i < endOf(points, index); i++) wanted.add(i);
  const from = [...wanted].sort((a, b) => b - a);
  for (const index of from) {
    const now = pointsIn(draft, at), first = childrenOf(now, index)[0];
    if (first !== undefined) {
      relevel(draft, at, first, endOf(now, first), -1);
      if (now[index]!.assistant && !now[first]!.assistant) draft.set([...at, first, 'assistant'], true);
    }
    draft.remove(at, index);
  }
  const left = pointsIn(draft, at).length;
  return left && from.length ? [Math.min(from.at(-1)!, left - 1)] : [];
});

// One level up, with all that is below. What comes after it below the same point is below it then, as in any outline.
export const promote: Command = (document, selection) => onPoints(document, selection, (draft, at, points, indexes) => {
  for (const index of indexes) if (points[index]!.level > 0) {
    relevel(draft, at, index, endOf(points, index), -1);
    if (points[index]!.assistant) draft.set([...at, index, 'assistant'], undefined);
  }
  return undefined;
});

// One level down, with all that is below: below the point before it.
export const demote: Command = (document, selection) => onPoints(document, selection, (draft, at, points, indexes) => {
  for (const index of indexes) if (before(pointsIn(draft, at), index) !== undefined) relevel(draft, at, index, endOf(points, index), 1);
  return undefined;
});

// Past its neighbor, or if there is none to that end below the one above, next to those that are below its neighbor.
export const movePoints: Command<[way: 'up' | 'down']> = (document, selection, way) => onPoints(document, selection, (draft, at, _, indexes) => {
  for (const index of way === 'up' ? indexes : indexes.toReversed()) {
    const points = pointsIn(draft, at), end = endOf(points, index), count = end - index, parent = parentOf(points, index), next = way === 'up' ? before(points, index) : after(points, index);
    // Several next to each other keep their order: none goes past one that could not go itself.
    if (next !== undefined && isSelected(draft, selection, at, next)) continue;
    if (next !== undefined) draft.move(at, index, count, way === 'up' ? next : endOf(points, next) - count);
    else if (parent !== undefined && way === 'up' && before(points, parent) !== undefined) draft.move(at, index, count, parent);
    else if (parent !== undefined && way === 'down' && after(points, parent) !== undefined) draft.move(at, index, count, end + 1 - count);
  }
  return undefined;
});
const isSelected = (draft: Draft<unknown>, { points }: DiagramSelection, at: Path, index: number): boolean =>
  points.some(({ path }) => { const now = draft.now(path); return now !== undefined && samePath(now, [...at, index]); });

// To another place, as by dragging: next to another point, or below it.
export const placePoints: Command<[target: Place, where: 'before' | 'after' | 'below']> = (document, selection, target, where) => onPoints(document, selection, (draft, at, all, indexes) => {
  const wanted = target.path.at(-1) as number, others = indexes.filter((index) => wanted < index || wanted >= endOf(all, index)), ids = others.map((index) => all[index]!.id);
  const targetId = all[wanted]?.id, indexOf = (id: string | undefined): number => pointsIn(draft, at).findIndex((point) => point.id === id);
  if (targetId === undefined || !ids.length) return undefined;
  let last = targetId;
  for (const [i, id] of ids.entries()) {
    const points = pointsIn(draft, at), from = indexOf(id), count = endOf(points, from) - from, beside = i ? indexOf(last) : indexOf(targetId);
    const to = i ? endOf(points, beside) : where === 'before' ? beside : endOf(points, beside), level = points[beside]!.level + (!i && where === 'below' ? 1 : 0), by = level - points[from]!.level;
    draft.move(at, from, count, to > from ? to - count : to);
    const now = indexOf(id);
    relevel(draft, at, now, now + count, by);
    if (!level && points[from]!.assistant) draft.set([...at, now, 'assistant'], undefined);
    last = id;
  }
  return ids.map((id) => indexOf(id));
});

// ---- on single points ----

export const setBranch: Command<[branch: DiagramPoint['branch'] | null]> = (document, selection, branch) => onPoints(document, selection, (draft, at, _, indexes) => {
  for (const index of indexes) draft.set([...at, index, 'branch'], branch ?? undefined);
  return undefined;
});

// The looks of the shape that shows a point, over those that the diagram's colors and style give it. null takes them away,
// and without a change they all go.
export const setPointLook: Command<[look?: { readonly [K in keyof ShapeLook]?: ShapeLook[K] | null }]> = (document, selection, look) => onPoints(document, selection, (draft, at, points) => {
  const indexes = selection.points.length ? selection.points.map(({ path }) => path.at(-1) as number).filter((index) => points[index]) : [...points.keys()];
  for (const index of indexes) {
    const { look: old } = points[index]!, next = look && Object.fromEntries(Object.entries({ ...old, ...look }).flatMap(([key, value]) => (value === null || value === undefined ? [] : [[key, value]])));
    if (!next || !Object.keys(next).length) draft.set([...at, index, 'look'], undefined);
    else if (old) draft.patch([...at, index, 'look'], Object.fromEntries(Object.entries(look).map(([key, value]) => [key, value ?? undefined])));
    else draft.set([...at, index, 'look'], next);
  }
  return undefined;
});

// ---- where texts meet points ----

const TEXT = 4;                            // 'content', 'points', index, 'text'

// Enter in the outline: what is after the caret becomes a point of its own, with what was below.
export function splitPoint<D>(document: D, { path, offset: wanted }: TextPosition): Edit<TextSelection> {
  const draft = new Draft<unknown>(document), text = draft.get<RichText>(path), index = path.at(-2) as number, list = path.slice(0, -2), point = draft.get<DiagramPoint>(path.slice(0, -1));
  if (!text || !point || path.at(-TEXT) !== 'content') return { ops: [], selection: caret(path, wanted) };
  const offset = settle(text, wanted) ?? 0, length = textLength(text), rest = sliceText(text, offset, length);
  if (offset < length - 1) draft.add({ path, delta: [...(offset ? [{ retain: offset }] : []), { delete: length - 1 - offset }] });
  const { look, assistant, level } = point;
  draft.insert(list, index + 1, [{ id: newGuid(), level, text: rest, ...(look && { look }), ...(assistant && { assistant }) }]);
  return { ops: draft.ops, selection: caret([...list, index + 1, 'text'], 0) };
}

// Backspace at the start of a point's text: it is said with the point before it, and what was below stays below.
export function joinPoint<D>(document: D, { path }: TextPosition): Edit<TextSelection> {
  const draft = new Draft<unknown>(document), index = path.at(-2) as number, list = path.slice(0, -2), points = draft.get<Points>(list), text = draft.get<RichText>(path);
  if (!text || !points || path.at(-TEXT) !== 'content' || index < 1) return { ops: [], selection: caret(path, 0) };
  const to: Path = [...list, index - 1, 'text'], end = textLength(points[index - 1]!.text) - 1;
  if (textLength(text) > 1) draft.add({ path: to, delta: [...(end ? [{ retain: end }] : []), ...toDelta(text).slice(0, -1)] });
  draft.remove(list, index);
  return { ops: draft.ops, selection: caret(to, end) };
}
