// Compares where the lines stand with Word itself, for which there are two sources. Some files have a preview of their first
// page in them that Word made as a metafile, with each line of text at its place (word-thumbnail.ts); previews that do not
// have the text of the file, for it was changed later, are left out. And of some 230 trial documents there are PDFs that Word
// saved (word-pdf.ts), with all their pages.
//
//   ./dev node test/word-positions.corpus.ts [part of a path] [--pdf] [--again] [--show 1] [--steps 40] [--data ../tmp/x.json]
//
// --pdf: the documents with PDFs, instead of those with previews; --again: only the files that had a preview the last time;
// --show: all lines of so many files, the worst first; --steps: the largest differences between one line and the next, by
// what they are of; --data: every line with its place in Word and here, to try rules on.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import { fontsFor } from '../src/core/fonts/index.ts';
import type { ParagraphLayout } from '../src/core/text/layout.ts';
import { loadPainters } from '../src/core/drawing/paint/load.ts';
import { docx } from '../src/word/docx/index.ts';
import type { ParagraphFormat } from '../src/word/layout/format.ts';
import { layoutDocument } from '../src/word/layout/index.ts';
import type { LaidPage, StoryFragment } from '../src/word/layout/types.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus } from '../tools/documents.ts';
import { labFonts } from '../tools/lab-fonts.ts';
import { sameMetrics } from './word-marks.ts';
import { pdfPages, wordPdfs } from './word-pdf.ts';
import { type WordText, wordPage } from './word-thumbnail.ts';

type Line = ParagraphLayout['lines'][number];
// A piece of one of our lines.
interface OurText {
  readonly x: number;
  readonly y: number;                      // of the baseline
  readonly text: string;
  readonly begins: boolean;                // the line
  readonly line: OurLine;
}
interface OurLine {
  readonly place: string;                  // 'body', 'table', 'header', 'float'
  readonly paragraph: ParagraphFormat;
  readonly line: Line;
  readonly nth: number;                    // in its paragraph
}
interface Pair {
  readonly text: string;
  readonly word: { readonly x: number; readonly y: number; readonly end: number };
  readonly ours: { readonly x: number; readonly y: number };
  readonly begins: boolean;                // our line begins with the same letter
  readonly by: OurLine;
  readonly page: number;
}
interface File { readonly path: string; readonly unit: number; readonly pairs: readonly Pair[]; readonly share: number; readonly sameFonts: boolean; readonly mode: number;
  readonly pages?: readonly [ours: number, word: number] }

const clean = (text: string): string => text.replace(/[\s\p{C}\u00ad]/gu, '');

// ---- our lines ----

function* textsIn(story: StoryFragment, x: number, y: number, place: string): Generator<OurText> {
  for (const block of story.blocks) {
    if (block.type === 'table') {
      for (const row of block.rows) {
        for (const { content, turn, x: left, y: top } of row.cells) if (!turn) yield* textsIn(content, x + block.x + left + content.x, y + block.y + top + content.y, 'table');
      }
    } else if (block.type === 'paragraph') {
      const { layout: { lines }, first, last, format } = block, top = y + block.y + block.textTop - (lines[first]?.top ?? 0);
      for (const [i, line] of lines.slice(first, last).entries()) {
        const own = { place, paragraph: format, line, nth: first + i };
        let begins = true;
        for (const { kind, text = '', x: across, baseline } of line.fragments) {
          if ((kind !== 'text' && kind !== 'label') || !clean(text)) continue;
          yield { x: x + block.x + across, y: top + line.top + baseline, text: clean(text), begins, line: own };
          begins = false;
        }
      }
    }
  }
  for (const { content, x: left, y: top } of story.floats) if (content) yield* textsIn(content, x + left + content.x, y + top + content.y, 'float');
}

function* textsOn({ bands, header, footer, notes, turn }: LaidPage): Generator<OurText> {
  if (turn) return;
  for (const { columns } of bands) for (const column of columns) yield* textsIn(column, column.x, column.y, 'body');
  for (const { content } of notes) yield* textsIn(content, content.x, content.y, 'note');
  for (const part of [header, footer]) if (part) yield* textsIn(part.content, part.content.x, part.content.y, 'header');
}

// ---- both together ----

// Word's texts put together to lines: those that follow each other at one height.
function linesOf(texts: readonly WordText[]): WordText[] {
  const lines: WordText[] = [];
  for (const text of texts) {
    if (text.turned) continue;
    const before = lines.at(-1);
    if (before && before.y === text.y && text.x >= before.x && text.x - before.end < 2 * text.size) lines[lines.length - 1] = { ...before, text: before.text + text.text, end: text.end };
    else if (clean(text.text)) lines.push(text);
  }
  return lines;
}

