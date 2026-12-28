// The pages of a drawing: new ones, their order, their size and scale, and which one lies behind another.
import type { Edit, Path } from '../../core/document/op.ts';
import { around } from '../../core/drawing/edit/arrange.ts';
import { Draft } from '../../core/drawing/edit/draft.ts';
import { newPage } from '../blank.ts';
import { placeOf } from '../formula/parse.ts';
import { pagesBehind, sizeOf } from '../resolve/pages.ts';
import type { VisioDocument, VisioPage, VisioShape } from '../model.ts';
import { pageSheets } from '../resolve/sheets.ts';
import { moveShapes } from './arrange.ts';
import { freshId } from './carry.ts';
import { nothing, plain, putCell, selectShapes } from './context.ts';
import { frameOf } from './frames.ts';

const need = (drawing: VisioDocument, index: number): VisioPage => { const page = drawing.pages[index]; if (!page) throw new RangeError(`There is no page ${index}`); return page; };

function freeName(pages: readonly VisioPage[], wanted: string): string {
  const taken = new Set(pages.flatMap(({ name, universalName }) => [name, universalName ?? name])), stem = wanted.replace(/-\d+$/, '');
  if (!taken.has(wanted)) return wanted;
  for (let number = 2; ; number++) if (!taken.has(`${stem}-${number}`)) return `${stem}-${number}`;
}

export interface NewPage { readonly at?: number; readonly name?: string; readonly background?: boolean; readonly width?: number; readonly height?: number } // without a size: that of the page before

export function addPage<S>(drawing: VisioDocument, selection: S, { at, name, background = false, width, height }: NewPage = {}): Edit<S> & { readonly index: number } {
  const fronts = drawing.pages.filter((page) => !page.background).length, index = at ?? (background ? drawing.pages.length : drawing.pages.findLastIndex((page) => !page.background) + 1), like = drawing.pages[Math.min(Math.max(0, index - 1), drawing.pages.length - 1)], size = like && sizeOf(drawing, like);
  const id = freshId(drawing.pages), called = freeName(drawing.pages, name ?? (background ? 'Background-1' : `Page-${fronts + 1}`)), page = newPage(id, called, width ?? size?.width, height ?? size?.height);
  // One like the page before is as large and drawn at its scale
  const { sheet } = like ?? page, own: VisioPage = like && width === undefined && height === undefined ? { ...page, sheet: { ...sheet, sections: {} } } : page;
  return { ops: [{ path: ['pages'], at: index, remove: 0, insert: [{ ...own, ...(background && { background }) }] }], selection, index };
}

// There is always one left to look at.
export function deletePages<S>(drawing: VisioDocument, selection: S, indexes: readonly number[]): Edit<S> {
  const draft = new Draft(drawing), gone = new Set(indexes.filter((index) => drawing.pages[index])), ids = new Set([...gone].map((index) => drawing.pages[index]!.id));
  if (!drawing.pages.some((page, i) => !page.background && !gone.has(i))) return nothing(selection);
  for (const index of [...gone].sort((a, b) => b - a)) draft.remove(['pages'], index);
  for (const [i, { behind }] of draft.document.pages.entries()) if (behind !== undefined && ids.has(behind)) draft.set(['pages', i, 'behind'], undefined);
  return { ops: draft.ops, selection };
}

const anonymous = ({ uniqueId: _, shapes, ...shape }: VisioShape): VisioShape => ({ ...shape, ...(shapes && { shapes: shapes.map(anonymous) }) });

export function duplicatePage<S>(drawing: VisioDocument, selection: S, index: number): Edit<S> & { readonly index: number } {
  const { universalName: _, ...page } = need(drawing, index), name = freeName(drawing.pages, page.name), copy: VisioPage = { ...page, id: freshId(drawing.pages), name, shapes: page.shapes.map(anonymous) };
  return { ops: [{ path: ['pages'], at: index + 1, remove: 0, insert: [copy] }], selection, index: index + 1 };
}

// `to` is counted without the page that is moved.
export function movePage<S>(drawing: VisioDocument, selection: S, from: number, to: number): Edit<S> {
  need(drawing, from);
  const draft = new Draft(drawing);
  draft.move(['pages'], from, 1, Math.max(0, Math.min(drawing.pages.length - 1, to)));
  return { ops: draft.ops, selection };
}

