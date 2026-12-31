// Containers, and lists, which keep what is in them in a row: putting shapes in and taking them out, by a drag as well, making
// new ones, and lanes, which are containers in a list. How large they then are and where the items of a list go, `settled` sees to.
import { mapPath, type Path } from '../../core/document/op.ts';
import { around } from '../../core/drawing/edit/arrange.ts';
import { Draft } from '../../core/drawing/edit/draft.ts';
import { setEntry } from '../../core/entries.ts';
import type { Rect } from '../../core/paint/scene.ts';
import { placeOf } from '../formula/parse.ts';
import type { Cell, Row, VisioDocument, VisioShape } from '../model.ts';
import { sizeOf } from '../resolve/pages.ts';
import { alongWith, calloutsOf, categoriesIn, containersOf, hasCategory, isContainer, itemsOf, listOf, membersOf, RELATION, relationsIn, structureOf, userCell } from '../resolve/relations.ts';
import { pageSheets, type SheetView } from '../resolve/sheets.ts';
import { moveShapes } from './arrange.ts';
import { activeLayerCells } from './carry.ts';
import { contentsAt, isLocked, newId, nothing, pathTo, pickedIn, plain, putCell, selectShapes, viewAt, type Command, type Picked, type ShapeSelection } from './context.ts';
import { isLine, setFrame } from './frames.ts';
import { holdOf } from './glue.ts';
import { putLook, type ShapeLook } from './look.ts';
import { newShape } from './make.ts';
import { idsOf, letGo, related, renumbered } from './refs.ts';
import { stylesIn, type Made } from './shapes.ts';
import {
  alignOf, boxOf, DIRECTIONS, directionOf, evenly, headingEdges, headingsOf, insideOf, isMembershipLocked, marginOf, outsideOf, sizeModeOf, SIZES, spacingOf, type ContainerSize, type Edges, type ListDirection,
} from './structure.ts';

export { containersOf, isContainer, itemsOf, listOf, membersOf, structureOf, targetOf, calloutsOf, type Structure } from '../resolve/relations.ts';
export type { ContainerSize, ListDirection };

// ---- who is in it ----

const relationsAt = (draft: Draft<VisioDocument>, path: Path): Map<number, readonly string[]> => new Map(relationsIn(draft.get<Cell>([...path, 'cells', 'Relationships'])));
const sayRelations = (draft: Draft<VisioDocument>, path: Path, relations: ReadonlyMap<number, readonly string[]>): void => putCell(draft, path, placeOf('Relationships'), related(relations));

interface Into { readonly id: string; readonly as: 'member' | 'item'; readonly index?: number } // `index` among the items that stay

// Takes shapes out of all that they are in, but for what does not let them go, and puts them into something else.
export function putInside(draft: Draft<VisioDocument>, page: Path, shapes: readonly SheetView[], into: Into | undefined): void {
  // Relations change in this loop, but no shape moves in the list until
  // putBehind. Share one index and let Draft reuse its edited arrays.
  const before = draft.document, placeOn = (id: string): Path | undefined => pathTo(before, page, id), moved = new Set<string>();
  for (const view of shapes) {
    const path = placeOn(view.id), kept = new Set(containersOf(view).filter((one) => isMembershipLocked(one) && one.id !== into?.id).map(({ id }) => id));
    if (!path || (into && kept.size)) continue; // it cannot get out of there
    const relations = relationsAt(draft, path);
    for (const kind of [RELATION.containers, RELATION.list, 7, 8, 9, 10]) { const left = (relations.get(kind) ?? []).filter((id) => kept.has(id)); if (left.length) relations.set(kind, left); else relations.delete(kind); }
    if (into) { const kind = into.as === 'item' ? RELATION.list : RELATION.containers; relations.set(kind, [into.id, ...relations.get(kind) ?? []]); moved.add(view.id); }
    sayRelations(draft, path, relations);
  }
  const at = into && placeOn(into.id), container = into && pageSheets(draft.document, contentsAt(draft.document, page)!).get(into.id);
  if (!at || !container || !moved.size) return;
  const relations = relationsAt(draft, at), kind = into.as === 'item' ? RELATION.items : RELATION.members, order = (into.as === 'item' ? itemsOf(container) : membersOf(container)).map(({ id }) => id).filter((id) => !moved.has(id));
  for (const other of [RELATION.items, RELATION.members]) if (relations.has(other)) relations.set(other, relations.get(other)!.filter((id) => !moved.has(id)));
  const index = into.index ?? order.length;
  relations.set(kind, [...order.slice(0, index), ...moved, ...order.slice(index)]);
  sayRelations(draft, at, relations);
  putBehind(draft, page, into.id, [...moved]);
}

