// Compares the columns of tables with Word's own, by the lines that it drew around the cells in the PDFs it saved
// (word-pdf.ts). Only of tables with lines at the sides of their cells anything can be said.
//
//   ./dev node test/word-columns.corpus.ts [part of a path] [--all] [--off 0.5]
//
// Shows the tables with a column that is off by more than so many points, or with --all every table: how wide its columns
// are in Word and here, what its cells ask for, and how narrow and how wide what is in them can be.
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import { fontsFor } from '../src/core/fonts/index.ts';
import { loadPainters } from '../src/core/drawing/paint/load.ts';
import { plainText } from '../src/core/text/text.ts';
import { docx } from '../src/word/docx/index.ts';
import type { WordLayout } from '../src/word/layout/index.ts';
import { layoutDocument } from '../src/word/layout/index.ts';
import { storyWidth } from '../src/word/layout/measure-table.ts';
import type { StoryFragment, TableFragment } from '../src/word/layout/types.ts';
import type { TableWidth } from '../src/word/model.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus } from '../tools/documents.ts';
import { labFonts } from '../tools/lab-fonts.ts';
import { pdfRows, wordPdfs, type WordRow } from './word-pdf.ts';

const clean = (text: string): string => text.replace(/[\s\p{C}\u00ad\ufffc]/gu, '');
const { values, positionals: [wanted = ''] } = parseArgs({ allowPositionals: true, options: { all: { type: 'boolean' }, off: { type: 'string' } } });
const least = Number(values.off ?? 0.5);

interface OurRow { readonly page: number; readonly table: TableFragment; readonly row: number; readonly x: number; readonly edges: readonly number[]; readonly text: string }
function* rowsIn(story: StoryFragment, x: number, page: number): Generator<OurRow> {
  for (const block of story.blocks) {
    if (block.type !== 'table') continue;
    for (const row of block.rows) {
      const left = x + block.x, { cells } = row;
      yield { page, table: block, row: row.row, x: left, edges: [...new Set(cells.flatMap((cell) => [cell.x, cell.x + cell.width]))].sort((a, b) => a - b),
        text: clean(block.format.table.rows[row.row]!.cells.map(({ content }) => plainText(content)).join('')) };
      for (const { content, x: across } of cells) yield* rowsIn(content, left + across + content.x, page);
    }
  }
  for (const { content, x: left } of story.floats) if (content) yield* rowsIn(content, x + left + content.x, page);
}
function* allRows(layout: WordLayout): Generator<OurRow> {
  for (const [i, { bands, turn }] of layout.finish().pages.entries()) {
    if (!turn) for (const { columns } of bands) for (const column of columns) yield* rowsIn(column, column.x, i);
  }
}

const number = (value: number): string => String(Math.round(value * 10) / 10);
const widthsOf = (edges: readonly number[]): readonly number[] => edges.slice(1).map((edge, i) => edge - edges[i]!);
const shown = (width: TableWidth | undefined): string => (width === undefined ? '-' : typeof width === 'object' ? `${number(width.percent * 100)}%` : typeof width === 'number' ? number(width) : width);

const fonts = labFonts({ likeOffice: true, lineMeasures: 'windows', substitutes: {} }), pdfs = wordPdfs();
let rows = 0, right = 0, tables = 0, rightTables = 0;
for (const { path } of await corpus()) {
  const pdf = path.includes(wanted) ? pdfs.get(path) : undefined;
  if (!pdf) continue;
  const document = await docx.read!(new Uint8Array(readFileSync(join(LAB, 'corpus', path))), {});
  if (!document.body.blocks.some(({ type }) => type === 'table')) continue;
  const layout = layoutDocument(document, { fonts: fontsFor(document, fonts), markup: 'final', ...await loadPainters(document) });
  const word = await pdfRows(pdf), used = new Set<WordRow>(), byTable = new Map<unknown, { readonly ours: OurRow; readonly word: WordRow }[]>();
  for (const ours of allRows(layout)) {
    if (!ours.text) continue;
    const found = word.find((row) => !used.has(row) && row.edges.length === ours.edges.length && clean(row.text) === ours.text);
    if (!found) continue;
    used.add(found);
    const pairs = byTable.get(ours.table.format.table);
    if (pairs) pairs.push({ ours, word: found });
    else byTable.set(ours.table.format.table, [{ ours, word: found }]);
  }
  for (const [, pairs] of byTable) {
    const isOff = ({ ours, word: { edges } }: (typeof pairs)[number]): boolean => widthsOf(edges).some((width, i) => Math.abs(width - widthsOf(ours.edges)[i]!) > least);
    const bad = pairs.filter(isOff);
    rows += pairs.length; right += pairs.length - bad.length; tables++;
    if (!bad.length) rightTables++;
    if (!bad.length && !values.all) continue;
    const { table, props } = pairs[0]!.ours.table.format;
    console.log(`${basename(path)} page ${pairs[0]!.ours.page + 1}: table ${shown(props.width)}${props.layout ? ` ${props.layout}` : ''}, grid ${table.columns.map(number).join(' ')}`);
    const seen = new Set<string>();
    for (const { ours, word: { edges } } of values.all ? pairs : bad) {
      const line = `    Word ${widthsOf(edges).map(number).join(' ')} at ${number(edges[0]!)}, ours ${widthsOf(ours.edges).map(number).join(' ')} at ${number(ours.x)}`;
      const cells = table.rows[ours.row]!.cells.map((cell, c) => `${shown(cell.props.width)}${cell.props.span ? ` x${cell.props.span}` : ''}`
        + ` ${widthOf(layout, ours, c)} "${plainText(cell.content).slice(0, 24).replace(/\s+/g, ' ')}"`);
      if (seen.has(line + cells)) continue;
      seen.add(line + cells);
      console.log(`${line}\n      ${cells.join(' | ')}`);
    }
  }
}
console.log(`${right} of ${rows} rows and ${rightTables} of ${tables} tables have columns as wide as in Word (within ${least})`);

function widthOf(layout: WordLayout, { table: { format }, row }: OurRow, cell: number): string {
  const { story, margins: { left, right } } = format.rows[row]!.cells[cell]!, { min, max } = storyWidth(layout.context, story, layout.context.anywhere);
  return `${number(min + left + right)}..${number(max + left + right)}`;
}
