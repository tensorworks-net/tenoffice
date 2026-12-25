// Compares our pages with Word's own. Word leaves marks in a file where its pages began (w:lastRenderedPageBreak) and
// writes how many there were (docProps/app.xml), so for files last saved by Word it is known how it paginated them:
//
//   ./dev node test/word-layout.corpus.ts [part of a path] [--sample 500] [--worst 30] [--jobs 3] [--marked] [--again] [--edits] [--all]
//
// Only files whose marks and count agree are counted, and only those set in fonts that the lab has with the same
// metrics, without tracked changes (no file says whether they were shown when Word saved it); --all takes the others too.
// --marked leaves out files of a single page, --again takes only those that counted the last time. With --edits every file
// is also edited at random, to check that following an edit gives the same pages as laying the result out anew.
import { fork } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { equal } from '../src/core/equal.ts';
import { isZip, readZip } from '../src/core/package/zip.ts';
import { isParagraph, paragraph, richText, run, type Block, type RichText } from '../src/core/text/text.ts';
import { layoutDocument, paintPage, type WordLayout, type WordLayoutOptions } from '../src/word/layout/index.ts';
import { loadPainters } from '../src/core/drawing/paint/load.ts';
import type { Cursor } from '../src/word/layout/types.ts';
import type { Table, WordDocument } from '../src/word/model.ts';

interface Options {
  readonly all?: boolean;
  readonly marked?: boolean;
  readonly edits?: boolean;
}

interface Result {
  readonly path: string;
  readonly skipped?: string;
  readonly error?: string;
  readonly pages?: number;
  readonly expected?: number;
  readonly breaks?: number;                // pages after the first that Word marked
  readonly right?: number;                 // of those: how many begin with the same text for us
  readonly first?: string;                 // where the first difference is
  readonly time?: number;                  // milliseconds of the processor for the layout
  readonly update?: string;                // an edit after which following it and starting anew differ
}

// ---- one file ----

const MOST_ON_A_PAGE = 6000;               // letters. With more than that after the last mark Word was not done yet

async function check(path: string, { all, marked, edits }: Options): Promise<Result> {
  // it is Word's pages that we compare with
  const { labFonts } = await import('../tools/lab-fonts.ts'), fonts = labFonts({ likeOffice: true, lineMeasures: 'windows' });
  const { docx } = await import('../src/word/docx/index.ts');
  const data = new Uint8Array(readFileSync(path));
  const word = wordPages(data);
  if (typeof word === 'string') return { path, skipped: word };
  if (marked && !word.starts.length) return { path, skipped: 'one page' };
  if (!all && word.expected !== word.starts.length + 1) return { path, skipped: 'marks and count of pages differ' };
  if (!all && /<w:(?:ins|del|moveFrom|moveTo) /.test(word.xml)) return { path, skipped: 'tracked changes' };
  if (!all && word.text.length - (word.starts.at(-1) ?? 0) > MOST_ON_A_PAGE) return { path,
    skipped: 'saved before Word had made all pages' };
  if (word.expected > 400) return { path, skipped: 'too long' };
  const document = await docx.read!(data, {});
  const strange = all ? undefined : fontsOf(word.xml).find((name) => !sameMetrics(name));
  if (strange) return { path, skipped: 'other fonts' };

  const options = { fonts, markup: 'final' as const, ...await loadPainters(document) };
  const start = process.threadCpuUsage(), layout = layoutDocument(document, options).finish(),
    { user, system } = process.threadCpuUsage(start), time = (user + system) / 1000;
  const text = textOf(document.body), ours = startsOf(layout);
  let right = 0, first: string | undefined;
  for (const [i, at] of word.starts.entries()) {
    const wanted = word.text.slice(at, at + 24), found = ours[i + 1] === undefined ? undefined : text.slice(ours[i + 1], ours[i + 1]! + 24);
    if (found === wanted) right++;
    else first ??= `page ${i + 2} begins with "${found ?? 'nothing'}", not "${wanted}"`;
  }
  if (layout.pages.at(-1)!.stuck) throw new Error(`page ${layout.pages.length} makes no headway`);
  const update = edits && layout.pages.length <= 60 ? followsEdits(layout, options) : undefined;
  return { path, pages: layout.pages.length, expected: word.expected, breaks: word.starts.length, right, time,
    ...(first && { first }), ...(update && { update }) };
}

const TOKENS = new RegExp('<(/?)(w:txbxContent|mc:Fallback|w:del|w:moveFrom|w:lastRenderedPageBreak|w:tr|w:tc|w:t)(?=[\\s/>])([^>]*)>'
  + '(?:([^<]*)</w:t>)?', 'g');

