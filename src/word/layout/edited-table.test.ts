import { expect, test } from 'vitest';
import { embedded, paragraph, richText, run, type Block } from '../../core/text/text.ts';
import type { CellProps, RowProps, Table, TableProps, TableRow, WordDocument } from '../model.ts';
import { paintPage } from './paint.ts';
import type { WordLayout } from './layout.ts';
import { bodiesOf, lay, wordDocument, type Parts } from './testing.ts';

const cell = (text: string | readonly Block[], props: CellProps = {}) => ({ props, content: richText(text) });
const tableOf = (rows: readonly TableRow[], props: TableProps = {}, columns: readonly number[] = [50, 50]): Block =>
  ({ type: 'table', block: true, columns, props, rows }) as unknown as Block;
// The columns ask for their width: else they would become others with their text, and every row with them.
const rowsOf = (count: number): TableRow[] => Array.from({ length: count }, (_, i) => ({ props: {}, cells: [cell(`${i}`, { width: 50 }), cell('text', { width: 50 })] }));
const line = { style: 'single', width: 1 };

const edited = (document: WordDocument, change: (rows: TableRow[]) => void): WordDocument => {
  const { blocks } = document.body, at = blocks.findIndex(({ type }) => type === 'table'), table = blocks[at] as unknown as Table, rows = [...table.rows];
  change(rows);
  return { ...document, body: richText(blocks.with(at, { ...table, rows } as unknown as Block)) };
};
const typedIn = (row: number, text: string | readonly Block[], at = 1) => (rows: TableRow[]) => {
  const { props, cells } = rows[row]!;
  rows[row] = { props, cells: cells.with(at, { ...cells[at]!, content: richText(text) }) };
};
const formatOf = ({ context: { source } }: WordLayout, block = 1) => {
  const format = source.body.format(block);
  if (format.kind !== 'table') throw new Error('not a table');
  return format;
};
const long = (count: number, props?: TableProps, parts?: Parts): WordDocument => wordDocument([paragraph('before'), tableOf(rowsOf(count), props), paragraph('after')], parts);

test('a letter in a long table: the other rows and the pages without it are the same objects', () => {
  const layout = lay(long(200)), next = layout.update(edited(layout.document, typedIn(100, 'other'))).finish();
  const old = formatOf(layout), now = formatOf(next);
  expect(now.rows.filter((row, i) => row !== old.rows[i]).length).toBe(1);
  expect(next.pages.length).toBe(layout.pages.length);
  expect(next.pages.filter((page, i) => page !== layout.pages[i]).length).toBe(1);
});

test('a row that gets higher moves those after it, and no page before it is made again', () => {
  const layout = lay(long(200)), next = layout.update(edited(layout.document, typedIn(100, 'as much as goes on two lines'))).finish();
  const at = next.pages.findIndex((page, i) => page !== layout.pages[i]);
  expect(at).toBe(layout.pages.findIndex(({ next: end }) => (end?.at.row ?? 0) > 100));
  expect(bodiesOf(next)).toEqual(bodiesOf(lay(structuredClone(next.document))));
});

test('a new row in a long table: pages before it stay but know how many rows there are now', () => {
  const layout = lay(long(100)), next = layout.update(edited(layout.document, (rows) => rows.splice(60, 0, ...rowsOf(1)))).finish();
  expect(bodiesOf(next)).toEqual(bodiesOf(lay(structuredClone(next.document))));
  const counts = next.pages.flatMap(({ bands }) => bands.flatMap(({ columns }) => columns.flatMap(({ blocks }) =>
    blocks.flatMap((block) => (block.type === 'table' ? [block.format.rows.length] : [])))));
  expect(new Set(counts)).toEqual(new Set([101]));
});

test('columns made wider for a long word are narrow again when it is gone', () => {
  const layout = lay(long(60)), widthOf = (one: WordLayout) => one.context.table(formatOf(one), 100, one.context.anywhere).grid.edges;
  const wide = layout.update(edited(layout.document, typedIn(20, 'unbreakablylong'))), other = wide.update(edited(wide.document, typedIn(30, 'x')));
  expect(widthOf(layout)).toEqual([0, 50, 100]);
  expect(widthOf(wide)[1]).toBeLessThan(30);
  expect(widthOf(other)).toEqual(widthOf(wide));
  expect(widthOf(other.update(edited(other.document, typedIn(20, 'short'))))).toEqual([0, 50, 100]);
});

// All that goes by more than the row itself.
const field = (instruction: string) => [embedded({ type: 'fieldStart', id: 'f', instruction } as never), run('1'), embedded({ type: 'fieldEnd', id: 'f' } as never)];
const banded = { styles: { Bands: { type: 'table', name: 'Bands', table: { rowBandSize: 2, borders: { insideHorizontal: line, top: line, bottom: line } },
  conditions: { oddRows: { cell: { shading: { fill: [200, 200, 200] } } }, firstRow: { character: { bold: true } }, lastRow: { row: { height: { points: 15, rule: 'atLeast' } } } } } } } as unknown as Parts;