// A container stands behind what is in it, and behind it the one that it is in.
function putBehind(draft: Draft<VisioDocument>, page: Path, id: string, inside: readonly string[], seen = new Set<string>()): void {
  const own = pathTo(draft.document, page, id), list = [...page, 'shapes'];
  if (!own || own.length !== list.length + 1 || seen.has(id)) return;
  const at = own.at(-1) as number;
  let lowest = at;
  for (const one of inside) {
    const path = pathTo(draft.document, page, one);
    if (path?.length === own.length) lowest = Math.min(lowest, path.at(-1) as number);
  }
  if (at > lowest) draft.move(list, at, 1, lowest);
  const view = pageSheets(draft.document, contentsAt(draft.document, page)!).get(id)!;
  for (const outer of containersOf(view)) putBehind(draft, page, outer.id, [id], seen.add(id));
}

// Callouts go with what they are about, and lines that hold on to shapes with these.
const goesIn = ({ view }: Picked): boolean => structureOf(view) !== 'callout' && !(isLine(view) && (holdOf(view, 'Begin') || holdOf(view, 'End')));

function accepts(container: SheetView, view: SheetView, kind: 'SDContainer' | 'SDList'): boolean {
  const required = categoriesIn(container, `msv${kind}RequiredCategories`), excluded = categoriesIn(container, `msv${kind}ExcludedCategories`);
  return (!required.length || required.some((one) => hasCategory(view, one))) && !excluded.some((one) => hasCategory(view, one));
}

export interface DropPlace {
  readonly container: string;              // id
  readonly as: 'member' | 'item';
  readonly index?: number;                 // of a list: before which of its other items
  readonly box: Rect;                      // the container on the page, to be shown
  readonly bar?: readonly [from: readonly [number, number], to: readonly [number, number]]; // where in a list
}

// Which container takes the selected shapes if they are let go of `by` so far from where they are. The place that counts is the
// middle of them, or `at`, where the pointer is.
export function dropPlace(drawing: VisioDocument, selection: ShapeSelection, by: readonly [dx: number, dy: number] = [0, 0], at?: readonly [x: number, y: number]): DropPlace | undefined {
  const picked = pickedIn(drawing, selection).filter(goesIn), page = picked[0]?.path.slice(0, 2), contents = page && contentsAt(drawing, page);
  if (!contents || picked.some(({ path }) => path.length > 4 || path[1] !== page[1])) return undefined; // what is in a group stays there
  const size = sizeOf(drawing, contents), sheets = pageSheets(drawing, contents), views = picked.map(({ view }) => view), own = new Set([...views, ...alongWith(views)]), box = around(views.map((view) => boxOf(view, size)));
  const [x, y] = at ?? [box.x + box.width / 2 + by[0], box.y + box.height / 2 + by[1]];
  for (const container of sheets.shapes.toReversed()) {
    if (own.has(container) || !isContainer(container) || isMembershipLocked(container) && !views.every((view) => containersOf(view).includes(container))) continue;
    const room = boxOf(container, size);
    if (x < room.x || y < room.y || x > room.x + room.width || y > room.y + room.height) continue;
    if (structureOf(container) === 'list' && views.every((view) => !isLine(view) && accepts(container, view, 'SDList'))) return { container: container.id, as: 'item', box: room, ...placeInRow(container, own, [x, y]) };
    if (views.every((view) => accepts(container, view, 'SDContainer'))) return { container: container.id, as: 'member', box: room };
  }
  return undefined;
}

