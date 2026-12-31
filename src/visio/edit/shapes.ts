// The shapes of a page: new ones, copies of masters, lines between them, taking them out, their order, and groups.
import type { Edit, Path } from '../../core/document/op.ts';
import { around } from '../../core/drawing/edit/arrange.ts';
import { Draft } from '../../core/drawing/edit/draft.ts';
import { addMedia, sizeOf as naturalSize } from '../../core/drawing/edit/media.ts';
import type { Reorder } from '../../core/drawing/edit/lists.ts';
import type { Media } from '../../core/document/document.ts';
import type { Presets } from '../../core/drawing/geometry/presets.ts';
import type { Frame } from '../../core/drawing/model.ts';
import { blankDrawing } from '../blank.ts';
import { boardRounding, boardRoute, isBoard } from '../board.ts';
import { placeOf } from '../formula/parse.ts';
import { sizeOf } from '../resolve/pages.ts';
import type { Master, VisioDocument, VisioPage, VisioShape } from '../model.ts';
import { outlinesOf } from '../resolve/geometry.ts';
import { pageSheets, type SheetView } from '../resolve/sheets.ts';
import { characterCells, characterProps } from '../resolve/text.ts';
import { activeLayerCells, Carrier, onLayers } from './carry.ts';
import { contentsAt, isGuarded, isLocked, newId, nothing, pickedIn, putCell, rounded, selectShapes, viewAt, type Command, type Picked, type ShapeSelection } from './context.ts';
import { standalone } from './detach.ts';
import { endsOf, frameOf, isLine, setEnd, setFrame, setFrames } from './frames.ts';
import { hold, holdOf, type End, type EndPlace, type Hold } from './glue.ts';
import { putLook } from './look.ts';
import { newLine, newShape, type NewLine, type NewShape } from './make.ts';
import { setByHand } from './redirect.ts';
import { idsOf, letGo } from './refs.ts';
import { leaving, passOn, withContents } from './structure.ts';

export type { EndPlace, NewLine, NewShape, Reorder };
export type Made = Edit<ShapeSelection> & { readonly ids: readonly string[] };

// ---- new ones ----

const add = (draft: Draft<VisioDocument>, page: Path, shape: VisioShape): Path => {
  const list = [...page, 'shapes'], at = draft.get<readonly VisioShape[]>(list)!.length;
  draft.insert(list, at, [shape]);
  return [...list, at];
};
// Styles go by their names. One that the drawing does not have yet comes with the first shape that has it.
const NEW = blankDrawing();
export const stylesIn = (draft: Draft<VisioDocument>): ((id: string) => string) => { const carrier = new Carrier(draft, NEW); return (id) => carrier.style(id); };
const made = (draft: Draft<VisioDocument>, paths: readonly Path[]): Made => ({ ops: draft.ops, selection: selectShapes(...paths), ids: paths.map((path) => draft.get<VisioShape>(path)!.id) });
const needPage = (drawing: VisioDocument, page: Path): void => { if (!contentsAt(drawing, page)) throw new RangeError(`There is no page at ${page.join('/')}`); };

// `page` is where it stands: ['pages', 0].
export function insertShapes(drawing: VisioDocument, page: Path, shapes: readonly (NewShape | NewLine)[], { presets }: { readonly presets?: Presets } = {}): Made {
  needPage(drawing, page);
  const draft = new Draft(drawing), styles = stylesIn(draft), contents = contentsAt(drawing, page)!, list = [...page, 'shapes'], first = Number(newId(contents)), start = contents.shapes.length;
  const board = isBoard(contents) ? contents.board : undefined, layers = activeLayerCells(drawing, page);
  const all = shapes.map((one, i) => {
    const id = String(first + i);
    const shape = board ? onBoard(board, id, one, styles, presets)
      : 'from' in one ? newLine(id, one, styles) : newShape(id, one, styles, presets);
    return layers['LayerMember'] ? { ...shape, cells: { ...shape.cells, ...layers } } : shape;
  });
  draft.insert(list, start, all);
  // Where they stand is said to all at once: each time the page is asked, all of it is looked at
  setFrames(draft, shapes.flatMap((one, i) => { if ('from' in one) return []; const { x, y, width, height, rotation } = one; return [{ path: [...list, start + i], frame: { x, y, width, height, ...(rotation !== undefined && { rotation }) } }]; }));
  const { document } = draft;
  for (const [i, one] of shapes.entries()) {
    const path = [...list, start + i], view = viewAt(document, path)!;
    if ('from' in one) for (const [end, to] of [['Begin', one.from], ['End', one.to]] as const) { setEnd(draft, path, end, isPlace(to) ? to : middleOf(document, page, to), view); if (!isPlace(to)) hold(draft, path, end, to, view.page); }
    if (one.look) putLook(draft, path, view, one.look);
    if ('letters' in one && one.letters) for (const [name, cell] of Object.entries(characterCells(one.letters, characterProps(view)))) putCell(draft, path, placeOf(name, 'Character', '0'), cell);
  }
  return made(draft, shapes.map((_, i) => [...list, start + i]));
}

