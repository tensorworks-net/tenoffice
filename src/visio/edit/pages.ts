// The pages of a drawing: new ones, their order, their size and scale, and which one lies behind another.
import type { Edit } from '../../core/document/op.ts';
import { around } from '../../core/drawing/edit/arrange.ts';
import { Draft } from '../../core/drawing/edit/draft.ts';
import { boundsOf } from '../../core/drawing/edit/transform.ts';
import { entryOf, setEntry } from '../../core/entries.ts';
import { newPage } from '../blank.ts';
import { INCH, pagesBehind, sizeOf } from '../resolve/pages.ts';
import type { Cell, VisioDocument, VisioPage, VisioShape } from '../model.ts';
import { pageSheets } from '../resolve/sheets.ts';
import { moveAll } from './arrange.ts';
import { fitBackdrop } from './backdrop.ts';
import { freeName, freshId } from './carry.ts';
import { isGuarded, nothing, plain } from './context.ts';
import { edges, paperOf, type Tile } from './paper.ts';
import { setByHand } from './redirect.ts';
import { frameOf } from './frames.ts';
import { dropComments } from './refs.ts';
import { pageReferences } from './page-refs.ts';
import { dropTargets, triggerPages } from './parts.ts';
import { changeRecordsetLinks } from './recordsets.ts';

const MOST = 72 * 1000;                    // points: larger than any paper, and something is wrong with where a shape is
const need = (drawing: VisioDocument, index: number): VisioPage => { const page = drawing.pages[index]; if (!page) throw new RangeError(`There is no page ${index}`); return page; };

export interface NewPage { readonly at?: number; readonly name?: string; readonly background?: boolean; readonly width?: number; readonly height?: number } // without a size: that of the page before

export function addPage<S>(drawing: VisioDocument, selection: S, { at, name, background = false, width, height }: NewPage = {}): Edit<S> & { readonly index: number } {
  const fronts = drawing.pages.filter((page) => !page.background).length;
  const atEnd = background ? drawing.pages.length : drawing.pages.findLastIndex((page) => !page.background) + 1;
  const index = at === undefined || !Number.isInteger(at) ? atEnd : Math.max(0, Math.min(drawing.pages.length, at));
  const like = drawing.pages[Math.max(0, index - 1)], id = freshId(drawing.pages);
  const called = freeName(drawing.pages, name?.trim() || (background ? 'Background-1' : `Page-${fronts + 1}`)), page = newPage(id, called, width, height);
  let sheet = page.sheet;
  if (like) {
    // Do not copy references to user rows or shapes absent from the new page.
    // A requested paper dimension is in points, even on a scaled floor plan.
    const { scale } = sizeOf(drawing, like), source = pageSheets(drawing, like).sheet;
    const cells: Record<string, Cell> = { ...like.sheet.cells };
    for (const key of ['PageWidth', 'PageHeight', 'DrawingScale', 'PageScale', 'DrawingScaleType']) {
      const cell = entryOf(cells, key), points = key === 'PageWidth' ? width : key === 'PageHeight' ? height : undefined;
      if (points !== undefined) setEntry(cells, key, plain(Math.max(1, points) / scale, cell?.unit));
      else if (cell?.formula) setEntry(cells, key, plain(source.number(key), cell.unit));
    }
    if (width !== undefined || height !== undefined) cells['DrawingSizeType'] = plain(3);
    const { extra, ...other } = like.sheet, kept = triggerPages(extra, () => []);
    sheet = { ...other, cells, sections: {}, ...(kept && { extra: kept }) };
  }
  const own: VisioPage = { ...page, sheet, ...(name?.trim() && { attributes: { IsCustomName: '1', IsCustomNameU: '1' } }), ...(background && { background }) };
  return { ops: [{ path: ['pages'], at: index, remove: 0, insert: [own] }], selection, index };
}