// What Word's pages began with, from the XML itself: no reader keeps that.
function wordPages(data: Uint8Array): { text: string; starts: number[]; expected: number; xml: string } | string {
  if (!isZip(data)) return 'not a package';
  const files = readZip(data), decode = (name: string): string => new TextDecoder().decode(files.get(name)?.read());
  const app = decode('docProps/app.xml'), xml = decode('word/document.xml');
  if (!/<Application>Microsoft (Office )?Word<\/Application>/.test(app) || !xml) return 'not by Word';
  const expected = Number(/<Pages>(\d+)<\/Pages>/.exec(app)?.[1] ?? 0);
  if (!expected) return 'no count of pages';
  let text = '', skip = 0;
  const starts: number[] = [], rows: { marks: number; most: number }[] = [];
  // A row that breaks has a mark in each of its cells: only the cell that goes on the furthest tells of new pages.
  const isNew = (): boolean => rows.toReversed().every((row) => ++row.marks > row.most && (row.most = row.marks) > 0);
  for (const [token, closing, name, , content] of xml.matchAll(TOKENS)) {
    if (name === 'w:t') { if (!skip && !token.startsWith('</')) text += clean(unescape(content ?? '')); }
    else if (name === 'w:lastRenderedPageBreak') { if (!skip && isNew() && starts.at(-1) !== text.length) starts.push(text.length); }
    else if (name === 'w:tr') { if (closing) rows.pop(); else rows.push({ marks: 0, most: 0 }); }
    else if (name === 'w:tc') { if (rows.length) rows.at(-1)!.marks = 0; }
    else if (!token.endsWith('/>')) skip += closing ? -1 : 1;
  }
  return { text, starts, expected, xml: xml + decode('word/styles.xml') + decode('word/theme/theme1.xml') };
}

