// Compares how many lines a paragraph has with Word itself. A .doc file may keep what Word had measured of each paragraph
// when it was saved ([MS-DOC] calls it reserved; in the description of Word 97's format it is PHE, the height of a
// paragraph): the width of the column, how many lines there are and how high one is, or, if they differ, how high all of
// them are together. About one file in fifty has them, but then for all of its paragraphs. Compared are those that are as
// wide with us, in fonts that the lab has with the same widths.
//
//   ./dev long node test/text-against-heights.corpus.ts --find       looks through all files once and remembers those that have them
//   ./dev node test/text-against-heights.corpus.ts [part of a path] [--hyphens] [--most 40] [--show 20] [--lines] [--heights]
//     --hyphens: only documents that want words divided; --most: files; --lines: shows ours of each that differs;
//     --heights: how high our lines are beside Word's
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { isCfb, readCfb, readStream } from '../src/core/package/cfb.ts';
import { type Hyphenate, hyphenation } from '../src/core/text/hyphenation.ts';
import type { LayoutParagraph, ParagraphLayout } from '../src/core/text/layout.ts';
import { layoutDocument } from '../src/word/layout/index.ts';
import type { WordDocument } from '../src/word/model.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus, readDocument } from '../tools/documents.ts';
import { fonts } from '../tools/environment.ts';
import { PATTERNS, patternsIn } from '../tools/fonts/hyphens.ts';
import { index } from '../tools/lab-fonts.ts';

const { values, positionals: [wanted = ''] } = parseArgs({ allowPositionals: true, options: {
  find: { type: 'boolean' }, hyphens: { type: 'boolean' }, most: { type: 'string', default: '40' }, show: { type: 'string', default: '20' },
  lines: { type: 'boolean' }, heights: { type: 'boolean' }, divide: { type: 'string', default: 'yes' } } });

interface Measured { readonly text: string; readonly width: number; readonly lines?: number; readonly height: number }

const [PAGE, ENTRY, POINT, TWIP] = [512, 13, 12_700, 20];
const FIB = { tables: 10, papx: 0x102, clx: 0x1a2 } as const, WORD_97 = 0xc1;

// What only the letters say: fields, notes and what stands for objects are written differently in a file and a layout.
const lettersOf = (text: string): string => text.replace(/\x13[^\x13-\x15]*\x14/g, '').replace(/[^\p{L}\p{N}]/gu, '');

export function measuredIn(data: Uint8Array): Measured[] {
  if (!isCfb(data)) return [];
  const file = readCfb(data), main = readStream(file, 'WordDocument');
  if (!main || main.length < PAGE) return [];
  const view = new DataView(main.buffer, main.byteOffset, main.byteLength);
  if (view.getUint16(2, true) < WORD_97) return [];
  const table = readStream(file, view.getUint16(FIB.tables, true) & 0x200 ? '1Table' : '0Table');
  if (!table) return [];
  const plc = new DataView(table.buffer, table.byteOffset, table.byteLength), start = view.getUint32(FIB.papx, true), count = (view.getUint32(FIB.papx + 4, true) - 4) / 8;
  const isWide = widePieces(plc, view.getUint32(FIB.clx, true), view.getUint32(FIB.clx + 4, true)), found: Measured[] = [];
  for (let i = 0; i < count; i++) {
    const page = (plc.getUint32(start + 4 * (count + 1) + 4 * i, true) & 0x3fffff) * PAGE, runs = main[page + PAGE - 1] ?? 0;
    for (let k = 0; k < runs; k++) {
      const at = page + 4 * (runs + 1) + ENTRY * k + 1, bits = view.getUint16(at, true), width = view.getInt32(at + 4, true), height = view.getInt32(at + 8, true);
      if (width <= 0 || height <= 0) continue;                   // not measured, or not since it was changed
      const [from, to] = [view.getUint32(page + 4 * k, true), view.getUint32(page + 4 * k + 4, true)], part = main.subarray(from, to);
      const text = lettersOf(new TextDecoder(isWide(from) ? 'utf-16le' : 'windows-1252').decode(part));
      if (text) found.push({ text, width: width / TWIP, height: height / POINT, ...(!(bits & 4) && { lines: bits >> 8 }) });
    }
  }
  return found;
}

