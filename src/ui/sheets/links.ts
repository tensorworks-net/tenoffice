// Links in cells: where they lead, and going there.
import type { Hyperlink } from '../../core/text/properties.ts';
import { enterValue } from '../../sheets/edit/enter.ts';
import { linkAt, setLink } from '../../sheets/edit/links.ts';
import { chain } from '../../core/document/op.ts';
import type { SheetSelection } from '../../sheets/edit/selection.ts';
import type { Workbook } from '../../sheets/model.ts';
import { ask } from '../kit/form.ts';
import { openUrl, urlOf } from '../text/links.ts';
import { placeNamed } from './names.ts';
import type { SheetsUi } from './ui.ts';

// What somebody types for an address, as one: of the web, of somebody's mail, or of cells in this workbook.
export function linkFrom(workbook: Workbook, index: number, typed: string): Hyperlink | null {
  const text = typed.trim(), place = text.replace(/^#/, '');
  if (!text) return null;
  if (placeNamed(workbook, index, place)) return { anchor: place };
  return { url: urlOf(text) };
}

export async function editLink(ui: SheetsUi): Promise<void> {
  const { document, cells, index, sheet, selected: { active: { row, column } } } = ui, there = linkAt(document, cells)?.link, isEmpty = sheet.grid.cell(row, column)?.value === undefined;
  const given = await ask(ui.kit, 'Link', {
    fields: { to: { kind: 'text', label: 'Address or cells', value: there?.url ?? there?.anchor ?? '', hint: 'example.com or Sheet1!A1' }, ...(isEmpty && { text: { kind: 'text', label: 'Text', value: '' } as const }) },
    done: there ? 'Change' : 'Add link',
  }) as { readonly to: string; readonly text?: string } | undefined;
  if (!given) return;
  const link = linkFrom(document, index, given.to), text = given.text?.trim() || (isEmpty ? given.to.trim() : '');
  ui.do((now, selection) => chain<Workbook, SheetSelection>(now, selection, (book, at) => (text ? enterValue(book, at, text) : { ops: [], selection: at }), (book, at) => setLink(book, at, link)), 'insertHyperlinks');
}

export function follow(ui: SheetsUi, { url, anchor }: Hyperlink): void {
  const place = !url && anchor !== undefined ? placeNamed(ui.document, ui.index, anchor) : undefined;
  if (place) ui.goTo(place.sheet, place.ranges);
  else openUrl(url && anchor !== undefined ? `${url}#${anchor}` : url, ui.options);
}
