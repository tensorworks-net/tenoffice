// Why our pages end elsewhere than Word's. Every page is laid out from where Word began it, so that a mistake counts once and
// not on all pages after it. If it does not end where Word's does, it is tried a little higher and lower: how many points
// make it right tells what sort of mistake it is.
//
//   ./dev node test/word-reasons.corpus.ts [part of a path] [--worst 60] [--jobs 3] [--reason part of one] [--data ../tmp/x.json]
//
// It takes the files that word-layout.corpus.ts counted the last time. --data writes for every page how much higher or lower the
// text on it could be, and its lines: what rules for heights can be tried on.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { layoutDocument, type WordLayout } from '../src/word/layout/index.ts';
import { layPage } from '../src/word/layout/pages.ts';
import type { ParagraphFormat } from '../src/word/layout/format.ts';
import type { BlockFragment, LaidPage, PageStart, StoryFragment } from '../src/word/layout/types.ts';
import { answer, ask } from './word-layout.common.ts';
import { lengthsOf, wordPages, type WordPages } from './word-marks.ts';

// ---- one file ----

type LineOf = readonly [height: number, natural: number, rule: string, font: string, size: number, inTable: 0 | 1];
interface PageResult {
  readonly page: number;                   // Word's, from 1
  readonly by: number | undefined;         // points it would have to be higher to end as Word's does; 0: it does
  readonly range?: readonly [number, number]; // from how much lower to how much higher it still does
  readonly reason: string;
  readonly text: string;
  readonly room: number;
  readonly lines?: readonly LineOf[];
}
interface Result { readonly pages: readonly PageResult[]; readonly lost: number }

const HIGHER = [0.06, 0.1, 0.2, 0.35, 0.5, 0.75, 1, 1.5, 2, 3, 4, 5, 6.5, 8, 10, 12, 14, 17, 20, 25, 30, 36, 44, 55, 70, 90, 120];
const STEPS = HIGHER.flatMap((by) => [by, -by]);

async function check(path: string, withData: boolean): Promise<Result> {
  const { labFonts } = await import('../tools/lab-fonts.ts'), fonts = labFonts({ likeOffice: true, lineMeasures: 'windows' });
  const { docx } = await import('../src/word/docx/index.ts'), { loadPainters } = await import('../src/core/drawing/paint/load.ts');
  const data = new Uint8Array(readFileSync(path)), word = wordPages(data);
  if (typeof word === 'string') return { pages: [], lost: 0 };
  const document = await docx.read!(data, {}), layout = layoutDocument(document, { fonts, markup: 'final', ...await loadPainters(document) }).finish();
  const { context } = layout, { sections } = context.source, lengthBefore = lengthsOf(document), pages: PageResult[] = [];
  const totals = { pages: word.expected, sections: sections.list.map(() => word.expected) };
  const lay = (start: PageStart, index: number, by: number): LaidPage => layPage(context, by ? { ...sections, list: sections.list.map((section) =>
    ({ ...section, props: { ...section.props, height: section.props.height + by } })) } : sections, start, index, totals);
  // Whether one of our lines begins where Word began a page in the middle of a paragraph.
  const beginsLine = (at: number): boolean => layout.pages.some(({ bands }) => bands.some(({ columns }) => columns.some(({ blocks, from }) =>
    blocks.some((block, i) => {
      const index = from.block + i, before = (offset: number): number => lengthBefore({ at: { block: index, offset } });
      if (block.type === 'table') return before(0) <= at && lengthBefore({ at: { block: index + 1 } }) > at; // not looked into
      return block.type === 'paragraph' && before(0) <= at && lengthBefore({ at: { block: index + 1 } }) >= at
        && block.layout.lines.slice(block.first, block.last).some(({ start: offset }) => before(offset) === at);
    }))));
  const endOf = ({ next }: LaidPage): number => (next ? lengthBefore(next) : Infinity);

  let start = layout.pages[0]!.start, lost = 0;
  for (let index = 0; index < word.starts.length; index++) {
    let page = lay(start, index, 0);
    for (let blanks = 0; page.blank && page.next && blanks < 2; blanks++) page = lay(page.next, index, 0);
    const from = page.start, wanted = word.starts[index]!, tried = (by: number): LaidPage | undefined => {
      const other = lay(from, index, by);
      return endOf(other) === wanted ? other : undefined;
    };
    const ours = endOf(page), by = ours === wanted ? 0 : STEPS.find((step) => (step > 0) === (ours < wanted) && tried(step));
    const right = by === undefined ? undefined : by === 0 ? page : tried(by)!;
    pages.push({
      page: index + 1, by, room: page.body.height, text: ours === wanted ? '' : `ends before "${after(word, ours)}", not "${after(word, wanted)}"`,
      reason: by === 0 ? 'right' : reasonOf(layout, page, right, by, word.inside.has(wanted) && !beginsLine(wanted)),
      ...(withData && right && { range: rangeOf(by!, (step) => tried(step) !== undefined), lines: linesOn(right) }),
    });
    const next = right?.next ?? layout.pages.find(({ start: other }) => lengthBefore(other) === wanted)?.start;
    if (!next) { lost = word.starts.length - index - 1; break; }
    start = next;
  }
  return { pages, lost };
}

