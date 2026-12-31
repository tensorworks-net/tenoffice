// The color of a page. There is no cell for it: as in Visio it is a shape as large as the page, on a page of its own behind it.
import type { Color } from '../../core/color.ts';
import type { Edit, Path } from '../../core/document/op.ts';
import { Draft } from '../../core/drawing/edit/draft.ts';
import { entryOf } from '../../core/entries.ts';
import { newPage, NORMAL_STYLE } from '../blank.ts';
import { placeOf } from '../formula/parse.ts';
import type { Cell, VisioDocument, VisioPage, VisioShape } from '../model.ts';
import { colorAt, colorCell } from '../resolve/colors.ts';
import { pageSheets } from '../resolve/sheets.ts';
import { freeName, freshId } from './carry.ts';
import { newId, nothing, plain, putCell } from './context.ts';
import { dropComments, idsOf, letGo } from './refs.ts';
import { stylesIn } from './shapes.ts';

const NAME = 'Page color';
const BY_THEME: Cell = { value: '#ffffff', formula: 'THEMEVAL("BackgroundColor",RGB(255,255,255))' };
const isIt = ({ name }: VisioShape): boolean => name === NAME;

interface Backdrop { readonly path: Path; readonly page: VisioPage; readonly index: number; readonly shape: VisioShape }
// The nearest page behind that has a color.
function backdropOf({ pages }: VisioDocument, index: number): Backdrop | undefined {
  const seen = new Set<string>();
  for (let page = pages[index]; page?.behind !== undefined && !seen.has(page.behind);) {
    seen.add(page.behind);
    const at = pages.findIndex(({ id }) => id === page!.behind), next = pages[at], i = next?.shapes.findIndex(isIt) ?? -1;
    if (next && i >= 0) return { path: ['pages', at, 'shapes', i], page: next, index: at, shape: next.shapes[i]! };
    page = next;
  }
  return undefined;
}

// `follows`: it is the one that the theme has for the page.
export function pageColorOf(drawing: VisioDocument, index: number): { readonly color: Color; readonly follows: boolean } | undefined {
  const found = backdropOf(drawing, index);
  return found && { color: colorAt(pageSheets(drawing, found.page).get(found.shape.id)!, 'FillForegnd') ?? { rgb: 'FFFFFF' }, follows: /"BackgroundColor"/.test(found.shape.cells['FillForegnd']?.formula ?? '') };
}

const asked = (part: 'Width' | 'Height', by: number): Cell => ({ value: 0, formula: `ThePage!Page${part}${by === 1 ? '' : `*${by}`}` });
const newBackdrop = (id: string, style: string, fill: Cell): VisioShape => ({
  id, type: 'shape', name: NAME, lineStyle: style, fillStyle: style, textStyle: style,
  cells: {
    PinX: asked('Width', 0.5), PinY: asked('Height', 0.5), Width: asked('Width', 1), Height: asked('Height', 1), LocPinX: { value: 0, formula: 'Width*0.5' }, LocPinY: { value: 0, formula: 'Height*0.5' }, Angle: { value: 0 },
    FillForegnd: fill, ...Object.fromEntries(Object.entries({ FillPattern: 1, FillGradientEnabled: 0, FillForegndTrans: 0, LinePattern: 0, ShdwPattern: 0, GlowSize: 0, SoftEdgesSize: 0, Rounding: 0, LockMoveX: 1, LockMoveY: 1, LockWidth: 1, LockHeight: 1, LockRotate: 1, LockTextEdit: 1 }).map(([name, value]) => [name, plain(value)])),
  },
  sections: { Geometry1: { cells: { NoFill: plain(0), NoLine: plain(0), NoShow: plain(0) }, rows: Object.fromEntries([[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]].map(([x, y], i) => [String(i + 1), { type: i ? 'RelLineTo' : 'RelMoveTo', cells: { X: plain(x!), Y: plain(y!) } }])) } },
});

// 'theme': whatever the theme says that pages are. A page behind that other pages have as well changes for them, too, unless there
// is nothing else on it.
export function setPageColor<S>(drawing: VisioDocument, selection: S, index: number, color: Color | 'theme' | null): Edit<S> {
  const page = drawing.pages[index], draft = new Draft(drawing);
  if (!page) throw new RangeError(`There is no page ${index}`);
  const found = backdropOf(drawing, index), isShared = found && drawing.pages.some((other, i) => i !== index && other.behind === found.page.id), isAlone = found?.page.shapes.length === 1, fill = color === 'theme' ? BY_THEME : color && colorCell(color);
  if (!fill) {
    if (!found) return nothing(selection);
    if (isAlone && page.behind === found.page.id) {
      draft.set(['pages', index, 'behind'], found.page.behind);
      if (!isShared) { draft.remove(['pages'], found.index); dropComments(draft, (one) => one.page === found.page.id); }
    } else { draft.remove(found.path.slice(0, -1), found.path.at(-1) as number); letGo(draft, found.path.slice(0, 2), new Set(idsOf([found.shape]))); }
    return { ops: draft.ops, selection };
  }
  if (found && !(isShared && isAlone)) { putCell(draft, found.path, placeOf('FillForegnd'), fill); return { ops: draft.ops, selection }; }
  const style = stylesIn(draft)(NORMAL_STYLE), behind = found ? -1 : drawing.pages.findIndex(({ id }) => id === page.behind);
  if (behind >= 0) { draft.insert(['pages', behind, 'shapes'], 0, [newBackdrop(newId(drawing.pages[behind]!), style, fill)]); return { ops: draft.ops, selection }; }
  const id = freshId(drawing.pages), own = newPage(id, freeName(drawing.pages, 'Background-1'));
  draft.insert(['pages'], drawing.pages.length, [{ ...own, sheet: { ...page.sheet, sections: {} }, background: true, shapes: [newBackdrop('1', style, fill)] }]);
  draft.set(['pages', index, 'behind'], id);
  return { ops: draft.ops, selection };
}

// It is as large as the page that it lies behind, also after that has changed.
export function fitBackdrop(draft: Draft<VisioDocument>, index: number): void {
  const found = backdropOf(draft.document, index), page = draft.document.pages[index]!;
  if (!found || draft.document.pages.some((other, i) => i !== index && other.behind === found.page.id)) return;
  // A front page can redirect a dimension to its own user row. The background
  // has no such row, and needs the new value even before the edit has settled.
  const sheet = pageSheets(draft.document, page, true).sheet;
  for (const name of ['PageWidth', 'PageHeight', 'PageScale', 'DrawingScale', 'DrawingScaleType']) {
    const cell = entryOf(page.sheet.cells, name);
    putCell(draft, ['pages', found.index, 'sheet'], placeOf(name), cell?.formula ? plain(sheet.number(name), cell.unit) : cell);
  }
}
