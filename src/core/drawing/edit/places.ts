// Which drawings a command is about. One is named by its path in the document, wherever it stands: on a slide
// (['slides', 0, 'shapes', 2]), in a group there (…, 'children', 1]), on a sheet or in a text (…, 'drawing']).
import type { Drawing, Frame } from '../model.ts';
import type { Presets } from '../geometry/presets.ts';
import { frameInParent } from '../geometry/transform.ts';
import { get, samePath, type Path } from '../../document/op.ts';
import type { Draft } from './draft.ts';
import { frameInGroup, groupsAround, tidy, wholeUnits } from './transform.ts';

export interface Place {
  readonly path: Path;
}

export interface DrawingSelection {
  readonly drawings: readonly Place[];
}

// What commands cannot see in the drawings themselves.
export interface DrawingOptions {
  readonly frameOf?: (drawing: Drawing, path: Path) => Frame | undefined; // for drawings that have none of their own: placeholders
  readonly presets?: Presets;                                             // where connectors attach; without them, to the middle of each side
}

export interface Placed {
  readonly path: Path;
  readonly drawing: Drawing;
  readonly frame: Frame;                   // on the page, whatever groups it is in
}

const compare = (a: Path, b: Path): number => {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] === b[i]) continue;
    return typeof a[i] === 'number' && typeof b[i] === 'number' ? (a[i] as number) - (b[i] as number) : String(a[i]) < String(b[i]) ? -1 : 1;
  }
  return a.length - b.length;
};

export const drawingAt = (document: unknown, path: Path): Drawing | undefined => {
  const value = get(document, path) as Drawing | undefined;
  return typeof value?.type === 'string' && typeof value.id === 'string' ? value : undefined;
};

// The selected drawings from the back to the front. What is in a group that is selected too goes with the group.
export function selectedIn(document: unknown, { drawings }: DrawingSelection): { readonly path: Path; readonly drawing: Drawing }[] {
  const paths = drawings.map(({ path }) => path).sort(compare);
  let last: Path | undefined;
  return paths.flatMap((path) => {
    if (last && samePath(path.slice(0, last.length), last)) return [];
    const drawing = drawingAt(document, path);
    if (!drawing) return [];
    last = path;
    return { path, drawing };
  });
}

export const isLocked = ({ locks }: Drawing, lock: string): boolean => locks?.includes(lock) ?? false;

export const ownFrame = (drawing: Drawing, path: Path, { frameOf }: DrawingOptions): Frame | undefined => drawing.frame ?? frameOf?.(drawing, path);

// The selected drawings with where they are on the page, but for those that are locked against what is to be done, or are nowhere.
export function placedIn(document: unknown, selection: DrawingSelection, options: DrawingOptions, lock?: string): Placed[] {
  return selectedIn(document, selection).flatMap(({ path, drawing }) => {
    const frame = ownFrame(drawing, path, options);
    if (!frame || (lock && isLocked(drawing, lock))) return [];
    return { path, drawing, frame: groupsAround(document, path).reduce((inner, { group }) => frameInParent(inner, group), frame) };
  });
}

// The list a drawing is in, and where. On a sheet it is not the drawing that is in the list, but what holds it.
export function slotOf(path: Path): { readonly list: Path; readonly index: number } | undefined {
  const depth = typeof path.at(-1) === 'number' ? path.length - 1 : path.length - 2, index = path[depth];
  return typeof index === 'number' && depth > 0 ? { list: path.slice(0, depth), index } : undefined;
}

// The list of the page or slide that a drawing is on, whatever groups it is in.
export const listAround = (document: unknown, path: Path): Path => slotOf(groupsAround(document, path).at(-1)?.path ?? path)?.list ?? [];

// All drawings of a list and of the groups in it, with where they are on the page.
export function* everyPlaced(document: unknown, list: Path, options: DrawingOptions): Generator<Placed> {
  const drawings = get(document, list);
  if (!Array.isArray(drawings)) return;
  const around = groupsAround(document, [...list, 0]).map(({ group }) => group);
  function* walk(items: readonly Drawing[], path: Path, outer: readonly Drawing[]): Generator<Placed> {
    for (const [i, drawing] of items.entries()) {
      const at = [...path, i], own = typeof drawing?.type === 'string' ? ownFrame(drawing, at, options) : undefined;
      if (own) yield { path: at, drawing, frame: outer.reduce((inner, group) => frameInParent(inner, group as Extract<Drawing, { type: 'group' }>), own) };
      if (drawing?.type === 'group') yield* walk(drawing.children, [...at, 'children'], [drawing, ...outer]);
    }
  }
  yield* walk(drawings, list, around);
}

const LENGTHS = ['x', 'y', 'width', 'height'] as const;

// Gives a drawing a place on the page, saying only what of it is new: who moves a shape and who makes it wider at the
// same time both get what they want.
export function setFrame(draft: Draft<unknown>, path: Path, onPage: Frame): void {
  // On the page itself without a look at the whole document, which the draft would have to make anew for the next of a thousand.
  const drawing = draft.get<Drawing>(path)!, groups = path.includes('children') ? groupsAround(draft.document, path) : [];
  const { x, y, width, height, rotation, flipH, flipV } = tidy(groups.reduceRight((outer, { group }) => frameInGroup(outer, group), onPage));
  const next = { x, y, width, height, rotation, flipH, flipV }, own = drawing.frame;
  if (!own) return draft.set([...path, 'frame'], tidy(next as Frame));
  const same = LENGTHS.filter((key) => wholeUnits(own[key]) === next[key]);
  draft.patch([...path, 'frame'], Object.fromEntries(Object.entries(next).filter(([key]) => !same.includes(key as (typeof LENGTHS)[number]))));
}