const after = ({ text }: WordPages, at: number): string => text.slice(at, at + 24);

// From where to where a page may be higher and stay right, to a hundredth of a point. It is at `by`.
function rangeOf(by: number, isRight: (by: number) => boolean): [number, number] {
  const edge = (way: 1 | -1): number => {
    const first = HIGHER.find((step) => !isRight(by + way * step));
    if (first === undefined) return way * Infinity;
    let good = by + way * (HIGHER[HIGHER.indexOf(first) - 1] ?? 0), bad = by + way * first;
    while (Math.abs(bad - good) > 0.01) {
      const middle: number = (good + bad) / 2;
      if (isRight(middle)) good = middle; else bad = middle;
    }
    return good;
  };
  return [edge(-1), edge(1)];
}

// ---- what is on a page ----

function* blocksOf(story: StoryFragment, inTable = false): Generator<{ block: BlockFragment; inTable: boolean }> {
  for (const block of story.blocks) {
    yield { block, inTable };
    if (block.type === 'table') for (const { cells } of block.rows) for (const { content } of cells) yield* blocksOf(content, true);
  }
  for (const { content } of story.floats) if (content) yield* blocksOf(content, inTable);
}
const allOn = (page: LaidPage): { block: BlockFragment; inTable: boolean }[] =>
  page.bands.flatMap(({ columns }) => columns.flatMap((column) => [...blocksOf(column)]));

const ruleOf = ({ props: { lineSpacing } }: ParagraphFormat): string => (!lineSpacing ? '1'
  : 'multiple' in lineSpacing ? `${Math.round(lineSpacing.multiple * 1000) / 1000}` : 'exactly' in lineSpacing ? 'exactly' : 'at least');

const linesOn = (page: LaidPage): LineOf[] => allOn(page).flatMap(({ block, inTable }) => (block.type !== 'paragraph' ? []
  : block.layout.lines.slice(block.first, block.last).map((line): LineOf => {
    const letters = line.fragments.filter(({ kind }) => kind !== 'object'), style = (letters.toSorted((a, b) => b.height - a.height)[0] ?? line.fragments[0])?.style;
    return [line.height, Math.max(0, ...line.fragments.map(({ height }) => height)), ruleOf(block.format), style?.font.latin ?? '', style?.size ?? 0, inTable ? 1 : 0];
  })));

// The lab has these, but neither Windows nor Office brings them, so nobody knows what Word took instead.
const FREE = /^(Liberation|DejaVu|Noto|Open Sans|Carlito|Caladea|Roboto|Lato|Source |Ubuntu|Gelasio|Linux Lib|Nimbus|FreeS)/;