// There is always one left to look at.
export function deletePages<S>(drawing: VisioDocument, selection: S, indexes: readonly number[]): Edit<S> {
  const draft = new Draft(drawing), gone = new Set(indexes.filter((index) => drawing.pages[index])), ids = new Set([...gone].map((index) => drawing.pages[index]!.id));
  if (!gone.size || !drawing.pages.some((page, i) => !page.background && !gone.has(i))) return nothing(selection);
  pageReferences(draft, drawing, new Set([...gone].map((i) => drawing.pages[i]!)));
  for (const index of [...gone].sort((a, b) => b - a)) draft.remove(['pages'], index);
  const keep = (id: string) => ids.has(id) ? [] : [id];
  const triggers = triggerPages(draft.document.sheet?.extra, keep);
  if (triggers !== draft.document.sheet?.extra) draft.set(['sheet', 'extra'], triggers);
  for (const [i, { behind, sheet }] of draft.document.pages.entries()) {
    if (behind !== undefined && ids.has(behind)) draft.set(['pages', i, 'behind'], undefined);
    const kept = triggerPages(sheet.extra, keep);
    if (kept !== sheet.extra) draft.set(['pages', i, 'sheet', 'extra'], kept);
  }
  dropComments(draft, ({ page }) => ids.has(page));
  changeRecordsetLinks(draft, { remove: (page) => ids.has(page) });
  const top = drawing.settings?.topPage;
  if (top !== undefined && ids.has(top)) draft.set(['settings', 'topPage'], undefined);
  const remaining = draft.document.pages, front = remaining.find((page) => page.id === top) ?? remaining.find((page) => !page.background);
  dropTargets(draft, (page) => ids.has(page), front?.id);
  return { ops: draft.ops, selection };
}

const anonymous = ({ uniqueId: _, shapes, ...shape }: VisioShape): VisioShape => ({ ...shape, ...(shapes && { shapes: shapes.map(anonymous) }) });

export function duplicatePage<S>(drawing: VisioDocument, selection: S, index: number): Edit<S> & { readonly index: number } {
  const { universalName: _, ...page } = need(drawing, index), name = freeName(drawing.pages, page.name), id = freshId(drawing.pages);
  const extra = triggerPages(page.sheet.extra, (from) => [from === page.id ? id : from]);
  const copy: VisioPage = { ...page, id, name, sheet: extra ? { ...page.sheet, extra } : page.sheet, shapes: page.shapes.map(anonymous) };
  const draft = new Draft(drawing);
  draft.insert(['pages'], index + 1, [copy]);
  const targets = triggerPages(drawing.sheet?.extra, (from) => from === page.id ? [from, id] : [from]);
  if (targets !== drawing.sheet?.extra) draft.set(['sheet', 'extra'], targets);
  changeRecordsetLinks(draft, { source: page.id, copy: copy.id });
  return { ops: draft.ops, selection, index: index + 1 };
}

// `to` is counted without the page that is moved.
export function movePage<S>(drawing: VisioDocument, selection: S, from: number, to: number): Edit<S> {
  need(drawing, from);
  const draft = new Draft(drawing);
  draft.move(['pages'], from, 1, Math.max(0, Math.min(drawing.pages.length - 1, to)));
  return { ops: draft.ops, selection };
}

// The first rename of an automatically named page gives it its universal
// name too. A later local rename leaves that name, and formulas using it, alone.
export function renamePage<S>(drawing: VisioDocument, selection: S, index: number, name: string): Edit<S> {
  const page = need(drawing, index), others = drawing.pages.filter((one) => one !== page);
  const wanted = name.trim() && freeName(others, name.trim());
  if (!wanted || wanted === page.name) return nothing(selection);
  const draft = new Draft(drawing), flag = page.attributes?.['IsCustomNameU'];
  // Legacy XML has no custom-name flag. Its generated universal names still
  // have the same numbered form, even in localized drawings.
  const automatic = flag === undefined ? /^(?:Page|V?Background)-\d+$/i.test(page.name) : /^(?:0|false)$/i.test(flag);
  const universal = page.universalName ?? (automatic ? wanted : page.name);
  draft.set(['pages', index, 'name'], wanted);
  draft.set(['pages', index, 'universalName'], universal === wanted ? undefined : universal);
  draft.set(['pages', index, 'attributes'], { ...page.attributes, IsCustomName: '1', IsCustomNameU: '1' });
  pageReferences(draft, drawing, new Set([page]), { name: wanted, universal });
  return { ops: draft.ops, selection };
}

