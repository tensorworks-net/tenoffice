// Links of cells, to the web or to places in the workbook.
import { chain } from '../../core/document/op.ts';
import type { Hyperlink } from '../../core/text/properties.ts';
import type { Workbook } from '../model.ts';
import { parseRange, rangeName } from '../refs.ts';
import { cutLinks } from './attached.ts';
import { formatCells } from './formats.ts';
import { apart } from './ranges.ts';
import { isIn, selected, type SheetCommand, type SheetSelection } from './selection.ts';
import { seen } from './visible.ts';

const LOOK = { font: { color: { theme: 'hlink' }, underline: 'single' } } as const;

// Makes the selected cells a link, instead of any they have, and has them look like one. Null: no link.
export function setLink(workbook: Workbook, selection: SheetSelection, link: Hyperlink | null): SheetCommand {
  if (!link) return withoutLinks(workbook, selection);
  const { index, sheet, ranges } = seen(workbook, selection), name = 'Hyperlink';
  if (!ranges.length) return { ops: [], selection };
  return chain(workbook, selection,
    () => ({
      ops: [
        {
          path: ['sheets', index, 'links'], at: sheet.links?.length ?? 0, remove: 0,
          insert: apart(ranges).map((range) => ({ range: rangeName(range), link })),
        },
        ...cutLinks(index, sheet, ranges),
      ],
      selection,
    }),
    (book) => formatCells(book, selection, workbook.styles[name] ? { style: name } : LOOK));
}

function withoutLinks(workbook: Workbook, selection: SheetSelection): SheetCommand {
  const { index, sheet, ranges } = seen(workbook, selection), ops = cutLinks(index, sheet, ranges);
  if (!ops.length) return { ops, selection };
  return chain(
    workbook, selection, () => ({ ops, selection }),
    (book) => formatCells(book, selection, { style: null, font: { color: null, underline: null } }),
  );
}

export function linkAt(workbook: Workbook, selection: SheetSelection): { readonly link: Hyperlink; readonly range: string } | undefined {
  const { sheet, active } = selected(workbook, selection);
  return sheet.links?.findLast(({ range }) => {
    const own = parseRange(range);
    return own && isIn(own, active.row, active.column);
  });
}
