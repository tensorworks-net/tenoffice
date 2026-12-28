// The format of SocialCalc and EtherCalc (.eth): lines of text, each about one cell, one column or one format, that name what they
// say and separate it by colons.
import type { Format, ReadOptions } from '../../core/document/document.ts';
import { entryOf } from '../../core/entries.ts';
import { DocumentError } from '../../core/error.ts';
import { isErrorName } from '../../core/ole/biff/values.ts';
import { decodeFile } from '../../core/package/encoding.ts';
import { MAX_COLUMNS, MAX_ROWS } from '../grid.ts';
import { Book, loseFormulas, WRONG, type Page } from '../lotus/book.ts';
import type { CellError, Scalar, Workbook } from '../model.ts';
import { parseCell } from '../refs.ts';

const PIXEL = 0.75;                        // points
const USUAL_WIDTH = 80;                    // pixels

// How many values follow the name of each property of a cell.
const LENGTHS: Readonly<Record<string, number>> = {
  v: 1, t: 1, vt: 2, vtf: 3, vtc: 3, vf: 2, e: 1, b: 4, l: 1, f: 1, c: 1, bg: 1, cf: 1, cvf: 1, tvf: 1, ntvf: 1, colspan: 1, rowspan: 1, cssc: 1, csss: 1, mod: 1, comment: 1,
};
// Numbers are of a kind, by which they are shown if nothing else is said.
const KINDS: Readonly<Record<string, string>> = { 'n%': '#,##0.0%', n$: '$#,##0.00', nd: 'd-mmm-yyyy', nt: '[h]:mm:ss', ndt: 'd-mmm-yyyy h:mm:ss' };

const plain = (text: string): string => text.replace(/\\([cnb])/g, (_, sign: string) => (sign === 'c' ? ':' : sign === 'n' ? '\n' : '\\'));

export function readEth(data: Uint8Array | string, options: ReadOptions = {}): Workbook {
  const text = typeof data === 'string' ? data : decodeFile(data).text, lines = text.split(/\r\n?|\n/);
  if (!/^socialcalc:version:/i.test(lines[0]!)) throw new DocumentError('damaged', 'This is not a sheet of SocialCalc');
  const book = new Book(options), page = book.page(0), numbers = new Map<string, string>();
  let usual: string | undefined;
  page.width = book.points(USUAL_WIDTH * PIXEL);
  // Cells come before the formats that they have by number.
  for (const line of lines) {
    const [what, id = '', ...rest] = line.split(':');
    if (what === 'valueformat') {
      const code = numberCode(plain(rest.join(':')));
      if (code !== undefined) numbers.set(id, code);
    } else if (what === 'sheet') {
      const said = pairs([id, ...rest]), width = Number(said.get('w'));
      usual = said.get('ntvf');
      if (width > 0) page.width = book.points(width * PIXEL);
    } else if (what === 'col') readColumn(page, book, id, pairs(rest));
  }
  for (const line of lines) if (line.startsWith('cell:')) readCell(book, page, line, (kind, id) => numbers.get(id ?? usual ?? '') ?? entryOf(KINDS, kind));
  return book.build(true);
}

function pairs(parts: readonly string[]): Map<string, string> {
  const result = new Map<string, string>();
  for (let at = 0; at + 1 < parts.length; at += 2) result.set(parts[at]!, parts[at + 1]!);
  return result;
}

function readColumn(page: Page, book: Book, name: string, said: ReadonlyMap<string, string>): void {
  const at = parseCell(`${name}1`)?.column, width = Number(said.get('w'));
  if (at === undefined) return;
  if (width > 0) page.column(at, { width: book.points(width * PIXEL) });
  if (said.get('hide') === 'yes') page.column(at, { hidden: true });
}

function readCell(book: Book, page: Page, line: string, numberFor: (kind: string, id: string | undefined) => string | undefined): void {
  const [, name = '', ...parts] = line.split(':'), place = parseCell(name);
  if (!place || place.row >= MAX_ROWS || place.column >= MAX_COLUMNS) return;
  const said = new Map<string, readonly string[]>();
  for (let at = 0; at < parts.length;) {
    const property = parts[at++]!, length = entryOf(LENGTHS, property);
    if (length === undefined) break;       // whose length nobody knows
    said.set(property, parts.slice(at, at += length));
  }
  const { row, column } = place, first = (property: string): string | undefined => said.get(property)?.[0];
  const [kind = '', value = ''] = said.get('vtf') ?? said.get('vtc') ?? said.get('vt') ?? [];
  if (said.has('vtf') || said.has('vf')) loseFormulas(book);

  const number = first('v') ?? first('vf'), words = first('t');
  const content = kind ? valueOf(kind, plain(value)) : number !== undefined ? valueOf('n', number) : words !== undefined ? plain(words) : undefined;
  book.put(page, row, column, content, typeof content === 'number' ? numberFor(kind, first('ntvf') ?? first('cvf')) : undefined);

  const comment = first('comment'), more = (property: string): number => Math.max(1, Math.trunc(Number(first(property))) || 1) - 1;
  const bottom = row + more('rowspan'), right = column + more('colspan');
  if (comment) page.comment(row, column, plain(comment));
  book.merge(page, { top: row, left: column, bottom, right });
}

function valueOf(kind: string, value: string): Scalar | undefined {
  if (kind.startsWith('t')) return value;
  if (kind.startsWith('e')) return isErrorName(kind.slice(1)) ? { error: kind.slice(1) as CellError['error'] } : WRONG;
  const number = Number(value);
  if (!kind.startsWith('n') || value.trim() === '' || !Number.isFinite(number)) return undefined;
  return kind === 'nl' ? number !== 0 : number;
}

// They are written nearly as Excel writes them. Names stand for ways to show text, and for some that Excel has not.
function numberCode(code: string): string | undefined {
  if (/^hidden$/i.test(code)) return ';;;';
  return /^(?:general|text|logical|formula|forcetext)|\[,\]|[^\x20-\x7e£€¥]/i.test(code) ? undefined : code || undefined;
}

export const eth: Format<Workbook> = {
  id: 'eth',
  extensions: ['eth'],
  type: 'text/x-socialcalc',
  read: (data, options) => readEth(data, options),
};