const isPlace = (end: EndPlace): end is readonly [number, number] => Array.isArray(end);

// A board has separate defaults for ordinary lines and arrows. Keep an
// explicit route, exact path, text box or radius supplied by the caller.
function onBoard(board: NonNullable<VisioPage['board']>, id: string, one: NewShape | NewLine, styles: (id: string) => string, presets?: Presets): VisioShape {
  if ('from' in one) {
    const arrow = one.look?.ends?.begin || one.look?.ends?.end || one.text || !isPlace(one.from) || !isPlace(one.to);
    const route = one.route ?? (arrow ? boardRoute(board.arrowType) : undefined);
    const shape = newLine(id, route && route !== one.route ? { ...one, route } : one, styles);
    const curved = one.look?.rounding === undefined ? board.roundness === 'round' : one.look.rounding > 0;
    if (route || arrow || !curved) return shape;
    return { ...shape, cells: { ...shape.cells, ConLineRouteExt: { value: 2 } } };
  }
  const shape = newShape(id, one, styles, presets), outline = one.outline ?? 'rect';
  if (board.roundness !== 'round' || one.path || one.look?.rounding !== undefined || (outline !== 'rect' && outline !== 'diamond' && outline !== 'ellipse')) return shape;
  const corner = boardRounding(outline === 'rect' ? 'adaptive' : outline === 'diamond' ? 'diamond' : 'proportional', one.width / 72, one.height / 72);
  return { ...shape, cells: { ...shape.cells, Rounding: corner } };
}

// A line that finds its way from one shape to another, or to a place.
export const connectShapes = (drawing: VisioDocument, page: Path, from: EndPlace, to: EndPlace, look: Omit<NewLine, 'from' | 'to'> = {}): Made => insertShapes(drawing, page, [{ route: 'corners', ...look, from, to }]);

function middleOf(drawing: VisioDocument, page: Path, { shape }: Hold): readonly [number, number] {
  const contents = contentsAt(drawing, page)!, view = pageSheets(drawing, contents).get(shape);
  if (!view) throw new RangeError(`There is no shape ${shape} on the page`);
  const { x, y, width, height } = frameOf(view, sizeOf(drawing, contents));
  return [x + width / 2, y + height / 2];
}

// Drags one end of a line to a shape, or to a place.
export function moveEnd(drawing: VisioDocument, path: Path, end: End, to: EndPlace): Edit<ShapeSelection> {
  const view = viewAt(drawing, path), selection = selectShapes(path);
  if (!view?.shape || !isLine(view) || isLocked(view, end)) return nothing(selection);
  const draft = new Draft(drawing);
  if (isPlace(to)) {
    if (holdOf(view, end)) hold(draft, path, end, undefined);
    setEnd(draft, path, end, to, view, true);
  } else { middleOf(drawing, path.slice(0, 2), to); hold(draft, path, end, to); }
  return { ops: draft.ops, selection };
}