// The first that holds, from the surest to the vaguest.
function reasonOf({ context }: WordLayout, page: LaidPage, right: LaidPage | undefined, by: number | undefined, otherLines: boolean): string {
  const { next } = right ?? page, blocks = allOn(right ?? page), paragraphs = blocks.flatMap(({ block }) => (block.type === 'paragraph' ? [block] : []));
  const has = (test: (format: ParagraphFormat) => boolean): boolean => paragraphs.some(({ format }) => test(format));
  const sorts: string[] = [];
  if (paragraphs.some(({ layout }) => layout.lines.some(({ fragments }) => fragments.some(({ style }) => FREE.test(style?.font.latin ?? ''))))) sorts.push('fonts Word may not have had');
  if (page.notes.length || page.next?.notes.length) sorts.push('footnotes');
  if (page.bands.some(({ columns }) => columns.some(({ floats }) => floats.length))) sorts.push('floating things');
  if (page.bands.some(({ columns }) => columns.length > 1)) sorts.push('columns');
  if (next?.at.row !== undefined || next?.at.cells) sorts.push('ends in a table');
  else if (blocks.some(({ block }) => block.type === 'table')) sorts.push('a table on it');
  if (has(({ floats }) => floats.length > 0) && !sorts.includes('floating things')) sorts.push('floating things');
  if (paragraphs.some(({ layout: { lines }, first, last }) => lines.slice(first, last).some(({ fragments }) => fragments.some(({ kind, height }) => kind === 'object' && height > 0)))) sorts.push('pictures');
  if (page.section.props.grid?.type && context.document.settings.compatibility.compatibilityMode) sorts.push('a grid');
  if (has(({ props: { lineSpacing } }) => lineSpacing !== undefined && 'multiple' in lineSpacing && lineSpacing.multiple !== 1)) sorts.push('multiples');
  const what = sorts.length ? sorts.join(', ') : 'plain lines';
  if (by === undefined) return `${otherLines ? 'other lines' : 'no height makes it right'}: ${what}`;
  const size = Math.abs(by), way = by > 0 ? 'too high' : 'too low';
  return `${size <= 1 ? 'up to 1 point' : size <= 4 ? 'up to 4 points' : size <= 20 ? 'about a line' : 'more than a line'} ${way}: ${what}`;
}

// ---- all of them ----

if (process.send) {
  answer(({ path, data }: { path: string; data: boolean }) => check(path, data));
} else {
  const { LAB } = await import('../tools/corpus/source.ts');
  const { values, positionals: [wanted = ''] } = parseArgs({ allowPositionals: true, options: { worst: { type: 'string' }, jobs: { type: 'string' },
    reason: { type: 'string' }, data: { type: 'string' } } });
  const kept = join(LAB, 'tmp/word-layout/counted.json');
  if (!existsSync(kept)) throw new Error('Run test/word-layout.corpus.ts --marked first: it writes down which files count');
  const paths = (JSON.parse(readFileSync(kept, 'utf8')) as string[]).filter((path) => path.includes(wanted));
  const pages: (PageResult & { readonly path: string })[] = [], failed: string[] = [];
  let lost = 0;
  await ask(import.meta.filename, paths.map((path) => ({ path: join(LAB, 'corpus', path), data: values.data !== undefined })),
    { jobs: Number(values.jobs ?? 3), seconds: 120 }, ({ path }, result: Result | { error: string }) => {
      const short = path.replace(/^.*\/corpus\//, '');
      if ('error' in result) { failed.push(`${result.error}   ${short}`); return; }
      lost += result.lost;
      pages.push(...result.pages.map((page) => ({ ...page, path: short })));
    });
  if (values.data) writeFileSync(values.data, JSON.stringify(pages));
  const wrong = pages.filter(({ by }) => by !== 0), share = (part: number): string => `${((100 * part) / pages.length).toFixed(1)}%`;
  console.log(`${paths.length} files, ${pages.length} pages with a page after them: ${share(pages.length - wrong.length)} end where Word's do, if they begin there; ${lost} not looked at`);
  for (const line of failed) console.log(`failed: ${line}`);
  for (const [reason, list] of [...Map.groupBy(wrong, ({ reason: one }) => one)].sort((a, b) => b[1].length - a[1].length))
    console.log(`${String(list.length).padStart(5)} in ${new Set(list.map(({ path }) => path)).size} files  ${reason}`);
  const shown = wrong.filter(({ reason }) => reason.includes(values.reason ?? '')).sort((a, b) => (a.reason < b.reason ? -1 : a.reason > b.reason ? 1 : 0));
  for (const { path, page, by, reason, text } of shown.slice(0, Number(values.worst ?? 60))) console.log(`${reason}: ${by ?? '?'}\n      ${path}, page ${page} ${text}`);
}
