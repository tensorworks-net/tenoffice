// Shapes to take elsewhere. What is copied is a drawing of its own, with one page and all that its shapes need: as a file it
// can be pasted into any program that knows Visio's.
import type { Media } from '../../core/document/document.ts';
import type { Path } from '../../core/document/op.ts';
import { around } from '../../core/drawing/edit/arrange.ts';
import { Draft } from '../../core/drawing/edit/draft.ts';
import { entryOf, setEntry } from '../../core/entries.ts';
import { sizeOf } from '../resolve/pages.ts';
import type { VisioDocument, VisioShape } from '../model.ts';
import { pageSheets, type SheetView } from '../resolve/sheets.ts';
import { moveShapes } from './arrange.ts';
import { Carrier, mastersIn, onLayers } from './carry.ts';
import { contentsAt, newId, nothing, pickedIn, selectShapes, type Command, type ShapeSelection } from './context.ts';
import { standalone } from './detach.ts';
import { frameOf } from './frames.ts';
import { everyShape, idsOf, renumbered } from './refs.ts';
import { putBack, whereabouts, type Made } from './shapes.ts';
import { withContents } from './structure.ts';

export function copyShapes(drawing: VisioDocument, selection: ShapeSelection): VisioDocument | undefined {
  const all = pickedIn(drawing, selection), page = all[0]?.path.slice(0, 2), picked = withContents(drawing, all.filter(({ path }) => path[1] === page?.[1] && path[0] === page?.[0])), contents = page && contentsAt(drawing, page);
  if (!contents) return undefined;
  const places = picked.map(({ view }) => whereabouts(drawing, view));
  let last = Number(newId(contents));
  const ids = new Map<SheetView, string>(), idOf = (view: SheetView): string => { const known = ids.get(view) ?? (view.id.includes('.') ? String(++last) : view.id); ids.set(view, known); return known; };
  // A part of a copy of a master is nothing without the rest
  const shapes = picked.map(({ shape, view }) => (shape.masterShape === undefined ? shape : standalone(view, idOf))), there = new Set(idsOf(shapes)), same = new Map([...there].map((id) => [id, id]));
  const free = shapes.map((shape) => renumbered(shape, same)), connects = contents.connects?.filter(({ from, to }) => there.has(from) && there.has(to)), { name, sheet } = contents;
  const masters = mastersIn(drawing, free);
  const media: Record<string, Media> = {}, needed = new Set<string>();
  for (const { image } of everyShape([...free, ...masters.flatMap((master) => master.shapes)])) {
    if (image?.media !== undefined) needed.add(image.media);
    if (image?.object !== undefined) needed.add(image.object);
  }
  // A picture in the selection can itself refer to another picture.
  for (const id of needed) {
    const file = entryOf(drawing.media, id);
    if (!file) continue;
    setEntry(media, id, file);
    for (const { target, external, anchor } of file.relationships ?? []) if (!external && !anchor) needed.add(target);
  }
  const { styles, colors, themeParts, settings } = drawing;
  const draft = new Draft<VisioDocument>({
    kind: 'visio', pages: [{ id: '0', name, sheet, shapes: free.map(unglued), ...(connects?.length && { connects }) }], masters, styles, media, properties: {}, ...(colors && { colors }), ...(themeParts && { themeParts }), ...(settings && { settings }),
  });
  putBack(draft, places.flatMap((at, i) => (picked[i]!.path.length > 4 ? [{ path: ['pages', 0, 'shapes', i], at }] : [])));
  return draft.document;
}

// Ends that hold on to something that is not among the copies stay where they are.
function unglued(shape: VisioShape): VisioShape {
  const cells = { ...shape.cells };
  for (const [trigger, end] of [['BegTrigger', 'Begin'], ['EndTrigger', 'End']] as const) {
    if (!cells[trigger] || cells[trigger].formula) continue;
    delete cells[trigger];
    for (const axis of ['X', 'Y']) { const cell = entryOf(cells, end + axis); if (cell?.formula && /_WALKGLUE/i.test(cell.formula)) { const { formula: _, ...rest } = cell; setEntry(cells, end + axis, rest); } }
  }
  return { ...shape, cells, ...(shape.shapes && { shapes: shape.shapes.map(unglued) }) };
}

export interface PasteOptions {
  readonly at?: readonly [x: number, y: number]; // where the middle of them goes
  readonly by?: readonly [dx: number, dy: number]; // or how far from where they were
}

// Takes all shapes from the first page of another drawing.
export function pasteShapes(drawing: VisioDocument, page: Path, clip: VisioDocument, { at, by = [0, 0] }: PasteOptions = {}): Made {
  const contents = contentsAt(drawing, page), from = clip.pages[0];
  if (!contents) throw new RangeError(`There is no page at ${page.join('/')}`);
  if (!from?.shapes.length) return { ...nothing({ shapes: [] }), ids: [] };
  const draft = new Draft(drawing), carrier = new Carrier(draft, clip), first = Number(newId(contents)), ids = new Map(idsOf(from.shapes).map((id, i) => [id, String(first + i)])), list = [...page, 'shapes'], start = contents.shapes.length;
  const shapes = from.shapes.map((shape) => renumbered(carrier.shape(shape), ids)), sheets = pageSheets(clip, from), size = sizeOf(clip, from), back = new Map([...ids].map(([old, id]) => [id, old]));
  draft.insert(list, start, onLayers(draft, page, from, shapes, ({ id }) => sheets.get(back.get(id)!)?.string('LayerMember') ?? ''));
  const connects = (from.connects ?? []).flatMap((one) => (ids.has(one.from) && ids.has(one.to) ? [{ ...one, from: ids.get(one.from)!, to: ids.get(one.to)! }] : []));
  if (connects.length) { if (contents.connects) draft.insert([...page, 'connects'], contents.connects.length, connects); else draft.set([...page, 'connects'], connects); }
  const selection = selectShapes(...shapes.map((_, i) => [...list, start + i])), box = around(sheets.shapes.map((view) => frameOf(view, size)));
  // Pages count from their lower left corner, people from the upper left
  const down = sizeOf(drawing, contents).height - size.height, [dx, dy] = at ? [at[0] - box.x - box.width / 2, at[1] - box.y - box.height / 2 - down] : [by[0], by[1] - down];
  draft.add(moveShapes(draft.document, selection, [dx, dy]).ops);
  return { ops: draft.ops, selection, ids: shapes.map(({ id }) => id) };
}

export const duplicateShapes: Command<[by?: readonly [dx: number, dy: number]]> = (drawing, selection, by = [18, 18]) => {
  const clip = copyShapes(drawing, selection), page = pickedIn(drawing, selection)[0]?.path.slice(0, 2);
  return clip && page ? pasteShapes(drawing, page, clip, { by }) : nothing(selection);
};