// As large as it is meant to be, or as fits into the frame.
export function insertPicture(drawing: VisioDocument, page: Path, media: Media, room: Frame): Made {
  needPage(drawing, page);
  const draft = new Draft(drawing), natural = naturalSize(media) ?? { width: room.width, height: room.height }, share = Math.min(1, room.width / natural.width, room.height / natural.height), width = natural.width * share, height = natural.height * share;
  const id = newId(contentsAt(drawing, page)!), { sections: _, ...shape } = newShape(id, { ...room, width, height }, stylesIn(draft)), kind = /\/(?:x-)?(\w+)/.exec(media.type)?.[1]?.toUpperCase() ?? 'PNG';
  const path = add(draft, page, {
    ...shape, type: 'picture', sections: {}, cells: { ...shape.cells, ...activeLayerCells(drawing, page), LinePattern: { value: 0 }, FillPattern: { value: 0 }, LockAspect: { value: 1 }, ImgOffsetX: { value: 0 }, ImgOffsetY: { value: 0 }, ImgWidth: { value: 0, formula: 'Width*1' }, ImgHeight: { value: 0, formula: 'Height*1' } },
    image: { media: addMedia(draft, media), attributes: /EMF|WMF/.test(kind) ? { ForeignType: 'EnhMetaFile', ...(kind === 'WMF' && { ForeignType: 'MetaFile' }) } : { ForeignType: 'Bitmap', CompressionType: kind === 'JPG' ? 'JPEG' : kind } },
  });
  setFrame(draft, path, { x: room.x + (room.width - width) / 2, y: room.y + (room.height - height) / 2, width, height });
  return made(draft, [path]);
}

// ---- copies of masters ----

// A copy names the shapes of its master, so that each of them can be told something of its own.
function copyOf(master: Master, id: string, next: () => string): VisioShape {
  const one = master.shapes.length === 1 ? master.shapes[0]! : undefined, name = `${master.universalName ?? master.name}.${id}`;
  const part = (shape: VisioShape): VisioShape => ({ id: next(), type: shape.type, masterShape: shape.id, cells: {}, sections: {}, ...(shape.shapes && { shapes: shape.shapes.filter(({ deleted }) => !deleted).map(part) }) });
  const shapes = (one ? one.shapes : master.shapes)?.filter(({ deleted }) => !deleted).map(part);
  return { id, type: one?.type ?? 'group', name, master: master.id, cells: {}, sections: {}, ...(shapes && { shapes }) };
}

export interface FromStencil {
  readonly master: string;                 // its id
  readonly in?: VisioDocument;             // the stencil. Absent: the drawing itself
  readonly at: readonly [x: number, y: number]; // where its middle goes
  readonly width?: number;                 // absent: as the master is
  readonly height?: number;
}

export function dropMasters(drawing: VisioDocument, page: Path, masters: readonly FromStencil[]): Made {
  needPage(drawing, page);
  const draft = new Draft(drawing), carriers = new Map<VisioDocument, Carrier>();
  return made(draft, masters.map(({ master: wanted, in: stencil, at, width, height }) => {
    let carrier = stencil && carriers.get(stencil);
    if (stencil && !carrier) carriers.set(stencil, carrier = new Carrier(draft, stencil));
    const id = carrier ? carrier.master(wanted) : wanted, master = draft.document.masters.find((one) => one.id === id);
    if (!master?.shapes.length) throw new RangeError(`There is no master ${wanted}`);
    const contents = contentsAt(draft.document, page)!, own = newId(contents);
    let last = Number(own);
    const sheets = pageSheets(draft.document, master), member = (shape: VisioShape): string => sheets.get(shape.masterShape ?? (master.shapes.length === 1 ? master.shapes[0]!.id : ''))?.string('LayerMember') ?? '';
    const [shape] = onLayers(draft, page, master, [copyOf(master, own, () => String(++last))], member), size = sizeOf(draft.document, master), paper = sizeOf(draft.document, contents), path = add(draft, page, shape!);
    if (master.shapes.length > 1) boxAround(draft, path, master, sheets.shapes.map((view) => frameOf(view, size)), size);
    const view = viewAt(draft.document, path)!, now = frameOf(view, paper), ratio = size.scale / paper.scale, enlarged = size.scale === 72 || ratio <= 1 / 8 || ratio >= 8 ? ratio : 1; // what is drawn without a scale is as large on paper anywhere, and so is what would be lost on it or cover it
    const wide = width ?? now.width * enlarged, high = height ?? now.height * enlarged;
    setFrame(draft, path, { ...now, width: wide, height: high, x: at[0] - wide / 2, y: at[1] - high / 2 });
    // Of a line that puts the ends in their places. A wall is as thick as well as it is long
    if (isLine(view) && Math.abs(high - now.height) > 1e-6 && !view.find({ cell: 'Height', key: 'Height' })?.formula) putCell(draft, path, placeOf('Height'), { value: rounded(high / paper.scale) });
    return path;
  }));
}

