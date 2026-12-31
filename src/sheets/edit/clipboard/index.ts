// The clipboard towards other programs: what was copied as a page with a table, and pages pasted into cells. This reads and
// writes web pages, which editing alone does not, so it is an entry point of its own; get it by `import()`, and before
// something is copied, for the browser does not wait for it then.
import { readPage } from '../../html/read.ts';
import { writeHtml } from '../../html/write.ts';
import type { Workbook } from '../../model.ts';
import { bounds, parseRange, rangeName } from '../../refs.ts';
import { withPictures } from './pictures.ts';
import { copy, type CellClip } from '../clip.ts';
import { alone } from '../exchange.ts';
import { paste, type PasteWhat } from '../paste.ts';
import { nothing, type EditContext, type SheetCommand, type SheetSelection } from '../selection.ts';

export const clipHtml = (clip: CellClip, { locale = 'en-US' }: Pick<EditContext, 'locale'> = {}): string =>
  writeHtml(alone(clip), { locale, isClip: true });

// The tables of a page, and the text between them. Pages come from anywhere, so formulas in them are not taken over.
export function pasteHtml(
  workbook: Workbook, selection: SheetSelection, page: string,
  { locale, what = 'page' }: Pick<EditContext, 'locale'> & { readonly what?: PasteWhat } = {},
): SheetCommand {
  const source = readPage(page, { isPasted: true, ...(locale && { locale }) }), { grid, merges = [], drawings = [] } = source.sheets[0]!;
  const area = bounds([...drawings.flatMap(({ anchor }) => ('from' in anchor && parseRange(anchor.from.cell)) || []), ...(grid.used ? [grid.used] : []), ...merges.flatMap((merge) => parseRange(merge) ?? [])]);
  const clip = area && copy(source, { path: ['sheets', 0], ranges: rangeName({ ...area, top: 0, left: 0 }), active: 'A1' });
  return clip ? withPictures(workbook, paste(workbook, selection, clip, { what }), source) : nothing(selection);
}