function placeInRow(list: SheetView, own: ReadonlySet<SheetView>, [x, y]: readonly [number, number]): { readonly index: number; readonly bar: NonNullable<DropPlace['bar']> } {
  const page = sizeOf(list.page.common.drawing, list.page.contents), direction = directionOf(list), isAcross = direction === 'right' || direction === 'left', isBack = direction === 'left' || direction === 'up';
  const boxes = itemsOf(list).filter((one) => !own.has(one)).map((one) => boxOf(one, page)), room = insideOf(boxOf(list, page), headingEdges(list, page)), half = Math.max(marginOf(list, page), spacingOf(list, page)) / 2;
  const isBefore = (box: Rect): boolean => { const middle = isAcross ? box.x + box.width / 2 - x : box.y + box.height / 2 - y; return isBack ? middle > 0 : middle < 0; };
  const index = boxes.filter(isBefore).length, last = boxes[index - 1], next = boxes[index];
  const edge = (box: Rect, end: boolean): number => (end !== isBack ? (isAcross ? box.x + box.width : box.y + box.height) + half : (isAcross ? box.x : box.y) - half);
  const at = last ? edge(last, true) : next ? edge(next, false) : isAcross ? (isBack ? room.x + room.width - half : room.x + half) : isBack ? room.y + room.height - half : room.y + half;
  return { index, bar: isAcross ? [[at, room.y], [at, room.y + room.height]] : [[room.x, at], [room.x + room.width, at]] };
}

// If both a container and its contents are selected, the contents stay in
// that container. Walking each selection once avoids comparing every pair.
function independent(views: SheetView[]): SheetView[] {
  if (views.length < 2) return views;
  const inside = new Set<SheetView>();
  for (const view of views) if (membersOf(view).length || calloutsOf(view).length) {
    for (const child of alongWith([view])) inside.add(child);
  }
  return views.filter((view) => !inside.has(view));
}

// What a drag does when it ends: the shapes go there, and into the container that they are dropped in, or out of the one that
// they are taken from.
export const dropShapes: Command<[by: readonly [dx: number, dy: number], at?: readonly [x: number, y: number]]> = (drawing, selection, by, at) => {
  const place = dropPlace(drawing, selection, by, at), picked = pickedIn(drawing, selection).filter((one) => goesIn(one) && one.path.length === 4), page = picked[0]?.path.slice(0, 2), draft = new Draft(drawing);
  draft.add(moveShapes(drawing, selection, by).ops);
  // Within where they are already, only a place in a row can be another one
  const others = picked.filter(({ view }) => place?.as === 'item' || !(place ? isIn(view, place) : containersOf(view).length === 0));
  if (page && others.length) putInside(draft, page, independent(others.map(({ view }) => view)), place && { id: place.container, as: place.as, ...(place.index !== undefined && { index: place.index }) });
  return { ops: draft.ops, selection: nowAt(draft, selection) };
};
const isIn = (view: SheetView, { container }: DropPlace): boolean => containersOf(view).some(({ id }) => id === container);

function nowAt(draft: Draft<VisioDocument>, selection: ShapeSelection): ShapeSelection {
  // Only putBehind can change a selected shape's path. Cell edits and
  // updates of the page's Connects do not affect the order of shapes.
  const moves = draft.ops.filter((op) => 'move' in op);
  if (!moves.length) return selection;
  return { shapes: selection.shapes.map(({ path }) => {
    for (const move of moves) path = mapPath(path, move)!;
    return { path };
  }) };
}