// Formulas call it by its other name, which stays.
export function renamePage<S>(drawing: VisioDocument, selection: S, index: number, name: string): Edit<S> {
  const page = need(drawing, index), others = drawing.pages.filter((one) => one !== page);
  const wanted = name.trim() && freeName(others, name.trim());
  if (!wanted || wanted === page.name) return nothing(selection);
  const draft = new Draft(drawing);
  if (page.universalName === undefined) draft.set(['pages', index, 'universalName'], page.name);
  draft.set(['pages', index, 'name'], wanted);
  return { ops: draft.ops, selection };
}

export interface PageLook {
  readonly width?: number;                 // points on paper
  readonly height?: number;
  readonly scale?: number;                 // how many times larger things are than they are drawn: 100 where a centimeter is a meter
  readonly keep?: 'top' | 'bottom';        // which edge shapes keep their distance from. Default 'top', for that is where people count from
}

export function setPageLook<S>(drawing: VisioDocument, selection: S, index: number, { width, height, scale, keep = 'top' }: PageLook): Edit<S> {
  const page = need(drawing, index), draft = new Draft(drawing), at = ['pages', index], now = sizeOf(drawing, page), next = scale === undefined ? now.scale : 72 / Math.max(1e-6, scale), put = (name: string, value: number, unit?: string): void => putCell(draft, [...at, 'sheet'], placeOf(name), plain(value, unit));
  if (scale !== undefined && Math.abs(next - now.scale) > 1e-9) { put('PageScale', 1, 'IN'); put('DrawingScale', scale, 'IN'); put('DrawingScaleType', scale === 1 ? 0 : 3); }
  if (width !== undefined || next !== now.scale) put('PageWidth', Math.max(1, width ?? now.width) / next);
  if (height !== undefined || next !== now.scale) put('PageHeight', Math.max(1, height ?? now.height) / next);
  if (width !== undefined || height !== undefined) put('DrawingSizeType', 3);
  const by = keep === 'top' && next === now.scale ? (height ?? now.height) - now.height : 0;
  if (by) draft.add(moveShapes(draft.document, everything(page, at), [0, -by]).ops);
  return { ops: draft.ops, selection };
}
const everything = (page: VisioPage, at: Path) => selectShapes(...page.shapes.map((_, i) => [...at, 'shapes', i]));

// As large as what is on it, and some room around.
export function fitPage<S>(drawing: VisioDocument, selection: S, index: number, room = 18): Edit<S> {
  const page = need(drawing, index), at = ['pages', index], size = sizeOf(drawing, page), { shapes } = pageSheets(drawing, page);
  if (!shapes.length) return nothing(selection);
  const box = around(shapes.map((view) => frameOf(view, size))), draft = new Draft(drawing), down = box.height + 2 * room - size.height;
  draft.add(setPageLook(drawing, selection, index, { width: box.width + 2 * room, height: box.height + 2 * room, keep: 'bottom' }).ops);
  draft.add(moveShapes(draft.document, everything(page, at), [room - box.x, room - box.y - down]).ops);
  return { ops: draft.ops, selection };
}

// The page that lies behind one, or none.
export function setBackground<S>(drawing: VisioDocument, selection: S, index: number, behind: string | null): Edit<S> {
  const page = need(drawing, index), draft = new Draft(drawing), other = drawing.pages.find(({ id }) => id === behind);
  if (behind !== null && (!other?.background || other === page || pagesBehind(drawing, other).includes(page))) throw new RangeError('This page cannot lie behind the other');
  draft.set(['pages', index, 'behind'], behind ?? undefined);
  return { ops: draft.ops, selection };
}

// Whether it only lies behind others. Those that it lay behind have nothing there then.
export function setIsBackground<S>(drawing: VisioDocument, selection: S, index: number, on: boolean): Edit<S> {
  const { id, background = false } = need(drawing, index), draft = new Draft(drawing);
  if (background === on || (on && drawing.pages.filter((page) => !page.background).length < 2)) return nothing(selection);
  draft.set(['pages', index, 'background'], on || undefined);
  if (!on) for (const [i, page] of drawing.pages.entries()) if (page.behind === id) draft.set(['pages', i, 'behind'], undefined);
  return { ops: draft.ops, selection };
}
