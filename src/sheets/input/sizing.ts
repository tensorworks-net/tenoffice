// Sizing rows and columns by the edges of their headings.
import type { Op } from '../../core/document/op.ts';
import { linesOf, wholeLines, type Axis } from '../edit/lines.ts';
import { contains } from '../refs.ts';
import { select, selected, type EditContext, type SheetSelection } from '../edit/selection.ts';
import { autofit, setSize } from '../edit/sizes.ts';
import type { SheetEnvironment } from '../layout/environment.ts';
import { geometryOf } from '../layout/geometry.ts';
import { PIXEL, pointsToWidth } from '../layout/sizes.ts';
import type { Workbook } from '../model.ts';

export interface Edge { readonly kind: Axis; readonly index: number } // of a heading

// Whole rows or columns that are selected get their size together, if it is one of them.
function linesAt(document: Workbook, selection: SheetSelection, { kind, index: line }: Edge): SheetSelection {
  const { index, ranges } = selected(document, selection), whole = ranges.filter((range) => contains(range, wholeLines(kind, ...linesOf(kind, range))));
  const isOne = whole.some((range) => { const [first, last] = linesOf(kind, range); return line >= first && line <= last; });
  return select(index, isOne ? whole : wholeLines(kind, line, line));
}

// In points, whole pixels as on a screen. None at all hides them.
export function sizeTo(document: Workbook, selection: SheetSelection, edge: Edge, points: number, fonts: SheetEnvironment['fonts']): readonly Op[] {
  const lines = linesAt(document, selection, edge), { sheet } = selected(document, lines), size = Math.max(0, Math.round(points / PIXEL) * PIXEL);
  return setSize(document, lines, edge.kind, edge.kind === 'rows' ? size : pointsToWidth(size, geometryOf(document, sheet, fonts).digit)).ops;
}

// A double click: as large as what is in them.
export const fitTo = (document: Workbook, selection: SheetSelection, edge: Edge, context: EditContext & Pick<SheetEnvironment, 'fonts'>): readonly Op[] =>
  autofit(document, linesAt(document, selection, edge), edge.kind, context).ops;