const NEAR = 60;                           // points: short texts are only looked for this close by
function pairsOf(word: readonly WordText[], ours: readonly OurText[], page = 0): { pairs: Pair[]; letters: number; found: number } {
  const all = ours.map(({ text }) => text).join(''), owner: number[] = [], pairs: Pair[] = [];
  ours.forEach(({ text }, i) => { for (let k = 0; k < text.length; k++) owner.push(i); });
  let letters = 0, found = 0, drift = 0; // how much lower ours are by now: texts that are there several times go by it
  for (const { text: whole, x, y, end } of linesOf(word)) {
    const text = clean(whole);
    letters += text.length;
    let best: { at: number; far: number } | undefined;
    for (let at = all.indexOf(text); at >= 0; at = all.indexOf(text, at + 1)) {
      const { x: left, y: base } = ours[owner[at]!]!, far = Math.abs(base - y - drift) + Math.abs(left - x) / 4;
      if (!best || far < best.far) best = { at, far };
    }
    if (!best || (text.length < 4 && best.far > NEAR)) continue;
    found += text.length;
    const own = ours[owner[best.at]!]!, isFirst = owner[best.at - 1] !== owner[best.at];
    drift = own.y - y;
    pairs.push({ text: whole, word: { x, y, end }, ours: { x: isFirst ? own.x : NaN, y: own.y }, begins: own.begins && isFirst, by: own.line, page });
  }
  return { pairs, letters, found };
}

const fonts = labFonts({ likeOffice: true, lineMeasures: 'windows', substitutes: {} });
const pdfs = wordPdfs();
async function check(path: string, usesPdf: boolean): Promise<File | undefined> {
  const pdf = usesPdf ? pdfs.get(path) : undefined, data = new Uint8Array(readFileSync(join(LAB, 'corpus', path)));
  if (!pdf && (data.length > 2e7 || !/thumbnail\.[ew]mf/i.test(Buffer.from(data.buffer, data.byteOffset, data.length).toString('latin1')))) return undefined;
  const document = await docx.read!(data, {}), own = fontsFor(document, fonts), mode = Number(document.settings.compatibility.compatibilityMode ?? 12);
  const layout = layoutDocument(document, { fonts: own, markup: 'final', ...await loadPainters(document) }), parts: ReturnType<typeof pairsOf>[] = [];
  let unit = PDF_UNIT, pages: File['pages'];
  if (pdf) {
    const word = await pdfPages(pdf);
    for (const [i, texts] of word.entries()) {
      const page = layout.pageAt(i);
      if (page) parts.push(pairsOf(texts, [...textsOn(page)], i));
    }
    pages = [layout.finish().pages.length, word.length];
  } else {
    const page = layout.pageAt(0), word = page && wordPage(data, page.width, own);
    if (!word) return undefined;
    unit = word.unit;
    parts.push(pairsOf(word.texts, [...textsOn(page)]));
  }
  const pairs = parts.flatMap((part) => part.pairs), families = new Set(pairs.flatMap(({ by }) => by.line.fragments.map(({ style }) => style.font.latin ?? '')));
  const share = sumOf(parts, ({ found }) => found) / (sumOf(parts, ({ letters }) => letters) || 1);
  return { path, unit, pairs, share, sameFonts: [...families].every((name) => !name || sameMetrics(name)), mode, ...(pages && { pages }) };
}
const PDF_UNIT = 0.12;                     // finer than that nothing is to be learned
const sumOf = <T>(list: readonly T[], value: (one: T) => number): number => list.reduce((sum, one) => sum + value(one), 0);

// ---- what comes of it ----

const { values, positionals: [wanted = ''] } = parseArgs({ allowPositionals: true, options: { again: { type: 'boolean' }, pdf: { type: 'boolean' }, show: { type: 'string' }, steps: { type: 'string' }, data: { type: 'string' } } });
const ruleOf = ({ props: { lineSpacing } }: ParagraphFormat): string => (!lineSpacing ? '1' : 'multiple' in lineSpacing ? `${Math.round(lineSpacing.multiple * 10000) / 10000}`
  : 'exactly' in lineSpacing ? `=${lineSpacing.exactly}` : `>${lineSpacing.atLeast}`);
const middle = (list: readonly number[]): number => list.toSorted((a, b) => a - b)[list.length >> 1] ?? 0;
const percent = (part: number, of: number): string => `${((100 * part) / (of || 1)).toFixed(1)}%`;
const off = ({ ours, word }: Pair): number => ours.y - word.y;