// Into the container that stands at a path, and there, if it is a list, before the item `index`.
export const putInto: Command<[container: Path, index?: number]> = (drawing, selection, container, index) => {
  const view = viewAt(drawing, container), page = container.slice(0, 2);
  if (!view?.shape || !isContainer(view)) throw new RangeError(`There is no container at ${container.join('/')}`);
  const inside = new Set([view, ...alongWith([view])]), picked = pickedIn(drawing, selection).filter((one) => goesIn(one) && one.path.length === 4 && one.path[1] === page[1] && !alongWith([one.view]).includes(view) && one.view !== view);
  if (isMembershipLocked(view) || !picked.length) return nothing(selection);
  const draft = new Draft(drawing), as = structureOf(view) === 'list' && picked.every((one) => !isLine(one.view) && accepts(view, one.view, 'SDList')) ? 'item' : 'member';
  // What comes from outside goes to where there is room for it
  const from = picked.filter((one) => !inside.has(one.view)), size = sizeOf(drawing, contentsAt(drawing, page)!);
  if (from.length && as === 'member') {
    const box = around(from.map((one) => boxOf(one.view, size))), room = insideOf(insideOf(boxOf(view, size), headingEdges(view, size)), evenly(marginOf(view, size))), into = (at: number, long: number, start: number, width: number): number => Math.max(start, Math.min(at, start + width - long)) - at;
    draft.add(moveShapes(drawing, { shapes: from.map(({ path }) => ({ path })) }, [into(box.x, box.width, room.x, room.width), into(box.y, box.height, room.y, room.height)]).ops);
  }
  putInside(draft, page, independent(picked.map((one) => one.view)), { id: view.id, as, ...(index !== undefined && { index }) });
  return { ops: draft.ops, selection: nowAt(draft, selection) };
};

// Out of whatever they are in. They stay where they are.
export const takeOut: Command = (drawing, selection) => {
  const picked = pickedIn(drawing, selection).filter(({ view }) => containersOf(view).some((one) => !isMembershipLocked(one))), page = picked[0]?.path.slice(0, 2);
  if (!page) return nothing(selection);
  const draft = new Draft(drawing);
  putInside(draft, page, picked.map(({ view }) => view), undefined);
  return { ops: draft.ops, selection };
};

// All that is in the selected containers.
export const selectMembers = (drawing: VisioDocument, selection: ShapeSelection): ShapeSelection => selectShapes(...pickedIn(drawing, selection).flatMap(({ path, view }) => membersOf(view).map(({ id }) => pathTo(drawing, path.slice(0, 2), id)!)));

// Takes the containers away and leaves what is in them, which is then in what these were in.
export const disbandContainers: Command = (drawing, selection) => {
  const draft = new Draft(drawing), picked = pickedIn(drawing, selection).filter(({ view, path }) => isContainer(view) && path.length === 4 && !isLocked(view, 'Delete')), freed: string[] = [], page = picked[0]?.path.slice(0, 2);
  if (!page) return nothing(selection);
  for (const { view } of picked) {
    const members = membersOf(view), outer = containersOf(view)[0], ids = new Set(idsOf([view.shape!]));
    putInside(draft, page, members, outer && { id: outer.id, as: 'member' });
    draft.remove([...page, 'shapes'], pathTo(draft.document, page, view.id)!.at(-1) as number);
    letGo(draft, page, ids);
    freed.push(...members.map(({ id }) => id));
  }
  return { ops: draft.ops, selection: selectShapes(...freed.map((id) => pathTo(draft.document, page, id)!)) };
};

// ---- how it is ----

export interface ContainerProps {
  readonly size?: ContainerSize;
  readonly margin?: number;                // points on paper
  readonly locked?: boolean;               // nothing can be put in or taken out
  readonly direction?: ListDirection;      // from here on of lists
  readonly spacing?: number;
  readonly align?: 0 | 1 | 2;              // at the top or left, in the middle, at the other side
}