// A master of several shapes comes as a group of them.
function boxAround(draft: Draft<VisioDocument>, path: Path, master: Master, frames: readonly Frame[], { height, scale }: { readonly height: number; readonly scale: number }): void {
  const box = around(frames), left = box.x / scale, bottom = (height - box.y - box.height) / scale;
  const cells = { PinX: 0, PinY: 0, Width: box.width / scale, Height: box.height / scale };
  for (const [name, value] of Object.entries(cells)) putCell(draft, path, placeOf(name), { value: rounded(value) });
  for (const [name, along] of [['LocPinX', 'Width'], ['LocPinY', 'Height']] as const) putCell(draft, path, placeOf(name), { value: rounded(cells[along] / 2), formula: `${along}*0.5` });
  const { document } = draft, parts = master.shapes.flatMap((_, i) => { const at = [...path, 'shapes', i], view = viewAt(document, at); return view ? [{ path: at, view, ends: (['Begin', 'End'] as const).filter((end) => !holdOf(view, end)) }] : []; });
  for (const { path: at, view, ends } of parts) for (const [name, off] of isLine(view) ? ends.flatMap((end) => [[`${end}X`, left], [`${end}Y`, bottom]] as const) : [['PinX', left], ['PinY', bottom]] as const) putCell(draft, at, placeOf(name), { value: rounded(view.number(name) - off) });
  asParts(draft, parts);
}

// ---- taking out ----

export const deleteShapes: Command = (drawing, selection) => {
  // A container goes with what is in it, and a shape with its callouts
  const draft = new Draft(drawing), own = pickedIn(drawing, selection).filter(({ view }) => !isLocked(view, 'Delete')), picked = withContents(drawing, own).filter(({ view }) => !isLocked(view, 'Delete'));
  removePicked(draft, picked);
  return { ops: draft.ops, selection: { shapes: [] } };
};

// Removing a layer supplies its own precise list. Expanding it to include
// callouts or the contents of containers could delete shapes on other layers.
export function removePicked(draft: Draft<VisioDocument>, picked: readonly Picked[]): void {
  const pages = new Map<string, { readonly page: Path; readonly gone: Set<string> }>();
  for (const { path, shape, view } of picked.toReversed()) {
    const page = path.slice(0, 2), key = page.join('/'), { gone } = pages.get(key) ?? { gone: new Set<string>() }, list = path.slice(0, -1);
    pages.set(key, { page, gone });
    for (const id of idsOf([shape])) gone.add(id);
    // In a copy of a master it has to say that it is not there, or it would come back
    if (shape.masterShape !== undefined && view.parent?.copied) draft.set(path, { id: shape.id, type: shape.type, masterShape: shape.masterShape, deleted: true, cells: {}, sections: {} });
    else draft.remove(list, path.at(-1) as number);
    // A group that has nothing left goes as well, unless it shows something itself
    for (let around = list.slice(0, -1), one = view.parent; one?.shape && !one.copied && !draft.get<readonly unknown[]>([...around, 'shapes'])?.length; one = one.parent, around = around.slice(0, -2)) {
      if (one.text ?? outlinesOf(one, 72)[0]) { draft.set([...around, 'type'], 'shape'); draft.set([...around, 'shapes'], undefined); break; }
      draft.remove(around.slice(0, -1), around.at(-1) as number);
      gone.add(one.id);
    }
  }
  for (const { page, gone } of pages.values()) letGo(draft, page, gone);
}

// ---- order ----

