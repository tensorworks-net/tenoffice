// Which spreadsheets take another number of pages than LibreOffice gave them, and where their pages part: sheet by sheet, with the
// rows and columns of the first page that is another. Nothing is painted, so that hundreds of documents take a minute or two.
//
//   ./dev small node tools/compare/page-counts.ts --sample 200 --format xls [--all] [--from 150]
//   ./dev node tools/compare/page-counts.ts <parts of paths> [--pages]
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { parseArgs, promisify } from 'node:util';
import { plainText } from '../../src/core/text/text.ts';
import type { SheetEnvironment } from '../../src/sheets/layout/environment.ts';
import { lineOf } from '../../src/sheets/layout/line.ts';
import type { PageCells } from '../../src/sheets/layout/print/breaks.ts';
import { layoutOf, type PageLayout } from '../../src/sheets/layout/print/plan.ts';
import { printTitles } from '../../src/sheets/layout/print/setup.ts';
import { isChartSheet } from '../../src/sheets/layout/chart-sheet.ts';
import { SCREEN } from '../../src/sheets/layout/sizes.ts';
import { viewOf } from '../../src/sheets/layout/view.ts';
import type { Workbook } from '../../src/sheets/model.ts';
import { columnName } from '../../src/sheets/refs.ts';
import type { CorpusDocument } from '../corpus/index.ts';
import { LAB } from '../corpus/source.ts';
import { corpus, readDocument } from '../documents.ts';
import { fontsOf } from '../environment.ts';
import { asInLibreOffice } from './as-in-libreoffice.ts';
import { ranInQueue } from './queue.ts';
import { hasReference, MOST_PAGES, readReference, referenceOf } from './reference.ts';
import { sample } from './sample.ts';

const { values: { sample: size, from, format: formats, all, pages: showsPages }, positionals } = parseArgs({
  allowPositionals: true, options: { sample: { type: 'string', default: '200' }, from: { type: 'string', default: '0' }, format: { type: 'string', multiple: true }, all: { type: 'boolean' }, pages: { type: 'boolean' } },
});

// ---- what is on a page ----

interface Stretch { readonly top: number; readonly left: number; readonly bottom: number; readonly right: number }
interface Place { readonly sheet: number; readonly row: number; readonly column: number }

const rangeOf = ({ rows, columns }: PageCells): Stretch => ({ top: rows.from, left: columns.from, bottom: rows.to, right: columns.to });
const named = ({ top, left, bottom, right }: Stretch): string => `${columnName(left)}${top + 1}:${columnName(right)}${bottom + 1}`;

// Where words are that are in one cell only.
function placesOf(workbook: Workbook, sheets: readonly number[], environment: SheetEnvironment): Map<string, Place> {
  const places = new Map<string, Place>(), many = new Set<string>();
  for (const sheet of sheets) {
    const { grid } = workbook.sheets[sheet]!, titles = printTitles(workbook, workbook.sheets[sheet]!);
    if (!grid.used) continue;
    const { at, looks, options } = viewOf(workbook, sheet, grid.used, environment);
    let count = 0;
    for (const [row, column] of grid.cells()) {
      if (++count > 100_000) break;
      if ((titles.rows && row >= titles.rows[0] && row <= titles.rows[1]) || (titles.columns && column >= titles.columns[0] && column <= titles.columns[1])) continue;
      const { value, source, look } = at(row, column);
      if (value === undefined || value === '') continue;
      const text = typeof source === 'object' && 'blocks' in source ? plainText(source) : lineOf(value, look, looks, options).shown.text;
      for (const word of (typeof text === 'string' ? text : '').split(/\s+/)) {
        if (!word || many.has(word)) continue;
        if (places.has(word)) { places.delete(word); many.add(word); } else places.set(word, { sheet, row, column });
      }
    }
  }
  return places;
}

// The cells of a page of LibreOffice's, by its words.
function theirPages(pages: readonly { readonly words: readonly (readonly [string, ...unknown[]])[] }[], places: ReadonlyMap<string, Place>): { sheet?: number; range?: Stretch; words: number }[] {
  return pages.map(({ words }) => {
    const found = words.flatMap(([word]) => places.get(word) ?? []), bySheet = [...Map.groupBy(found, ({ sheet }) => sheet)].sort(([, a], [, b]) => b.length - a.length)[0];
    if (!bySheet) return { words: words.length };
    const [sheet, own] = bySheet, rows = own.map(({ row }) => row), columns = own.map(({ column }) => column);
    return { sheet, words: words.length, range: { top: Math.min(...rows), left: Math.min(...columns), bottom: Math.max(...rows), right: Math.max(...columns) } };
  });
}