export function containerProps(view: SheetView): ContainerProps & { readonly structure: 'container' | 'list'; readonly count: number } | undefined {
  const structure = structureOf(view), page = sizeOf(view.page.common.drawing, view.page.contents);
  if (structure !== 'container' && structure !== 'list') return undefined;
  return { structure, count: membersOf(view).length, size: sizeModeOf(view), margin: marginOf(view, page), locked: isMembershipLocked(view), ...(structure === 'list' && { direction: directionOf(view), spacing: spacingOf(view, page), align: alignOf(view) }) };
}

const propRows = ({ size, margin, locked, direction, spacing, align }: ContainerProps, scale: number): Readonly<Record<string, Cell>> => ({
  ...(size && { msvSDContainerResize: plain(SIZES.indexOf(size)) }), ...(margin !== undefined && { msvSDContainerMargin: plain(margin / scale, 'IN') }), ...(locked !== undefined && { msvSDContainerLocked: plain(locked ? 1 : 0, 'BOOL') }),
  ...(direction && { msvSDListDirection: plain(DIRECTIONS.indexOf(direction)) }), ...(spacing !== undefined && { msvSDListSpacing: plain(spacing / scale, 'IN') }), ...(align !== undefined && { msvSDListAlignment: plain(align) }),
});

export const setContainer: Command<[props: ContainerProps]> = (drawing, selection, props) => {
  const draft = new Draft(drawing);
  for (const { path, view } of pickedIn(drawing, selection)) if (isContainer(view)) for (const [row, cell] of Object.entries(propRows(props, sizeOf(drawing, view.page.contents).scale))) putCell(draft, path, userCell(row), cell);
  return { ops: draft.ops, selection };
};

// As large as what is in it, once.
export const fitContainers: Command = (drawing, selection) => {
  const draft = new Draft(drawing);
  for (const { path, view } of pickedIn(drawing, selection)) {
    const page = sizeOf(drawing, view.page.contents), inside = membersOf(view).filter((one) => !isLine(one) || !holdOf(one, 'Begin') && !holdOf(one, 'End'));
    if (!isContainer(view) || !inside.length) continue;
    const { left, top, right, bottom } = headingEdges(view, page), margin = marginOf(view, page);
    setFrame(draft, path, outsideOf(around(inside.map((one) => boxOf(one, page))), { left: left + margin, top: top + margin, right: right + margin, bottom: bottom + margin }));
  }
  return { ops: draft.ops, selection };
};

// The shape whose text is the heading of a container: a part of it, or the container itself.
export function headingAt(drawing: VisioDocument, path: Path): Path {
  const view = viewAt(drawing, path), heading = view && headingsOf(view)[0];
  return heading && pathTo(drawing, path.slice(0, 2), heading.id) || path;
}

// ---- new ones ----

export interface NewContainer extends ContainerProps {
  readonly list?: boolean;                 // its items are kept in a row
  readonly title?: string;
  readonly heading?: 'top' | 'left' | 'none'; // default 'top'
  readonly look?: ShapeLook;
  readonly headingLook?: ShapeLook;
}

const HEADING = 18, MARGIN = 9;            // points
const LOOK: ShapeLook = { fill: { type: 'none' }, line: { fill: { type: 'solid', color: { rgb: '7F7F7F' } }, width: 0.75 } }, HEADING_LOOK: ShapeLook = { fill: { type: 'solid', color: { rgb: 'E7E6E6' } }, line: { fill: { type: 'solid', color: { rgb: '7F7F7F' } }, width: 0.75 } };
const guarded = (formula: string): Cell => ({ value: 0, formula: `GUARD(${formula})` });
const texts = (all: Readonly<Record<string, string>>): Readonly<Record<string, Cell>> => Object.fromEntries(Object.entries(all).map(([row, value]) => [row, { value, unit: 'STR' }]));
const rowsFrom = (all: Readonly<Record<string, Cell>>): Record<string, Row> => { const rows: Record<string, Row> = {}; for (const [row, cell] of Object.entries(all)) setEntry(rows, row, { cells: { Value: cell } }); return rows; };