// Which places of the file hold two bytes a letter: said by the table of pieces.
function widePieces(table: DataView, start: number, size: number): (at: number) => boolean {
  let at = start;
  while (at < start + size && table.getUint8(at) === 1) at += 3 + table.getUint16(at + 1, true);
  const pieces: [from: number, to: number][] = [];
  if (at < start + size && table.getUint8(at) === 2) {
    const count = (table.getUint32(at + 1, true) - 4) / 12, letter = (i: number): number => table.getUint32(at + 5 + 4 * i, true);
    for (let i = 0; i < count; i++) {
      const place = table.getUint32(at + 5 + 4 * (count + 1) + 8 * i + 2, true);
      if (!(place & 0x40000000)) pieces.push([place, place + 2 * (letter(i + 1) - letter(i))]);
    }
  }
  return (place) => pieces.some(([from, to]) => place >= from && place < to);
}

// ---- which files have them ----

const list = join(LAB, 'cache/heights.json');
interface Listed { readonly path: string; readonly count: number; readonly hyphens: boolean }

async function find(): Promise<void> {
  const documents = (await corpus()).filter(({ format, password, size }) => format === 'doc' && !password && size < 2e7), listed: Listed[] = [];
  let failed = 0;
  for (const { path } of documents) {
    try {
      const count = measuredIn(new Uint8Array(readFileSync(join(LAB, 'corpus', path)))).length;
      if (count) listed.push({ path, count, hyphens: !!((await readDocument({ path: join(LAB, 'corpus', path) })).document as WordDocument).settings?.hyphenation });
    } catch { failed++; }
  }
  writeFileSync(list, JSON.stringify(listed, undefined, 1));
  const divided = listed.filter(({ hyphens }) => hyphens), sum = (some: readonly Listed[]): number => some.reduce((all, { count }) => all + count, 0);
  console.log(`${documents.length} files, ${failed} failed; ${listed.length} have the heights of ${sum(listed)} paragraphs, ${divided.length} of them want hyphens (${sum(divided)})`);
}

// ---- beside ours ----

const same = new Set([...Object.keys(index.families), ...Object.entries(index.aliases).filter(([, { kind }]) => kind === 'metric').map(([name]) => name)].map((name) => name.toLowerCase()));
function patterns(): Hyphenate {
  const { files, languages } = patternsIn(join(LAB, 'cache/font-pack', PATTERNS.name));
  return hyphenation(Object.fromEntries(Object.entries(languages).map(([language, file]) => [language, () => ({ patterns: files.get(file)!.toString('utf8') })])));
}
const textOf = ({ inlines }: LayoutParagraph): string => inlines.map((inline) => ('text' in inline ? inline.text : ' ')).join('');

type Ours = ReadonlyMap<string, { readonly layout: ParagraphLayout; readonly width: number }[]>;
function layoutsOf(document: WordDocument, hyphenate: Hyphenate | undefined): Ours {
  const all = new Map<string, { layout: ParagraphLayout; width: number }[]>(), seen = new Set<unknown>();
  const visit = (value: unknown): void => {
    if (typeof value !== 'object' || value === null || seen.has(value)) return;
    seen.add(value);
    const { type, layout, width } = value as { type?: unknown; layout?: ParagraphLayout; width?: number };
    if (type === 'paragraph' && layout?.lines && width !== undefined) {
      const key = lettersOf(textOf(layout.paragraph)), entry = all.get(key) ?? [];
      all.set(key, entry);
      entry.push({ layout, width });
      return;
    }
    for (const part of Object.values(value)) visit(part);
  };
  visit(layoutDocument(document, { fonts, markup: 'final', ...(hyphenate && { hyphenate }) }).finish().pages);
  return all;
}