const unescape = (text: string): string => text.replace(/&(lt|gt|amp|quot|apos);/g, (_, name: string) =>
  ({ lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" })[name]!).replace(/&#(x?)([\da-f]+);/gi, (_, hex, code) =>
  String.fromCodePoint(parseInt(code, hex ? 16 : 10)));
const clean = (text: string): string => text.replace(/[\s\p{C}\u00ad]/gu, '');

const index = JSON.parse(readFileSync(join(import.meta.dirname, '../tools/reference/fonts.json'), 'utf8')) as { families: object;
  aliases: Record<string, { kind: string }> };
const same = new Set([...Object.keys(index.families), ...Object.keys(index.aliases).filter((name) =>
  index.aliases[name]!.kind === 'metric')].map((name) => name.toLowerCase()));
const sameMetrics = (name: string): boolean => same.has(name.toLowerCase()) || /^(symbol|wingdings|webdings)/i.test(name);
const fontsOf = (xml: string): string[] => {
  const themed = ['major', 'minor'].filter((role) => new RegExp(`w:asciiTheme="${role}`).test(xml)).map((role) =>
    new RegExp(`<a:${role}Font>.*?<a:latin typeface="([^"]*)"`, 's').exec(xml)?.[1] ?? 'Times New Roman');
  return [...new Set([...themed, ...[...xml.matchAll(/w:ascii="([^"]*)"/g)].map(([, name]) => name!)])];
};

// ---- our pages ----

const textOf = (text: RichText): string => {
  let result = '';
  for (const { content } of piecesOf(text)) result += content;
  return result;
};

// The text of the body as Word's marks are counted in, with where each paragraph is.
function* piecesOf(text: RichText): Generator<{ readonly block: number; readonly offset: number; readonly content: string }> {
  for (const [index, block] of text.blocks.entries()) {
    if (isParagraph(block)) {
      let offset = 0;
      for (const { text: own, props } of block.content) {
        if (own !== undefined && !props.deleted && !props.movedFrom) yield { block: index, offset, content: clean(own) };
        offset += own?.length ?? 1;
      }
    } else if (block.type === 'table') {
      for (const { cells } of (block as unknown as Table).rows) for (const cell of cells) yield { block: index, offset: 0,
        content: textOf(cell.content) };
    }
  }
}

function startsOf({ pages, document }: WordLayout): number[] {
  const { blocks } = document.body, before = new Float64Array(blocks.length + 1);
  for (const { block, content } of piecesOf(document.body)) before[block + 1]! += content.length;
  for (let i = 0; i < blocks.length; i++) before[i + 1]! += before[i]!;
  return pages.filter((page) => !page.blank).map(({ start }) => {
    const at = start.tables?.[0] ?? start.at;          // Word's mark is in the table, not in the text beside it
    return before[at.block]! + (blocks[at.block] ? lengthBefore(blocks[at.block]!, at) : 0);
  });
}

// How much text of a block is before a cursor in it. Of a broken row the first cell that goes on counts, which may be a
// merged one that began further up.
function lengthBefore(block: Block, at: Cursor): number {
  let length = 0, after = 0;
  if (isParagraph(block)) {
    let offset = 0;
    for (const { text, props } of block.content) {
      if (text !== undefined && !props.deleted && !props.movedFrom && offset < (at.offset ?? 0)) length += clean(text.slice(0,
        at.offset! - offset)).length;
      offset += text?.length ?? 1;
    }
  } else if (block.type === 'table') {
    const { rows } = block as unknown as Table;
    for (const [r, { cells }] of rows.entries()) {
      for (const [c, { content }] of cells.entries()) {
        const from = at.cells?.find((rest) => rest.row === r && rest.cell === c)?.from, whole = textOf(content).length;
        if (from) {
          const own = textOf({ ...content, blocks: content.blocks.slice(0, from.block) }).length + (content.blocks[from.block]
            ? lengthBefore(content.blocks[from.block]!, from) : 0);
          if (own < whole) return length + after + own;
        }
        if (r < (at.row ?? 0)) length += whole;
        else after += whole;
      }
      if (r === at.row) break;
    }
    if (at.cells?.some((rest) => rest.row === at.row)) length += after; // all text of the row is on the page before
  }
  return length;
}

// ---- following edits ----

// Random edits. After two of three only some pages are asked for, as when somebody types on while the rest is still being laid
// out; after the third all pages have to look like those of the same document laid out anew.
function followsEdits(from: WordLayout, options: WordLayoutOptions): string | undefined {
  let seed = 7, layout = from, done = '';
  const random = (below: number): number => (seed = (seed * 16807) % 2147483647) % below;
  for (let i = 0; i < 12; i++) {
    const { document } = layout, { blocks } = document.body, at = random(blocks.length), block = blocks[at]!,
      kind = ['type', 'insert', 'remove', 'type'][random(4)]!;
    let next = blocks;
    if (kind === 'type' && isParagraph(block)) next = blocks.with(at,
      { ...block, content: [...block.content, run(' some more words that were typed at the end of it')] });
    else if (kind === 'insert') next = blocks.toSpliced(at, 0, paragraph('A new paragraph.'));
    else if (kind === 'remove' && isParagraph(block) && !block.props.section && at < blocks.length - 1) next = blocks.toSpliced(at, 1);
    const edited: WordDocument = { ...document, body: richText(next) };
    done += ` ${kind} at ${at} of ${blocks.length},`;
    layout = layout.update(edited);
    if (i % 3 < 2) { layout.pageAt(random(from.pages.length)); continue; }
    layout.finish();
    const anew = layoutDocument(edited, options).finish();
    if (anew.pages.length !== layout.pages.length) return `${done} ${layout.pages.length} pages, anew ${anew.pages.length}`;
    const differs = anew.pages.findIndex((page, p) => !equal(paintPage(anew.context, page), paintPage(layout.context, layout.pages[p]!)));
    if (differs >= 0) return `${done} page ${differs + 1} differs`;
  }
  return undefined;
}

// ---- all of them ----

const short = (path: string): string => path.replace(/^.*\/corpus\//, '');

// Its message and the first of our files that it went through.
function described({ name, message, stack = '' }: Error): string {
  const place = /((?:src|test)\/[^)\s]+)/.exec(stack.split('\n').slice(1).join('\n'))?.[1] ?? '';
  return `${name}: ${message.slice(0, 120)} ${place}`;
}

if (process.send) {
  process.on('message', ({ path, options }: { path: string; options: Options }) => {
    check(path, options).catch((error: Error): Result => ({ path, error: described(error) })).then((result) => process.send!(result));
  });
  process.send('ready');
} else {
  const { corpus } = await import('../tools/documents.ts'), { LAB } = await import('../tools/corpus/source.ts');
  const { values, positionals: [wanted = ''] } = parseArgs({ allowPositionals: true,
    options: { sample: { type: 'string' }, worst: { type: 'string' }, jobs: { type: 'string' }, all: { type: 'boolean' },
    marked: { type: 'boolean' }, again: { type: 'boolean' }, edits: { type: 'boolean' } } });
  let documents = (await corpus()).filter(({ format, path, password }) => (format === 'docx' || format === 'docm') && !password
    && path.includes(wanted));
  const kept = join(LAB, 'tmp/word-layout/counted.json');
  if (values.again) { const known = new Set(JSON.parse(readFileSync(kept, 'utf8')) as string[]);
    documents = documents.filter(({ path }) => known.has(path)); }
  const size = Number(values.sample ?? 1e9);
  if (documents.length > size) documents = documents.toSorted((a, b) => (a.sha256 < b.sha256 ? -1 : 1)).slice(0, size);
  const waiting = documents.values(), results: Result[] = [];
  await Promise.all(Array.from({ length: Number(values.jobs ?? 3) }, async () => {
    let child: ReturnType<typeof fork> | undefined;
    for (const { path } of waiting) {
      if (!child) { child = fork(import.meta.filename,
        { execArgv: ['--max-old-space-size=1500', '--disable-warning=ExperimentalWarning'],
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'] }); await new Promise((done) => child!.once('message', done)); }
      const own = child;
      results.push(await new Promise<Result>((done) => {
        const end = (result: Result, alive: boolean): void => { clearTimeout(timer); own.removeAllListeners();
          if (!alive) { own.kill('SIGKILL'); child = undefined; } done({ ...result, path }); };
        const timer = setTimeout(() => end({ path, error: 'took more than 40 s' }, false), 40_000);
        own.once('message', (result: Result) => end(result, true)).once('exit', (code, signal) =>
          end({ path, error: `the process ended with ${signal ?? code}` }, false));
        own.send({ path: join(LAB, 'corpus', path), options: values });
      }));
    }
    child?.disconnect();
  }));
  if (!values.again && !wanted && !values.sample) {
    mkdirSync(join(LAB, 'tmp/word-layout'), { recursive: true });
    writeFileSync(kept, JSON.stringify(results.filter(({ pages, error }) => pages !== undefined || error).map(({ path }) => path)));
  }
  report(results, Number(values.worst ?? 25), values.edits === true);
}

function report(results: readonly Result[], worst: number, edits: boolean): void {
  const share = (part: number, whole: number): string => `${((100 * part) / (whole || 1)).toFixed(1)}%`;
  const shareOf = (list: readonly Result[], test: (result: Result) => boolean): string => share(list.filter(test).length, list.length);
  const total = (list: readonly Result[], key: 'right' | 'breaks'): number => list.reduce((sum, result) => sum + (result[key] ?? 0), 0);
  const asMany = ({ pages, expected }: Result): boolean => pages === expected;

  const counted = results.filter(({ pages }) => pages !== undefined), several = counted.filter(({ breaks }) => breaks);
  const failed = Map.groupBy(results.filter(({ error }) => error), ({ error }) => error!);
  const skipped = Map.groupBy(results.filter(({ skipped: why }) => why), ({ skipped: why }) => why!);
  console.log(`${results.length} files, ${counted.length} counted, ${several.length} of them with several pages`);
  for (const [why, list] of skipped) console.log(`    ${list.length} ${why}`);
  console.log(`right number of pages   ${shareOf(counted, asMany)}, of those with several ${shareOf(several, asMany)}`);
  console.log(`pages that begin right  ${share(total(several, 'right'), total(several, 'breaks'))}`);
  console.log(`all pages of a file     ${shareOf(several, ({ right, breaks }) => right === breaks)}`);
  const times = counted.map(({ time = 0, pages = 1 }) => time / pages).sort((a, b) => a - b);
  const timeOf = (part: number): string => `${(times[Math.floor(times.length * part)] ?? 0).toFixed(1)} ms`;
  console.log(`a page takes            ${timeOf(0.5)}, 95% within ${timeOf(0.95)}`);
  const updates = counted.filter(({ update }) => update);
  if (edits) console.log(`edits followed wrongly  ${updates.length}`);
  for (const { path, update } of updates.slice(0, 15)) console.log(`    ${short(path)}   ${update}`);
  console.log(`failed                  ${[...failed.values()].flat().length}`);
  for (const [error, list] of [...failed].sort((a, b) => b[1].length - a[1].length).slice(0, 20)) {
    console.log(`  ${String(list.length).padStart(4)} × ${error}\n         ${short(list[0]!.path)}`);
  }
  const single = counted.filter((result) => !result.breaks && !asMany(result)).sort((a, b) => a.pages! - b.pages!);
  console.log(`one page for Word, more for us: ${single.length}, such as`);
  for (const { path, pages } of single.slice(0, 12)) console.log(`    ${short(path)} (${pages})`);

  console.log('\nWorst');
  const loss = ({ right = 0, breaks = 0, pages = 0, expected = 0 }: Result): number =>
    (breaks - right + Math.abs(pages - expected) * 2) / (breaks + 1);
  const wrong = several.filter((result) => loss(result) > 0).sort((a, b) => loss(b) - loss(a) || a.expected! - b.expected!);
  for (const { path, pages, expected, right, breaks, first } of wrong.slice(0, worst)) {
    console.log(`  ${short(path)}\n      ${pages} pages for ${expected}, ${right} of ${breaks} begin right${first ? `; ${first}` : ''}`);
  }
  console.log('end of the list');
}