// Part of the group that the container `id` is, as Visio's own are.
function headingShape(id: string, own: string, side: 'top' | 'left', title: string, styleOf: (id: string) => string): VisioShape {
  const shape = newShape(own, { x: 0, y: 0, width: HEADING, height: HEADING, text: title }, styleOf), isTop = side === 'top', thick = `MAX(${HEADING / 72},TEXTHEIGHT(TheText,${isTop ? 'Width' : 'Height'}))`, high: Cell = { ...guarded(thick), value: HEADING / 72 }; // as it is until the text is measured
  return {
    ...shape, name: `Heading.${own}`, cells: {
      ...shape.cells, ObjType: { value: 4 }, LockMoveX: { value: 1 }, LockMoveY: { value: 1 }, LockDelete: { value: 1 }, LockRotate: { value: 1 }, LockCalcWH: { value: 1 }, TopMargin: plain(2 / 72, 'PT'), BottomMargin: plain(2 / 72, 'PT'),
      Width: isTop ? guarded(`Sheet.${id}!Width`) : high, Height: isTop ? high : guarded(`Sheet.${id}!Height`), PinX: guarded(isTop ? `Sheet.${id}!Width*0.5` : 'LocPinX'), PinY: guarded(isTop ? `Sheet.${id}!Height-LocPinY` : `Sheet.${id}!Height*0.5`),
      ...(!isTop && {
        TxtPinX: { value: 0, formula: 'Width*0.5' }, TxtPinY: { value: 0, formula: 'Height*0.5' }, TxtWidth: { value: 0, formula: 'Height*1' }, TxtHeight: { value: 0, formula: 'Width*1' }, TxtLocPinX: { value: 0, formula: 'TxtWidth*0.5' }, TxtLocPinY: { value: 0, formula: 'TxtHeight*0.5' }, TxtAngle: { value: Math.PI / 2, unit: 'DEG' },
      }),
    },
    sections: { ...shape.sections, Connection: { rows: {} }, Character: { rows: { 0: { cells: { Size: plain(10 / 72, 'PT'), Color: { value: '#404040' } } } } }, User: { rows: rowsFrom(texts({ msvStructureType: 'Heading', msvSDContainerHeadingEdge: isTop ? 'Bottom' : 'Right' })) } },
  };
}

// Puts a container on the page, behind everything else, and gives where it stands. Its number is `id`, that of its heading one more.
function putContainer(draft: Draft<VisioDocument>, page: Path, id: string, box: Rect, { list = false, title = '', heading = 'top', look = LOOK, headingLook = HEADING_LOOK, ...props }: NewContainer, more: Readonly<Record<string, string>> = {}): Path {
  const styleOf = stylesIn(draft), { scale } = sizeOf(draft.document, contentsAt(draft.document, page)!), shape = newShape(id, { ...box }, styleOf), { Geometry1: outline, ...sections } = shape.sections, path = [...page, 'shapes', 0];
  const user = rowsFrom({
    ...texts({ msvStructureType: list ? 'List' : 'Container', msvSDContainerExcludedCategories: 'DoNotContain', ...more }),
    ...propRows({ size: list ? 'fixed' : 'grow', margin: MARGIN, locked: false, ...(list && { direction: 'down', spacing: MARGIN, align: 0 }), ...props }, scale),
  });
  draft.insert([...page, 'shapes'], 0, [{
    ...shape, type: 'group', name: `${list ? 'List' : 'Container'}.${id}`,
    cells: { ...shape.cells, ...activeLayerCells(draft.document, page), ...Object.fromEntries(Object.entries({ ObjType: 1, ShapePlaceStyle: 15, DisplayLevel: -25000, DontMoveChildren: 1, IsTextEditTarget: 0, LockCalcWH: 1, DisplayMode: 1 }).map(([name, value]) => [name, { value }])) },
    sections: { ...sections, Geometry1: { ...outline!, cells: { ...outline!.cells, NoQuickDrag: { value: 1 } } }, User: { rows: user } }, // a click inside is none on it
    shapes: heading === 'none' ? [] : [headingShape(id, String(Number(id) + 1), heading, title, styleOf)],
  }]);
  if (heading === 'none') draft.set([...path, 'type'], 'shape');
  setFrame(draft, path, box);
  putLook(draft, path, viewAt(draft.document, path)!, look);
  if (heading !== 'none') { const inner = [...path, 'shapes', 0]; putLook(draft, inner, viewAt(draft.document, inner)!, headingLook); }
  return path;
}