export interface PageLook {
  readonly width?: number;                 // points on paper
  readonly height?: number;
  readonly scale?: number;                 // how many times larger things are than they are drawn: 100 where a centimeter is a meter
  readonly grows?: boolean;                // add or remove whole sheets as shapes move
  readonly keep?: 'top' | 'bottom';        // which edge shapes keep their distance from. Default 'top', for that is where people count from
}

export function setPageLook<S>(drawing: VisioDocument, selection: S, index: number, look: PageLook): Edit<S> {
  return sized(drawing, selection, index, look, false);
}

function sized<S>(drawing: VisioDocument, selection: S, index: number, { width, height, scale, grows, keep = 'top' }: PageLook, fitting: boolean): Edit<S> {
  const page = need(drawing, index), draft = new Draft(drawing), at = ['pages', index], sheet = pageSheets(drawing, page).sheet;
  const now = sizeOf(drawing, page), next = scale === undefined ? now.scale : INCH / Math.max(1e-6, scale);
  const put = (name: string, value: number, unit?: string): boolean => setByHand(draft, [...at, 'sheet'], sheet, name, plain(value, unit));
  if (scale !== undefined && Math.abs(next - now.scale) > 1e-9) { put('PageScale', 1, 'IN'); put('DrawingScale', scale, 'IN'); put('DrawingScaleType', scale === 1 ? 0 : 3); }
  // A paired width and height assignment stops at a protected width. Fit to
  // Drawing instead attempts each axis independently and fixes the page size.
  if (width !== undefined || next !== now.scale) {
    if (!put('PageWidth', Math.max(1, width ?? now.width) / next) && !fitting) return nothing(selection);
  }
  if (height !== undefined || next !== now.scale) put('PageHeight', Math.max(1, height ?? now.height) / next);
  if (fitting) { put('DrawingSizeType', 1); put('DrawingResizeType', 2); }
  else {
    if ((width !== undefined || height !== undefined) && sheet.number('DrawingSizeType') === 1) put('DrawingSizeType', 3);
    if (grows !== undefined && grows !== growsByItself(drawing, index)) put('DrawingResizeType', grows ? 1 : 2);
  }
  if (keep === 'top' && next === now.scale && (height !== undefined || width !== undefined)) {
    const actual = pageSheets(draft.document, draft.document.pages[index]!, true).sheet.number('PageHeight', now.height / next);
    const by = actual * next - now.height;
    if (Math.abs(by) > 1e-7) draft.add(moveAll(draft.document, at, [0, -by]).ops);
  }
  fitBackdrop(draft, index);
  return { ops: draft.ops, selection };
}

// Fit to Drawing uses the page's four print margins and includes the visible
// stroke. An explicit room measures from the shape frames as before.
export function fitPage<S>(drawing: VisioDocument, selection: S, index: number, room?: number): Edit<S> {
  const page = need(drawing, index), at = ['pages', index], size = sizeOf(drawing, page), { shapes, sheet } = pageSheets(drawing, page);
  const frames = shapes.filter((view) => view.type !== 'guide').map((view) => {
    const frame = frameOf(view, size);
    if (room !== undefined || !view.number('LinePattern') || view.number('LineColorTrans') >= 1) return frame;
    const { x, y, width, height } = boundsOf(frame), stroke = Math.max(0, view.number('LineWeight')) * INCH;
    return { x: x - stroke / 2, y: y - stroke / 2, width: width + stroke, height: height + stroke };
  });
  if (!frames.length) return nothing(selection);
  const box = around(frames), draft = new Draft(drawing), margin = (side: string) => room ?? Math.max(0, sheet.number(`Page${side}Margin`, 0.25)) * INCH;
  const left = margin('Left'), bottom = margin('Bottom'), width = box.width + left + margin('Right'), height = box.height + bottom + margin('Top');
  draft.add(sized(drawing, selection, index, { width, height, keep: 'bottom' }, true).ops);
  draft.add(moveAll(draft.document, at, [left - box.x, size.height - box.y - box.height - bottom]).ops);
  return { ops: draft.ops, selection };
}