const look = { style: 'Bands', look: { firstRow: true, lastRow: true, bandedRows: true } } as TableProps;
const item = (text: string) => [paragraph(text, { list: { id: 'l', level: 0 } })];
const lists = { listDefinitions: { d: { levels: [{ format: 'decimal', text: '%1.' }] } }, lists: { l: { definition: 'd' } } } as unknown as Parts;
const with_ = (rows: TableRow[], at: (r: number) => boolean, change: (row: TableRow, r: number) => TableRow) => rows.map((row, r) => (at(r) ? change(row, r) : row));
const inFirst = (row: TableRow, props: CellProps): TableRow => ({ ...row, cells: row.cells.with(0, { ...row.cells[0]!, props }) });

const KINDS: Readonly<Record<string, () => WordDocument>> = {
  plain: () => long(64),
  'fitted to its content': () => long(64, { width: 'auto', borders: { insideVertical: line, insideHorizontal: line } } as TableProps),
  'with a word that does not fit': () => edited(long(64), typedIn(20, 'unbreakablylong')),
  'with bands': () => long(64, look, banded),
  'with headers': () => edited(long(64), (rows) => { rows[0] = { ...rows[0]!, props: { header: true } as RowProps }; }),
  'with merged cells': () => wordDocument([paragraph('before'), tableOf(with_(rowsOf(64), (r) => r % 7 < 4, (row, r) => inFirst(row, { merge: r % 7 ? 'continue' : 'start' }))), paragraph('after')]),
  'with space between cells': () => long(64, { cellSpacing: 1 } as TableProps),
  'with a list': () => wordDocument([paragraph('before'), tableOf(with_(rowsOf(64), (r) => r % 5 === 0, ({ props, cells }) => ({ props, cells: [cell(item('x')), cells[1]!] }))), paragraph('after', { list: { id: 'l', level: 0 } })], lists),
  'with notes': () => wordDocument([paragraph('before'), tableOf(with_(rowsOf(64), (r) => r % 25 === 3, ({ props, cells }) => ({ props,
    cells: [cells[0]!, cell([paragraph([run('n'), embedded({ type: 'footnote', content: richText('note') } as never)])])] }))), paragraph('after')]),
  'with page numbers': () => wordDocument([paragraph('before'), tableOf(with_(rowsOf(64), (r) => r % 9 === 2, ({ props, cells }) => ({ props, cells: [cells[0]!, cell([paragraph(field('PAGE'))])] }))), paragraph('after')]),
};
const sceneOf = (layout: WordLayout) => layout.pages.map((page) => JSON.stringify(paintPage(layout.context, page).scene, (name, value: unknown) => (name === 'tag' ? undefined : value)));

test.each(Object.keys(KINDS))('after random edits a table looks as if laid out anew: %s', (kind) => {
  let seed = 11, layout = lay(KINDS[kind]!());
  const random = (below: number): number => (seed = (seed * 16807) % 2147483647) % below;
  for (let i = 0; i < 15; i++) {
    const count = formatOf(layout).rows.length, row = random(count);
    const change = [typedIn(row, 'abc'), typedIn(row, 'much more than there is room for in one line'), typedIn(row, 'unbreakablyverylong'), typedIn(row, item('one'), 0),
      typedIn(row, [paragraph('a'), paragraph('b')]), (rows: TableRow[]) => { rows.splice(row, 0, ...rowsOf(1 + random(3))); }, (rows: TableRow[]) => { rows.splice(row, 1 + random(3)); },
      (rows: TableRow[]) => { rows[row] = inFirst(rows[row]!, { shading: { fill: [1, 2, 3] } } as unknown as CellProps); }][random(8)]!;
    layout = layout.update(edited(layout.document, change));
    if (i % 3 === 0) layout.pageAt(random(5));
    if (i % 3 !== 2) continue;
    layout.finish();
    expect(sceneOf(layout), `edit ${i}`).toEqual(sceneOf(lay(structuredClone(layout.document))));
  }
});

test('columns that go by their text become wider with it, in all rows', () => {
  const rows = (text: string) => ['a', text].map((one) => ({ props: {}, cells: [cell(one), cell('b')] })), document = wordDocument([paragraph('before'), tableOf(rows('b')), paragraph('after')]);
  const layout = lay(document), next = layout.update(edited(document, typedIn(1, 'a word', 0))).finish(), edgesOf = (one: WordLayout) => one.context.table(formatOf(one), 100, one.context.anywhere).grid.edges;
  expect(edgesOf(next)[1]).toBeGreaterThan(edgesOf(layout)[1]!);
  expect(edgesOf(next)).toEqual(edgesOf(lay(structuredClone(next.document))));
});