const needPage = (drawing: VisioDocument, page: Path) => { const contents = contentsAt(drawing, page); if (!contents) throw new RangeError(`There is no page at ${page.join('/')}`); return contents; };
const madeOf = (draft: Draft<VisioDocument>, page: Path, ids: readonly string[]): Made => ({ ops: draft.ops, selection: selectShapes(...ids.map((id) => pathTo(draft.document, page, id)!)), ids });
const edgesFor = (heading: NewContainer['heading'] = 'top', margin = MARGIN): Edges => ({ left: margin + (heading === 'left' ? HEADING : 0), top: margin + (heading === 'top' ? HEADING : 0), right: margin, bottom: margin });

// An empty one.
export function insertContainer(drawing: VisioDocument, page: Path, box: Rect, options: NewContainer = {}): Made {
  const id = newId(needPage(drawing, page)), draft = new Draft(drawing);
  putContainer(draft, page, id, box, options);
  return madeOf(draft, page, [id]);
}

// Around the selected shapes. It is then in what they were in.
export function makeContainer(drawing: VisioDocument, selection: ShapeSelection, options: NewContainer = {}): Made {
  const all = pickedIn(drawing, selection).filter(({ path }) => path.length === 4), page = all[0]?.path.slice(0, 2), picked = all.filter(({ path }) => path[1] === page?.[1]);
  if (!page) return { ...nothing(selection), ids: [] };
  const contents = needPage(drawing, page), size = sizeOf(drawing, contents), members = independent(picked.map(({ view }) => view).filter((view) => structureOf(view) !== 'callout'));
  if (!members.length || members.some((view) => containersOf(view).some(isMembershipLocked))) return { ...nothing(selection), ids: [] };
  const id = newId(contents), draft = new Draft(drawing), outer = containersOf(members[0]!)[0], isItem = outer && listOf(members[0]!) === outer;
  const boxes = members.map((view) => boxOf(view, size));
  putContainer(draft, page, id, outsideOf(around(boxes), edgesFor(options.heading, options.margin)), options);
  const axis = options.direction === 'right' || options.direction === 'left' ? 'x' : 'y';
  const sorted = options.list ? members.map((view, i) => ({ view, position: boxes[i]![axis] })).sort((a, b) => a.position - b.position).map(({ view }) => view) : members;
  const isAll = options.list && sorted.every((view) => !isLine(view));
  let index: number | undefined;
  if (isItem) {
    const moving = new Set(members);
    index = 0;
    for (const item of itemsOf(outer)) {
      if (item === members[0]) break;
      if (!moving.has(item)) index++;
    }
  }
  putInside(draft, page, options.list && ['left', 'up'].includes(options.direction ?? '') ? sorted.reverse() : sorted, { id, as: isAll ? 'item' : 'member' });
  const made = pageSheets(draft.document, contentsAt(draft.document, page)!).get(id)!;
  if (outer) putInside(draft, page, [made], { id: outer.id, as: isItem && accepts(outer, made, 'SDList') ? 'item' : 'member', ...(index !== undefined && { index }) });
  return madeOf(draft, page, [id]);
}