// A shape moved outside its DisplayLevel band takes Visio's reserved
// value. A guarded level can move among peers, but cannot leave its band.
const FREE_LEVEL = -32768;
export const reorderShapes: Command<[to: Reorder]> = (drawing, selection, to) => {
  const draft = new Draft(drawing), up = to === 'front' || to === 'forward', end = to === 'front' || to === 'back', step = up ? 1 : -1;
  const lists = Map.groupBy(pickedIn(drawing, selection).filter(({ view }) => !isLocked(view, 'Select')), ({ path }) => path.slice(0, -1).join('/'));
  const moves: { list: Path; from: number; target: number }[] = [];
  for (const picked of lists.values()) {
    const list = picked[0]!.path.slice(0, -1), shapes = draft.get<readonly VisioShape[]>(list)!;
    let limit = up ? shapes.length - 1 : 0, next = limit;
    const crossed = new Set<number>();
    // Start at the destination end. Adjacent selected shapes pass the same
    // neighbors, so inspect each unselected shape at most once.
    for (const { path, view } of up ? picked.reverse() : picked) {
      const from = Number(path.at(-1));
      if (!Number.isInteger(from) || from < 0 || from >= shapes.length) continue;
      if (!end && next !== from) { next = from + step; crossed.clear(); }
      for (; next !== from; next -= step) {
        const level = view.page.get(shapes[next]!.id)?.number('DisplayLevel');
        if (level !== undefined && level !== FREE_LEVEL) crossed.add(level);
      }
      next -= step;
      const target = end || limit === from ? limit : from + step;
      if (from !== target) {
        const level = view.number('DisplayLevel');
        if (level !== FREE_LEVEL && crossed.size && (crossed.size > 1 || !crossed.has(level))) {
          if (isGuarded(view, 'DisplayLevel') || !setByHand(draft, path, view, 'DisplayLevel', { value: FREE_LEVEL })) {
            limit = from - step;
            crossed.clear();
            continue;
          }
        }
        moves.push({ list, from, target });
      }
      limit -= step;
    }
  }
  // Write any redirected cells before paths move. Reorder the children
  // of groups before a sibling of the group can change its path.
  for (const { list, from, target } of moves.sort((a, b) => b.list.length - a.list.length)) draft.move(list, from, 1, target);
  return { ops: draft.ops, selection: { shapes: selection.shapes.flatMap(({ path }) => { const now = draft.now(path); return now ? [{ path: now }] : []; }) } };
};

// ---- groups ----

// Where a shape is on the page, to put it there again once it is in something else.
type Whereabouts = { readonly frame: Frame } | { readonly ends: ReturnType<typeof endsOf>; readonly free: readonly End[] };
export function whereabouts(drawing: VisioDocument, view: SheetView): Whereabouts {
  const page = sizeOf(drawing, view.page.contents);
  return isLine(view) ? { ends: endsOf(view, page), free: (['Begin', 'End'] as const).filter((end) => !holdOf(view, end)) } : { frame: frameOf(view, page) };
}

export function putBack(draft: Draft<VisioDocument>, all: readonly { readonly path: Path; readonly at: Whereabouts }[]): void {
  setFrames(draft, all.flatMap(({ path, at }) => ('frame' in at ? [{ path, frame: at.frame }] : [])));
  const { document } = draft;
  for (const { path, at } of all) if ('ends' in at) { const view = viewAt(document, path)!; for (const end of at.free) setEnd(draft, path, end, at.ends[end === 'Begin' ? 0 : 1], view); }
  asParts(draft, all.map(({ path, at }) => ({ path, ends: 'ends' in at ? at.free : [] })));
}

// What stands in a group is a part of it, and goes on with it when it is made larger. Outside of one it is by itself.
const PART = /^Sheet\.\d+!(?:Width|Height)\*[-\d.e]+$/i, SIZES = [['PinX', 'Width'], ['PinY', 'Height'], ['Width', 'Width'], ['Height', 'Height']] as const;
function asParts(draft: Draft<VisioDocument>, all: readonly { readonly path: Path; readonly ends: readonly End[] }[]): void {
  const { document } = draft;
  for (const { path, ends } of all) {
    const view = viewAt(document, path)!, { parent } = view;
    for (const [name, along] of isLine(view) ? ends.flatMap((end) => [[`${end}X`, 'Width'], [`${end}Y`, 'Height']] as const) : SIZES) {
      const size = parent?.number(along) ?? 0, value = view.number(name), { formula, own } = view.find(placeOf(name)) ?? {}, isPart = PART.test(formula ?? '');
      if (!parent && own && isPart) putCell(draft, path, placeOf(name), { value: rounded(value) });
      if (parent && size && (formula === undefined || isPart)) putCell(draft, path, placeOf(name), { value: rounded(value), formula: `Sheet.${parent.id}!${along}*${rounded(value / size)}` });
    }
  }
}

