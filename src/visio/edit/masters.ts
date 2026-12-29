// The masters of a drawing, which Visio shows as its own stencil: new ones made of shapes, and stencils to take elsewhere.
import { applyAll, type Edit, type Path } from '../../core/document/op.ts';
import { Draft } from '../../core/drawing/edit/draft.ts';
import { entryOf } from '../../core/entries.ts';
import { blankDrawing } from '../blank.ts';
import type { Contents, Master, VisioDocument, VisioShape } from '../model.ts';
import { pageSheets, type SheetView } from '../resolve/sheets.ts';
import { Carrier, freeName, freshId, mastersIn } from './carry.ts';
import { copyShapes } from './clip.ts';
import { newId, nothing, plain, type ShapeSelection } from './context.ts';
import { standalone } from './detach.ts';
import { fitPage } from './pages.ts';
import { everyShape, idsOf, renumbered } from './refs.ts';
import { settled } from './settle.ts';

const guid = (): string => { const all = [...crypto.getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, '0')).join('').toUpperCase(); return `{${[all.slice(0, 8), all.slice(8, 12), all.slice(12, 16), all.slice(16, 20), all.slice(20)].join('-')}}`; };
const DATA_OF_PAGE = ['Layer', 'User', 'Property']; // the rest of a page's sections is about that page

// A master that looks like the selected shapes, which stay as they are. What they have from other masters it has by itself.
// `words`: what else it is found by.
export function makeMaster<S extends ShapeSelection>(drawing: VisioDocument, selection: S, { name = 'Master', words }: { readonly name?: string; readonly words?: string } = {}): Edit<S> & { readonly id?: string } {
  const clip = copyShapes(drawing, selection);
  if (!clip) return nothing(selection);
  const fitted = applyAll(clip, settled(clip, fitPage(clip, undefined, 0, 0)).ops), [page] = fitted.pages, sheets = pageSheets(fitted, page!);
  let last = Number(newId(page!));
  const known = new Map<SheetView, string>(), idOf = (view: SheetView): string => { const own = known.get(view) ?? (view.id.includes('.') ? String(++last) : view.id); known.set(view, own); return own; };
  const free = sheets.shapes.map((view) => { const { uniqueId: _, ...shape } = standalone(view, idOf); return shape; }), numbers = new Map(idsOf(free).map((id, i) => [id, String(i + 1)]));
  const shapes = free.map((shape) => renumbered(shape, numbers)), [first] = shapes, unique = guid(), id = freshId(drawing.masters), { cells, sections, ...sheet } = page!.sheet;
  const connects = page!.connects?.flatMap((one) => { const from = numbers.get(one.from), to = numbers.get(one.to); return from !== undefined && to !== undefined ? [{ ...one, from, to }] : []; });
  const master: Master = {
    id, name: freeName(drawing.masters, name.trim() || 'Master'), uniqueId: unique, baseId: unique, sheet: { ...sheet, cells, sections: Object.fromEntries(DATA_OF_PAGE.flatMap((kind) => { const own = entryOf(sections, kind); return own ? [[kind, own]] : []; })) },
    shapes: words === undefined || !first ? shapes : [{ ...first, cells: { ...first.cells, ShapeKeywords: plain(words, 'STR') } }, ...shapes.slice(1)], ...(connects?.length && { connects }),
  };
  const draft = new Draft(drawing);
  draft.insert(['masters'], drawing.masters.length, [master]);
  return { ops: draft.ops, selection, id };
}

const indexOf = ({ masters }: VisioDocument, id: string): number => { const index = masters.findIndex((one) => one.id === id); if (index < 0) throw new RangeError(`There is no master ${id}`); return index; };

export function renameMaster<S>(drawing: VisioDocument, selection: S, id: string, name: string): Edit<S> {
  const index = indexOf(drawing, id), { [index]: master, ...others } = drawing.masters, wanted = name.trim() && freeName(Object.values(others) as Master[], name.trim());
  if (!wanted || wanted === master!.name) return nothing(selection);
  const draft = new Draft(drawing);
  if (master!.universalName === undefined) draft.set(['masters', index, 'universalName'], master!.name);
  draft.set(['masters', index, 'name'], wanted);
  return { ops: draft.ops, selection };
}

// Copies of it that are in the drawing stay as they look, and are shapes of their own from then on.
export function deleteMasters<S>(drawing: VisioDocument, selection: S, ids: readonly string[]): Edit<S> {
  const draft = new Draft(drawing), gone = new Set(ids);
  for (const list of ['pages', 'masters'] as const) for (const [index, contents] of (drawing[list] as readonly Contents[]).entries()) if (list === 'pages' || !gone.has(contents.id)) detach(draft, [list, index], contents, gone);
  for (const index of ids.map((id) => indexOf(drawing, id)).sort((a, b) => b - a)) draft.remove(['masters'], index);
  return { ops: draft.ops, selection };
}

function detach(draft: Draft<VisioDocument>, page: Path, contents: Contents, gone: ReadonlySet<string>): void {
  const sheets = pageSheets(draft.document, contents);
  let last = Number(newId(contents));
  const ids = new Map<SheetView, string>(), idOf = (view: SheetView): string => { const own = ids.get(view) ?? (view.id.includes('.') ? String(++last) : view.id); ids.set(view, own); return own; };
  const look = (path: Path, shapes: readonly VisioShape[]): void => {
    for (const [i, shape] of shapes.entries()) {
      const own = [...path, 'shapes', i], view = sheets.get(shape.id);
      if (view && shape.master !== undefined && gone.has(shape.master)) draft.set(own, standalone(view, idOf));
      else if (shape.shapes) look(own, shape.shapes);
    }
  };
  look(page, contents.shapes);
}

// Masters as a drawing by themselves, with all that they need: written as vssx it is a stencil for any program that knows these.
export function stencilOf(drawing: VisioDocument, ids: readonly string[] = drawing.masters.map(({ id }) => id), title?: string): VisioDocument {
  const chosen = ids.map((id) => drawing.masters[indexOf(drawing, id)]!), { colors, themeParts } = drawing;
  const draft = new Draft<VisioDocument>({ ...blankDrawing(), ...(colors && { colors }), ...(themeParts && { themeParts }), ...(title !== undefined && { properties: { title } }) }), carrier = new Carrier(draft, drawing);
  for (const { id } of [...mastersIn(drawing, chosen.flatMap(({ shapes }) => shapes)), ...chosen]) carrier.master(id);
  return draft.document;
}

// Which masters shapes of the drawing are copies of: the others can go without anybody noticing.
export function mastersInUse(drawing: VisioDocument): ReadonlySet<string> {
  const used = new Set(drawing.pages.flatMap(({ shapes }) => [...everyShape(shapes)].flatMap(({ master }) => master ?? [])));
  return new Set(mastersIn(drawing, drawing.pages.flatMap(({ shapes }) => shapes)).map(({ id }) => id).concat([...used]));
}
