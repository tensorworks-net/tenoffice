// The lists drawings are in: their order from the back to the front, taking them out, doubling them, and groups.
import { drawnShapes } from '../diagram-shapes.ts';
import type { DiagramFrame, Drawing, Fill, Group } from '../model.ts';
import { frameInParent } from '../geometry/transform.ts';
import type { Edit, Path } from '../../document/op.ts';
import { around, refit, settle } from './arrange.ts';
import { isConnector } from './connect.ts';
import { Draft } from './draft.ts';
import { copies, everyDrawing, newNumber } from './ids.ts';
import { namesIn } from './insert.ts';
import { drawingAt, everyPlaced, isLocked, listAround, ownFrame, selectedIn, slotOf, type DrawingOptions, type DrawingSelection } from './places.ts';
import { groupsAround, tidy, type Point } from './transform.ts';

// The selection by the lists it is in, each with the places there in order.
function byList(document: unknown, selection: DrawingSelection): { readonly list: Path; readonly indexes: number[] }[] {
  const lists = new Map<string, { list: Path; indexes: number[] }>();
  for (const { path } of selectedIn(document, selection)) {
    const slot = slotOf(path);
    if (!slot) continue;
    const key = slot.list.join('/'), known = lists.get(key);
    if (known) known.indexes.push(slot.index);
    else lists.set(key, { list: slot.list, indexes: [slot.index] });
  }
  return [...lists.values()];
}

// Indexes that follow each other, as stretches.
function stretches(indexes: readonly number[]): { from: number; count: number }[] {
  const result: { from: number; count: number }[] = [];
  for (const index of indexes) {
    const last = result.at(-1);
    if (last && last.from + last.count === index) last.count++;
    else result.push({ from: index, count: 1 });
  }
  return result;
}

const follow = (draft: Draft<unknown>, { drawings }: DrawingSelection): DrawingSelection => ({
  drawings: drawings.flatMap((place) => {
    const path = draft.now(place.path);
    return path ? { ...place, path } : [];
  }),
});

// ---- order ----

export type Reorder = 'front' | 'back' | 'forward' | 'backward';
export type ListAction = Reorder | 'duplicate' | 'group' | 'ungroup';

export function editList<D>(document: D, selection: DrawingSelection, action: ListAction, options: DrawingOptions = {}): Edit<DrawingSelection> {
  switch (action) {
    case 'duplicate': return duplicate(document, selection, options);
    case 'group': return group(document, selection, options);
    case 'ungroup': return ungroup(document, selection);
    default: return reorder(document, selection, action);
  }
}

// Several keep their order among each other.
export function reorder<D>(document: D, selection: DrawingSelection, to: Reorder): Edit<DrawingSelection> {
  const draft = new Draft<unknown>(document);
  for (const { list: original, indexes } of byList(document, selection)) {
    const list = draft.now(original)!, { length } = draft.get<readonly unknown[]>(list)!, up = to === 'front' || to === 'forward';
    let taken = 0;                         // how many are at that end already
    for (const { from, count } of up ? stretches(indexes).reverse() : stretches(indexes)) {
      const most = up ? length - taken - count : taken;
      draft.move(list, from, count, to === 'forward' ? Math.min(most, from + 1) : to === 'backward' ? Math.max(most, from - 1) : most);
      taken += count;
    }
  }
  return { ops: draft.ops, selection: follow(draft, selection) };
}

// ---- taking out, doubling ----

// Groups that are left empty go too, connectors let go of what is gone.
export function remove<D>(document: D, selection: DrawingSelection, options: DrawingOptions = {}): Edit<DrawingSelection> {
  const draft = new Draft<unknown>(document);
  for (const { path } of selectedIn(document, selection)) removeAt(draft, path, options);
  return { ops: draft.ops, selection: { drawings: [] } };
}

export function removeAt(draft: Draft<unknown>, original: Path, options: DrawingOptions): void {
  const path = draft.now(original), drawing = path && drawingAt(draft.document, path);
  if (!drawing) return;
  const groups = groupsAround(draft.document, path), emptied = groups.findLast((_, i) => groups.slice(0, i + 1).every(({ group }) => group.children.length === 1));
  const slot = slotOf(emptied?.path ?? path);
  if (!slot) return;
  letGo(draft, listAround(draft.document, path), new Set(Array.from(everyDrawing([emptied?.group ?? drawing]), ({ id }) => id)), options);
  draft.remove(slot.list, slot.index);
  for (const { path: around, group } of groups) if (!emptied || around.length < emptied.path.length) if (group.frame) refit(draft, around, options);
}

// Connectors that join any of these end where they are now, by themselves.
export function letGo(draft: Draft<unknown>, list: Path, gone: ReadonlySet<string>, options: DrawingOptions): void {
  for (const { path, drawing } of everyPlaced(draft.document, list, options)) {
    if (!isConnector(drawing) || gone.has(drawing.id)) continue;
    for (const side of ['start', 'end'] as const) if (gone.has(drawing.connector[side]?.shape ?? '')) draft.set([...path, 'connector', side], undefined);
  }
}