const inOneList = (picked: readonly Picked[]): Picked[] => picked.filter(({ path }) => path.slice(0, -1).join('/') === picked[0]!.path.slice(0, -1).join('/'));

export const groupShapes: Command = (drawing, selection) => {
  const picked = inOneList(pickedIn(drawing, selection)).filter(({ shape, view }) => shape.masterShape === undefined && !isLocked(view, 'Group'));
  if (picked.length < 2) return nothing(selection);
  const draft = new Draft(drawing), list = picked[0]!.path.slice(0, -1), page = picked[0]!.path.slice(0, 2), contents = contentsAt(drawing, page)!, size = sizeOf(drawing, contents), places = picked.map(({ view }) => whereabouts(drawing, view));
  const box = around(picked.map(({ view }) => frameOf(view, size))), indexes = picked.map(({ path }) => path.at(-1) as number), at = indexes.at(-1)! - picked.length + 1, id = newId(contents), { cells, lineStyle, fillStyle, textStyle } = newShape(id, { ...box }, stylesIn(draft));
  const gone = new Set(picked.map(({ shape }) => shape.id));
  const styles = { ...(lineStyle && { lineStyle }), ...(fillStyle && { fillStyle }), ...(textStyle && { textStyle }) };
  for (const index of indexes.toReversed()) draft.remove(list, index);
  draft.insert(list, at, [{ id, type: 'group', ...styles, cells, sections: {}, shapes: picked.map(({ shape }) => leaving(shape, gone)) }]);
  const path = [...list, at];
  setFrame(draft, path, box);
  putBack(draft, places.map((at, i) => ({ path: [...path, 'shapes', i], at })));
  passOn(draft, page, picked.map(({ shape }) => shape), [id]);
  return { ops: draft.ops, selection: selectShapes(path) };
};

export const ungroupShapes: Command = (drawing, selection) => {
  const draft = new Draft(drawing), freed: { readonly path: Path; readonly count: number }[] = [];
  for (const { path, shape, view } of pickedIn(drawing, selection).reverse()) {
    if (view.type !== 'group' || shape.masterShape !== undefined || !view.shapes.length) { freed.unshift({ path, count: 1 }); continue; }
    const page = path.slice(0, 2), list = path.slice(0, -1), index = path.at(-1) as number, places = view.shapes.map((one) => whereabouts(drawing, one));
    let last = Number(newId(contentsAt(draft.document, page)!)) - 1;
    const ids = new Map<SheetView, string>(), idOf = (one: SheetView): string => { const known = ids.get(one) ?? (one.id.includes('.') ? String(++last) : one.id); ids.set(one, known); return known; };
    const whole = view.copied ? standalone(view, idOf) : shape, { shapes: inner = [], ...rest } = whole, isSeen = outlinesOf(view, 72).length > 0 || view.text !== undefined;
    // What the group itself shows stays behind them
    draft.remove(list, index);
    draft.insert(list, index, [...(isSeen ? [{ ...rest, type: 'shape' as const }] : []), ...inner]);
    const first = index + (isSeen ? 1 : 0);
    putBack(draft, places.map((at, i) => ({ path: [...list, first + i], at })));
    passOn(draft, page, [shape], inner.map(({ id }) => id));
    if (!isSeen) letGo(draft, page, new Set([shape.id]));
    const more = inner.length + first - index - 1;
    for (const [i, one] of freed.entries()) if (one.path.slice(0, -1).join('/') === list.join('/')) freed[i] = { ...one, path: [...list, (one.path.at(-1) as number) + more] };
    freed.unshift({ path: [...list, first], count: inner.length });
  }
  return { ops: draft.ops, selection: selectShapes(...freed.flatMap(({ path, count }) => Array.from({ length: count }, (_, i) => [...path.slice(0, -1), (path.at(-1) as number) + i]))) };
};