// ---- lists and lanes ----

// Another item for a list, like the one beside it but empty.
export function insertItem(drawing: VisioDocument, list: Path, index: number, { title = '' }: { readonly title?: string } = {}): Made {
  const view = viewAt(drawing, list), page = list.slice(0, 2), items = view ? itemsOf(view) : [], like = (items[index - 1] ?? items[index])?.shape;
  if (!view || !like || isMembershipLocked(view)) return { ...nothing({ shapes: [] }), ids: [] };
  const draft = new Draft(drawing), contents = needPage(drawing, page), first = Number(newId(contents)), ids = new Map(idsOf([like]).map((id, i) => [id, String(first + i)])), copy = renumbered(like, ids, true);
  const anew = (shape: VisioShape): VisioShape => { const { uniqueId: _, text, shapes, ...rest } = shape; return { ...rest, ...(text && { text: { blocks: [{ type: 'paragraph', props: {}, content: title ? [{ text: title, props: {} }] : [] }] } }), ...(shapes && { shapes: shapes.map(anew) }) } as VisioShape; };
  const own = { ...anew(copy), cells: { ...copy.cells, Relationships: related(new Map()) } }, at = contents.shapes.indexOf(like) + 1;
  draft.insert([...page, 'shapes'], at, [own]);
  putInside(draft, page, [viewAt(draft.document, [...page, 'shapes', at])!], { id: view.id, as: 'item', index });
  return madeOf(draft, page, [own.id]);
}

export interface NewLanes {
  readonly lanes: readonly string[];       // what stands at the beginning of each
  readonly title?: string;                 // above all of them
  readonly direction?: 'across' | 'down';  // which way they go. Default 'across', one below another
}

// Lanes for who does what in a flowchart: containers in a list. All are as long as the list is, and each as wide as it likes.
export function insertLanes(drawing: VisioDocument, page: Path, box: Rect, { lanes, title, direction = 'across' }: NewLanes): Made {
  const contents = needPage(drawing, page), first = Number(newId(contents)), draft = new Draft(drawing), isAcross = direction === 'across', id = String(first), top = title === undefined ? 0 : HEADING, count = Math.max(1, lanes.length);
  putContainer(draft, page, id, box, { list: true, heading: title === undefined ? 'none' : 'top', title: title ?? '', margin: 0, spacing: 0, direction: isAcross ? 'down' : 'right' }, { msvSDListRequiredCategories: 'Swimlane', msvSDContainerRequiredCategories: 'Swimlane', msvShapeCategories: 'DoNotContain' });
  const ids = lanes.map((_, i) => String(first + 2 + 2 * i)), wide = isAcross ? box.width : box.width / count, high = isAcross ? (box.height - top) / count : box.height - top;
  for (const [i, lane] of lanes.entries()) {
    const own = ids[i]!;
    putContainer(draft, page, own, { x: box.x + (isAcross ? 0 : i * wide), y: box.y + top + (isAcross ? i * high : 0), width: wide, height: high }, { heading: isAcross ? 'left' : 'top', title: lane, size: 'grow' }, { msvShapeCategories: 'Swimlane;DoNotContain' });
    const path = pathTo(draft.document, page, own)!, name = isAcross ? 'Width' : 'Height', { value } = draft.get<Cell>([...path, 'cells', name])!;
    putCell(draft, path, placeOf(name), { value: value!, formula: `GUARD(Sheet.${id}!${name}${!isAcross && top ? `-Sheet.${first + 1}!Height` : ''})` });
  }
  // They stand in front of the list, in the order of the page
  const sheets = pageSheets(draft.document, contentsAt(draft.document, page)!);
  putInside(draft, page, ids.map((one) => sheets.get(one)!), { id, as: 'item' });
  return madeOf(draft, page, [id]);
}