interface Tally { count: number; right: number; more: number; fewer: number }

async function compare(): Promise<void> {
  if (!existsSync(list)) throw new Error('First ./dev long node test/text-against-heights.corpus.ts --find');
  const hyphenate = values.divide === 'no' ? undefined : patterns(), tally = new Map<string, Tally>(), high = new Map<string, number>();
  const add = (kind: string, difference: number): void => {
    const one = tally.get(kind) ?? { count: 0, right: 0, more: 0, fewer: 0 };
    tally.set(kind, one);
    one.count++;
    if (difference === 0) one.right++; else if (difference > 0) one.more++; else one.fewer++;
  };
  let shown = 0, other = 0, notFound = 0;
  const listed = (JSON.parse(readFileSync(list, 'utf8')) as Listed[]).filter(({ path, hyphens }) => path.includes(wanted) && (!values.hyphens || hyphens));
  for (const { path, hyphens } of listed.slice(0, Number(values.most))) {
    const full = join(LAB, 'corpus', path), measured = measuredIn(new Uint8Array(readFileSync(full))), before = { ...tally.get('all') };
    const ours = layoutsOf((await readDocument({ path: full })).document as WordDocument, hyphenate);
    for (const { text, width, lines, height } of measured) {
      const all = ours.get(text), one = all?.find((each) => Math.abs(each.width - width) < 0.6);
      if (!all) { notFound++; continue; }
      if (!one) { other++; continue; }
      const { paragraph } = one.layout, families = new Set(paragraph.inlines.flatMap(({ style }) => style.font.latin ?? []));
      if (lines === undefined || [...families].some((family) => !same.has(family.toLowerCase()))) continue;
      const count = one.layout.lines.length, difference = count - lines;
      if (Math.max(count, lines) < 2) continue;                  // says little, and there are very many
      add('all', difference);
      add(hyphens ? 'with hyphens' : 'without', difference);
      add(paragraph.align === 'justify' ? 'justified' : 'not justified', difference);
      add(lines < 4 ? '1 to 3 lines' : lines < 8 ? '4 to 7 lines' : '8 lines and more', difference);
      const own = one.layout.lines[0]!.height, key = `${[...families].join()} ${paragraph.mark.size}: ${own.toFixed(2)} here, ${height.toFixed(2)} there`;
      high.set(key, (high.get(key) ?? 0) + 1);
      if (difference && shown++ < Number(values.show)) {
        const widths = one.layout.lines.map((line) => `\n        ${line.width.toFixed(1)} of ${(width - line.x).toFixed(1)}  ${textOf(paragraph).slice(line.start, line.end)}`);
        console.log(`${count} lines here, ${lines} in Word: ${path}\n        ${[...families].join()} ${paragraph.mark.size} in ${width}, ${paragraph.align ?? 'start'}${values.lines ? widths.join('') : `: ${textOf(paragraph).slice(0, 100)}`}`);
      }
    }
    const { count = 0, right = 0 } = tally.get('all') ?? {}, { count: had = 0, right: hadRight = 0 } = before;
    console.log(`${String(right - hadRight).padStart(5)} of ${String(count - had).padEnd(5)} ${path}${hyphens ? ' (hyphens)' : ''}`);
  }
  console.log(`${listed.length} files; not found ${notFound}, of another width ${other}`);
  for (const [kind, { count, right, more, fewer }] of tally) console.log(`${kind.padEnd(18)} ${right} of ${count} have as many lines (${((100 * right) / count).toFixed(1)}%), ${more} more, ${fewer} fewer`);
  if (values.heights) for (const [key, count] of [...high].sort(([, a], [, b]) => b - a).slice(0, 40)) console.log(String(count).padStart(6), key);
}

await (values.find ? find() : compare());