const list = join(LAB, 'tmp/word-layout/previews.json'), known = values.again && existsSync(list) ? new Set(JSON.parse(readFileSync(list, 'utf8')) as string[]) : undefined;
const files: File[] = [], seen = new Set<string>();
for (const { path, sha256, password } of await corpus()) {
  if (!/\.(docx|docm|dotx|dotm)$/i.test(path) || password || !path.includes(wanted) || (values.pdf ? !pdfs.has(path) : known && !known.has(path)) || seen.has(sha256)) continue;
  seen.add(sha256);
  try {
    const file = await check(path, values.pdf === true);
    if (file) files.push(file);
  } catch (error) { console.log(`failed: ${path} ${String(error).slice(0, 120)}`); }
}
if (!known && !wanted && !values.pdf) writeFileSync(list, JSON.stringify(files.map(({ path }) => path)));
const fitting = files.filter(({ share, pairs }) => (share > 0.8 || values.pdf) && pairs.length > 1), lines = fitting.flatMap(({ pairs }) => pairs);
console.log(values.pdf ? `${files.length} files with a PDF of Word's, ${files.filter(({ pages }) => pages![0] === pages![1]).length} with as many pages: ${lines.length} lines, `
  + `${percent(sumOf(files, ({ share }) => share), files.length)} of their text on the right page` : `${files.length} files with a metafile of Word's, ${fitting.length} of them with the text they have now: ${lines.length} lines`);
console.log(`${percent(lines.filter(({ begins }) => begins).length, lines.length)} of the lines begin with the same letter`);
for (const limit of [0.5, 1, 2]) console.log(`${percent(fitting.reduce((sum, { pairs, unit }) => sum + pairs.filter((pair) => Math.abs(off(pair)) <= limit * unit + 1e-6).length, 0), lines.length)} are within ${limit} of Word's pixels of their height on the page`);
const worst = fitting.map((file) => ({ file, by: middle(file.pairs.map((pair) => Math.abs(off(pair)))) })).sort((a, b) => b.by - a.by);
for (const { file: { path, unit, pairs, sameFonts, mode, pages, share }, by } of worst) {
  console.log(`${by.toFixed(2).padStart(7)} of ${unit.toFixed(2)}  ${String(pairs.length).padStart(3)} lines, first ${off(pairs[0]!).toFixed(2)}, last ${off(pairs.at(-1)!).toFixed(2)}, ${pairs.filter(({ begins }) => !begins).length} begin elsewhere, mode ${mode}${sameFonts ? '' : ', other fonts'}${pages ? `, ${pages.join(' of ')} pages, ${percent(share, 1)} there` : ''}  ${basename(path)}`);
}
const described = ({ by: { paragraph, line, place, nth }, text }: Pair): string =>
  `${place}${nth ? '' : ' first'} ${ruleOf(paragraph)} ${line.fragments[0]?.style.font.latin} ${line.fragments[0]?.style.size} h ${line.height.toFixed(2)} "${text.trim().slice(0, 30)}"`;
for (const { file: { path, pairs, pages } } of worst.slice(0, Number(values.show ?? 0))) {
  console.log(`\n${path}`);
  for (const pair of pairs) console.log(`${pages ? String(pair.page + 1).padStart(3) : ''}${pair.word.y.toFixed(2).padStart(8)}${pair.ours.y.toFixed(2).padStart(8)}${off(pair).toFixed(2).padStart(7)} x${(pair.ours.x - pair.word.x).toFixed(2).padStart(7)}${pair.begins ? ' ' : '*'} ${described(pair)}`);
}
if (values.steps) {
  const steps = fitting.flatMap(({ path, pairs, unit }) => pairs.slice(1).flatMap((pair, i) => {
    const before = pairs[i]!, error = off(pair) - off(before);
    return pair.page === before.page && pair.word.y > before.word.y && pair.by.place === before.by.place && Math.abs(error) > unit ? [{ path, before, pair, error }] : [];
  })).sort((a, b) => Math.abs(b.error) - Math.abs(a.error));
  console.log(`\n${steps.length} steps from one line to the next are off by more than a pixel`);
  for (const { path, before, pair, error } of steps.slice(0, Number(values.steps))) console.log(`${error.toFixed(2).padStart(7)} ${basename(path)}\n          ${described(before)}\n          ${described(pair)}`);
}
if (values.data) {
  writeFileSync(values.data, JSON.stringify(fitting.map(({ path, unit, pairs, mode, sameFonts }) => ({ path, unit, mode, sameFonts, lines: pairs.map(({ text, word, ours, begins, page, by: { place, paragraph: { props, borders }, line, nth } }) =>
    ({ text: text.slice(0, 20), page, word, ours, begins, place, nth, height: line.height, baseline: line.baseline, rule: props.lineSpacing, before: props.spaceBefore, after: props.spaceAfter, contextual: props.contextualSpacing, bordered: borders !== undefined,
      style: props.style, runs: line.fragments.map(({ kind, height, baseline, style }) => [kind, height, baseline, style.font.latin, style.size]) })) }))));
}