// Whether Auto Size is enabled for this drawing page.
export const growsByItself = (drawing: VisioDocument, index: number): boolean => {
  const page = need(drawing, index), { sheet } = pageSheets(drawing, page), how = sheet.number('DrawingResizeType', 0);
  return !page.board && !page.background && (how === 1 || (how === 0 && sheet.number('DrawingSizeType', 0) === 0));
};

// How far the shapes moved on paper, in points to the right and down.
// A viewport can subtract this displacement to keep them in the same place.
type Resized<S> = Edit<S> & { readonly by: readonly [dx: number, dy: number] };

// Add whole sheets where the shapes extend beyond the page.
export function growPage<S>(drawing: VisioDocument, selection: S, index: number, tile?: Tile): Resized<S> {
  return resizePaper(drawing, selection, index, false, tile);
}

// Auto Size also removes empty outer sheets after a move or deletion.
// A supplied tile gives the distance between printed sheets in points.
export function autoSizePage<S>(drawing: VisioDocument, selection: S, index: number, tile?: Tile): Resized<S> {
  return resizePaper(drawing, selection, index, true, tile);
}

function resizePaper<S>(drawing: VisioDocument, selection: S, index: number, shrink: boolean, tile?: Tile): Resized<S> {
  const page = need(drawing, index), none = { ...nothing(selection), by: [0, 0] } as const;
  if (page.board || tile?.some((part) => !Number.isFinite(part) || part < 1)) return none;
  const size = sizeOf(drawing, page), { shapes, sheet } = pageSheets(drawing, page);
  const frames = shapes.filter((view) => view.type !== 'guide').map((view) => frameOf(view, size));
  if (!frames.length && !shrink) return none;
  const { x, y, width, height } = frames.length ? around(frames) : { x: 0, y: 0, width: 0, height: 0 };
  const { across, down } = paperOf(sheet, size, tile);
  const [left, right] = edges(across, -x, x + width - size.width, shrink);
  const [above, below] = edges(down, -y, y + height - size.height, shrink);
  if (!left && !right && !above && !below) return none;
  const wide = size.width + left + right, high = size.height + above + below;
  if (!(wide >= 1 && wide <= MOST && high >= 1 && high <= MOST)) return none;
  const draft = new Draft(drawing), horizontal = left + right, vertical = above + below;
  if (horizontal || vertical) draft.add(setPageLook(drawing, selection, index, {
    ...(horizontal && { width: wide }), ...(vertical && { height: high }), keep: 'bottom',
  }).ops);
  const after = pageSheets(draft.document, draft.document.pages[index]!, true).sheet;
  const actualX = after.number('PageWidth', size.width / size.scale) * size.scale - size.width;
  const actualY = after.number('PageHeight', size.height / size.scale) * size.scale - size.height;
  // A guard or bound may leave only part of the requested change available.
  const shifted = (first: number, asked: number, actual: number, name: string): number => {
    if (!asked && isGuarded(sheet, name)) return 0;
    if (Math.abs(actual - asked) < 1e-7) return first;
    return actual > 0 ? Math.min(actual, Math.max(0, first)) : Math.max(actual, Math.min(0, first));
  };
  const dx = shifted(left, horizontal, actualX, 'PageWidth'), dy = shifted(above, vertical, actualY, 'PageHeight');
  if (!dx && !dy && Math.max(Math.abs(actualX), Math.abs(actualY)) < 1e-7) return none;
  if (dx || Math.abs(dy - actualY) > 1e-7) draft.add(moveAll(draft.document, ['pages', index], [dx, dy - actualY]).ops);
  return { ops: draft.ops, selection, by: [dx, dy] };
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