// How many pages each sheet has, by the bookmarks that LibreOffice made for them.
async function bookmarksOf(file: string, count: number): Promise<{ readonly name: string; readonly from: number; readonly pages: number }[]> {
  const { stdout } = await promisify(execFile)('mutool', ['show', file, 'outline'], { maxBuffer: 1 << 26 });
  const starts = [...stdout.matchAll(/^[+|]\t"(.*)"\t#page=(\d+)/gm)].map(([, name, page]) => ({ name: name!, from: Number(page) }));
  return starts.map((start, i) => ({ ...start, pages: (starts[i + 1]?.from ?? count + 1) - start.from }));
}

// ---- a document ----

async function look({ sha256, path, password, format }: CorpusDocument): Promise<{ readonly ours: number; readonly theirs: number; readonly lines: readonly string[] }> {
  const { meta, pages } = await readReference(sha256), opened = await readDocument({ sha256, ...(password !== undefined && { password }), path: join(LAB, 'corpus', path) }), fonts = fontsOf(opened.document);
  const workbook = asInLibreOffice(opened.document as Workbook, fonts, format), environment = { fonts, paper: SCREEN, emptyPages: false, now: new Date(meta.rendered) };
  const visible = workbook.sheets.flatMap(({ state = 'visible' }, i) => (state === 'visible' ? [i] : [])), chosen = visible.filter((i) => !workbook.sheets[i]!.page?.skip);
  const sheets = chosen.length ? chosen : visible, layouts = new Map<number, { readonly layout?: PageLayout; readonly cells: readonly Stretch[] }>();
  const theirs = meta.pages ?? pages.length, enough = 2 * Math.max(MOST_PAGES, theirs);
  let ours = 0;
  for (const i of sheets) {
    const layout = isChartSheet(workbook.sheets[i]!) ? undefined : layoutOf(workbook, i, environment), cells: Stretch[] = [];
    if (layout) for (const page of layout.cells) { cells.push(rangeOf(page)); if (cells.length > enough) break; }
    ours += layout ? cells.length : 1;
    layouts.set(i, { ...(layout && { layout }), cells });
  }
  ours = Math.max(1, ours);                // there is always a page
  if (ours === theirs && !showsPages) return { ours, theirs, lines: [] };
  const lines: string[] = [], known = theirPages(pages, placesOf(workbook, sheets, environment)), marks = new Map((await bookmarksOf(join(referenceOf(sha256), 'doc.pdf'), theirs)).map((mark) => [mark.name, mark]));
  for (const i of sheets) {
    const { layout, cells } = layouts.get(i)!, sheet = workbook.sheets[i]!, { page = {} } = sheet, { from = 1, pages: expected = 0 } = marks.get(sheet.name) ?? {}, other = known.slice(from - 1, from - 1 + expected), count = layout ? cells.length : 1;
    if (count === expected && !showsPages) continue;
    const at = cells.findIndex((own, k) => { const { range } = other[k] ?? {}; return !range || range.bottom > own.bottom || range.top < own.top || range.left < own.left || range.right > own.right; });
    const about = [
      layout && `${Math.round(100 * layout.scale)} %`, (page.fitWidth !== undefined || page.fitHeight !== undefined) && `fit ${page.fitWidth ?? '-'}×${page.fitHeight ?? '-'} (file: ${page.scale ?? '-'})`,
      workbook.names.some(({ name, sheet: own }) => own === sheet.id && /print_area/i.test(name)) && 'area', printTitles(workbook, sheet).rows && 'titles',
      page.rowBreaks?.length && `${page.rowBreaks.length} row breaks`, page.columnBreaks?.length && `${page.columnBreaks.length} column breaks`, sheet.drawings?.length && `${sheet.drawings.length} drawings`,
      sheet.view?.rtl && 'rtl', !layout && 'chart',
    ].filter(Boolean).join(', ');
    const all = (list: readonly (Stretch | undefined)[]): string => list.map((range) => (range ? named(range) : 'nothing')).join(' ');
    lines.push(`   ${sheet.name.slice(0, 20)}: ${count} for ${expected} (${about})  used ${sheet.grid.used ? named(sheet.grid.used) : '-'}`);
    lines.push(showsPages ? `      ours   ${all(cells)}\n      theirs ${all(other.map(({ range }) => range))}`
      : `      from page ${at + 1}: ours ${all(cells.slice(Math.max(0, at), at + 3))}, theirs ${all(other.slice(Math.max(0, at), at + 3).map(({ range }) => range))}; theirs without words ${other.filter(({ words }) => !words).length}`);
  }
  return { ours, theirs, lines };
}

const documents = positionals.length ? (await corpus()).filter(({ path, app }) => app === 'sheets' && positionals.some((part) => path.includes(part))).slice(0, 10)
  : (await sample('sheets', all ? Infinity : Number(size), formats)).slice(Number(from)).filter(({ sha256 }) => hasReference(sha256));
if (documents.length <= 50 || !await ranInQueue()) {
  let same = 0, failed = 0;
  for (const document of documents) {
    try {
      const { ours, theirs, lines } = await look(document);
      if (ours === theirs) same++;
      if (ours !== theirs || lines.length) console.log([`${document.path}  ${ours} for ${theirs}`, ...lines].join('\n'));
    } catch (error) {
      failed++;
      console.log(`${document.path}  ${String(error).split('\n')[0]!}`);
    }
  }
  console.log(`${documents.length} documents, ${same} with the right number of pages (${((100 * same) / (documents.length - failed)).toFixed(1)} %), ${failed} failed`);
}