// The copies are put in front of everything, a little aside, and are selected. `ids` says what is a copy of what.
export function duplicate<D>(document: D, selection: DrawingSelection, options: DrawingOptions & { readonly by?: Point } = {}): Edit<DrawingSelection> & { readonly ids: ReadonlyMap<string, string> } {
  const { by: [dx, dy] = [18, 18] } = options, draft = new Draft<unknown>(document);
  const drawings: { path: Path }[] = [], all = new Map<string, string>();
  for (const { list, indexes } of byList(document, selection)) {
    const naming = namesIn(draft.get<readonly Drawing[]>(list) ?? []), originals = indexes.flatMap((index): Drawing[] => {
      const path = [...list, index], drawing = drawingAt(document, path), frame = drawing && ownFrame(drawing, path, options);
      return drawing ? [{ ...drawing, ...(drawing.name && { name: naming(drawing) }), ...(frame && { frame: tidy({ ...frame, x: frame.x + dx, y: frame.y + dy }) }) }] : [];
    });
    const copied = copies(originals), at = draft.get<readonly unknown[]>(list)!.length;
    draft.insert(list, at, copied.drawings);
    settle(draft, copied.drawings.map((_, i) => [...list, at + i]), options);
    drawings.push(...copied.drawings.map((_, i) => ({ path: [...list, at + i] })));
    copied.ids.forEach((copy, original) => all.set(original, copy));
  }
  return { ops: draft.ops, selection: { drawings }, ids: all };
}

// ---- groups ----

// Placeholders belong to the slide, and tables stay by themselves, as in PowerPoint; and ActiveX controls (`isControl` of the files),
// which a file has only on the slide itself.
export const canGroup = (drawing: Drawing): boolean =>
  !isLocked(drawing, 'group') && !drawing.placeholder && drawing.type !== 'table' && !(drawing.type === 'object' && drawing.extra?.startsWith('<p:control'));

// The drawings become one, which takes the place of the frontmost. All have to be in the same list: those that are not
// with the first stay as they are.
export function group<D>(document: D, selection: DrawingSelection, options: DrawingOptions = {}): Edit<DrawingSelection> {
  const { list, indexes: all } = byList(document, selection)[0] ?? { list: [], indexes: [] };
  const members = all.flatMap((index) => {
    const path = [...list, index], drawing = drawingAt(document, path), frame = drawing && ownFrame(drawing, path, options);
    return drawing && frame && canGroup(drawing) ? { index, drawing: drawing.frame ? drawing : { ...drawing, frame } } : [];
  });
  if (members.length < 2) return { ops: [], selection };
  const draft = new Draft<unknown>(document), box = tidy(around(members.map(({ drawing }) => drawing.frame!)));
  const id = newNumber(), made: Group = { type: 'group', id, name: `Group ${id}`, frame: box, inner: box, children: members.map(({ drawing }) => drawing) };
  for (const { from, count } of stretches(members.map(({ index }) => index)).reverse()) draft.remove(list, from, count);
  const at = members.at(-1)!.index - members.length + 1;
  draft.insert(list, at, [made]);
  return { ops: draft.ops, selection: { drawings: [{ path: [...list, at] }] } };
}

// A shape of a diagram, on its own.
const asShape = (drawing: Drawing): Drawing => {
  if (drawing.type !== 'shape' || !drawing.textFrame) return drawing;
  const { textFrame: _, ...shape } = drawing;
  return shape;
};

// The children take the group's place and look as they did in it. SmartArt becomes a group of the shapes it is drawn as:
// without `shapesOf`, which lays it out, only if it was not edited since a file had them.
export function ungroup<D>(document: D, selection: DrawingSelection, { shapesOf = (diagram) => drawnShapes(diagram) ?? [] }: { readonly shapesOf?: (diagram: DiagramFrame) => readonly Drawing[] } = {}): Edit<DrawingSelection> {
  const draft = new Draft<unknown>(document), places: Path[] = [];
  for (const { path, drawing } of selectedIn(document, selection).reverse()) {
    const slot = slotOf(path);
    if (!slot) continue;
    const shapes = drawing.type === 'diagram' && drawing.frame && !isLocked(drawing, 'ungroup') ? shapesOf(drawing) : [];
    if (shapes.length && drawing.frame) {
      const { width, height } = drawing.frame, { drawings: children } = copies(shapes);
      const made: Group = { type: 'group', id: newNumber(), ...(drawing.name && { name: drawing.name }), frame: drawing.frame, inner: { x: 0, y: 0, width, height }, children: children.map(asShape) };
      draft.add({ path: slot.list, at: slot.index, remove: 1, insert: [made] });
      places.push(path);
      continue;
    }
    if (drawing.type !== 'group' || isLocked(drawing, 'ungroup')) {
      places.push(path);
      continue;
    }
    const children = drawing.children.map((child) => freed(child, drawing));
    draft.add({ path: slot.list, at: slot.index, remove: 1, insert: children });
    // What was behind it in this list has been dealt with already, and moves up.
    const more = children.length - 1;
    for (const [i, other] of places.entries()) {
      const there = slotOf(other)!;
      if (there.list.join('/') === slot.list.join('/')) places[i] = [...slot.list, there.index + more];
    }
    places.push(...children.map((_, i) => [...slot.list, slot.index + i]));
  }
  return { ops: draft.ops, selection: draft.ops.length ? { drawings: places.map((path) => ({ path })) } : selection };
}

function freed(child: Drawing, group: Group): Drawing {
  const free = { ...child, ...(child.frame && { frame: tidy(frameInParent(child.frame, group)) }), ...(group.hidden && { hidden: true }) };
  return withFill(free, group.fill);
}

// 'group' as a fill means the group's. That spans all of the group; afterwards each has it for itself.
function withFill(drawing: Drawing, fill: Fill | undefined): Drawing {
  if (!fill || fill.type === 'group' || !('fill' in drawing) || drawing.fill?.type !== 'group') return drawing;
  return { ...drawing, fill };
}
