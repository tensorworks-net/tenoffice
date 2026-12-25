// Rich Text Format over the corpus:  ./dev node test/rtf.corpus.ts [part of a path] [options]
//
//   (nothing)      every file is read: what failed, what readers warned of, what took longest
//   --round        and what we write of it is read again: every difference, but for those that a file cannot help (ACCEPTED)
//   --look         LibreOffice makes pages of the file and of what we write of it: how far the words are apart
//   --from docx    files of another format of Word, made into RTF: --round compares what they look like
//   --show         prints what is in the document
//   --sample 200   that many files, always the same ones. `--sample all` for every one, which takes long
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { DocumentError } from '../src/core/error.ts';
import type { WordDocument } from '../src/word/model.ts';
import { read as open } from '../src/word/index.ts';
import { read } from '../src/word/rtf/read.ts';
import { write } from '../src/word/rtf/write.ts';
import { matchWords, type Word } from '../tools/compare/words.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus } from '../tools/documents.ts';
import { dice } from './dice.ts';
import { letters } from './libreoffice.ts';
import { looksOf } from './word-looks.ts';
import { outline } from './word-outline.ts';

const { values, positionals: [wanted = ''] } = parseArgs({
  allowPositionals: true, options: { round: { type: 'boolean' }, look: { type: 'boolean' }, show: { type: 'boolean' }, from: { type: 'string', default: 'rtf' }, sample: { type: 'string', default: '200' } },
});

// What reading a file again cannot give back, by the place in the document.
const ACCEPTED: readonly (readonly [RegExp, string])[] = [
  [/^styles\.[^.]+\.paragraph\.outlineLevel$/, 'the headings have their levels whatever their styles say'],
  [/^styles\.[^.]+\.character\.font\b/, 'an entry cannot say that it has no font of its own'],
  [/^fonts\.[^.]+\.charset$/, 'a font that symbols are in is written as a symbol font'],
  [/\.drawing\.id$/, 'drawings are counted, and what is drawn in several ways is written in one'],
  [/^(lists|listDefinitions)\.(pn)?\d+$/, 'lists of old become new ones, which are counted from 1'], [/\.props\.list\.id$/, 'and paragraphs name them'],
  [/\.content\.blocks\.\d+\.props\.width$/, 'a table in a cell does not say that its width is automatic'],
  [/\.color\.system$/, 'the colors of the window are what they are today'],
];

// What RTF has no word for, for files of other formats: of text, which is one run without them, and by the place in the document.
const NO_WORD = /^(language(EastAsian|Complex)?|ligatures|numberForm|numberSpacing|stylisticSets|contextualAlternates|effects|hint|utc|durableId|resolved)$/;
const sayable = (look: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> => JSON.parse(JSON.stringify(look, (key, value: unknown) =>
  (NO_WORD.test(key) ? undefined : typeof value === 'string' ? value.replace(/(T\d\d:\d\d):\d\dZ$/, '$1:00Z') : value))) as Readonly<Record<string, unknown>>;
const UNKNOWN: readonly RegExp[] = [
  /\.props\.fill$/, /\.(overhang|vml)$/, /^settings\.(extra|decimalSymbol|listSeparator|updateFields)$/, /^properties\.status$/, /\.form\.(extra|name)$/, /\.section\.paper$/, /\.section\.gutterSide$/,
  /\.table\.(indent|title|description)$/, /\.rows\.\d+\.hidden$/, /\.cells\.\d+\.formatChange$/, /\.cells\.\d+\.content\..*\.widowControl$/, /\.paragraph\.conditional$/, /\.outline\./, /\.mark\.fill$/, /\.frame\.margin[XY]$/, /\.font\.symbol$/,
  // Drawings are in the colors that they have now, and their lines say what is usual.
  /\.color\.(preset|rgb|changes)$/, /\.line\.(dash|join|head|tail|width|cap|compound|align|miterLimit)$/,
];

// ---- which files ----

const isRtf = (data: Uint8Array): boolean => /^\s*\{\s*\\rtf/.test(new TextDecoder('latin1').decode(data.subarray(0, 64)));
const all = (await corpus()).filter(({ path, format }) => format === values.from && path.includes(wanted)).map(({ path }) => path), roll = dice(1);
for (let i = all.length - 1; i > 0; i--) { const j = roll(i + 1); [all[i], all[j]] = [all[j]!, all[i]!]; }
const files = values.sample === 'all' ? all : all.slice(0, Number(values.sample));

// ---- what is found ----

const found = new Map<string, string[]>();
const note = (what: string, example: string): void => { const list = found.get(what); if (!list) found.set(what, [example]); else if (list.at(-1) !== example) list.push(example); };
const short = (value: unknown): string => (value instanceof Uint8Array ? `${value.length} bytes` : JSON.stringify(value)?.slice(0, 160) ?? 'nothing');

// The header of a metafile has the size that it is shown in, which is made up of other words.
const PLACEABLE = [0xd7, 0xcd, 0xc6, 0x9a], bare = (data: Uint8Array): Uint8Array => (PLACEABLE.every((byte, i) => data[i] === byte) ? data.subarray(22) : data);

const symbolIn = (font: unknown): unknown => (font as { readonly symbol?: string } | undefined)?.symbol;

type Difference = readonly [where: string, one: unknown, other: unknown];
function differences(one: unknown, other: unknown, where = '', out: Difference[] = []): Difference[] {
  if (out.length > 40 || Object.is(one, other) || (typeof one === 'number' && typeof other === 'number' && Math.abs(one - other) < 0.06)) return out;
  if (where.endsWith('.font') && symbolIn(one) !== undefined && symbolIn(one) === symbolIn(other)) return out; // what else it has is not seen
  const isObject = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === 'object' && value !== null;
  if (!isObject(one) || !isObject(other)) out.push([where, one, other]);
  else if (one instanceof Uint8Array && other instanceof Uint8Array) { if (Buffer.compare(bare(one), bare(other))) out.push([where, one, other]); }
  else if (Array.isArray(one) && Array.isArray(other) && one.length !== other.length) {
    const at = one.findIndex((value, i) => JSON.stringify(value) !== JSON.stringify(other[i]));
    out.push([`${where}.length`, one[at], other[at]]);
  } else for (const key of new Set([...Object.keys(one), ...Object.keys(other)])) differences(one[key], other[key], where ? `${where}.${key}` : key, out);
  return out;
}
const kindOf = (where: string): string => where.replace(/\.\d+/g, '.#').replace(/^(styles|headers|comments|listDefinitions|lists|media|fonts)\.[^.]+/, '$1.*');

function round(document: WordDocument, path: string): boolean {
  const again = read(write(document));
  const open = (values.from === 'rtf' ? differences(document, again) : differences(looksOf(document, sayable), looksOf(again, sayable))).filter(([where]) => ![...ACCEPTED.map(([place]) => place), ...(values.from === 'rtf' ? [] : UNKNOWN)].some((place) => place.test(where)));
  for (const [where, one, other] of open) note(`changed: ${kindOf(where)}`, `${path}  ${where}: ${short(one)} → ${short(other)}`);
  return open.length > 0;
}

const wordsIn = (data: Uint8Array): Word[] => letters(data, 'rtf').flatMap(({ page, letters: line }) => {
  const words: Word[] = [];
  let isOpen = false;
  for (const { text, x, y, right, size } of line) {
    if (!text.trim()) { isOpen = false; continue; }
    const last = words.at(-1);
    if (isOpen && last) words[words.length - 1] = { ...last, text: last.text + text, right };
    else words.push({ text, page, x, right, y, size });
    isOpen = true;
  }
  return words;
});
const looks: { readonly path: string; readonly words: number; readonly moved: number; readonly missing: number; readonly examples: readonly string[] }[] = [];
const place = ({ text, page, x, y }: Word): string => `${JSON.stringify(text.slice(0, 40))} on page ${page + 1} at ${x.toFixed(1)} ${y.toFixed(1)}`;

// LibreOffice does some things differently for each program that wrote a file, so ours says that it is by the same one.
const GENERATOR = /\{\\\*\\generator [^{}]*\}/;
function sameGenerator(ours: Uint8Array, theirs: Uint8Array): Uint8Array {
  const latin = new TextDecoder('latin1'), generator = GENERATOR.exec(latin.decode(theirs))?.[0] ?? '';
  return Uint8Array.from(latin.decode(ours).replace(GENERATOR, () => generator), (letter) => letter.charCodeAt(0));
}

function look(data: Uint8Array, document: WordDocument, path: string): void {
  const ours = wordsIn(sameGenerator(write(document), data)), theirs = wordsIn(data), pairs = matchWords(ours, theirs), found = new Set(pairs.map(([, j]) => j));
  const astray = pairs.filter(([i, j]) => { const [a, b] = [ours[i]!, theirs[j]!]; return a.page !== b.page || Math.hypot(a.x - b.x, a.y - b.y) > 1; });
  const examples = [...astray.slice(0, 3).map(([i, j]) => `${place(theirs[j]!)}, now ${place(ours[i]!)}`), ...theirs.filter((_, j) => !found.has(j)).slice(0, 2).map((word) => `${place(word)} is gone`)];
  looks.push({ path, words: theirs.length, moved: astray.length, missing: Math.max(ours.length, theirs.length) - pairs.length, examples });
}

// ---- all of them ----

const times: { readonly ms: number; readonly size: number; readonly path: string }[] = [];
const MOST = 16 * 60_000;                 // a job of 20 minutes is ended without a word, so this one says what it has before
let changed = 0;
for (const [i, path] of files.entries()) {
  if (performance.now() > MOST) { console.log(`time is up after ${i} files of ${files.length}`); break; }
  const data = new Uint8Array(readFileSync(join(LAB, 'corpus', path)));
  if (values.from === 'rtf' && !isRtf(data)) continue;
  const start = performance.now();
  try {
    const document = await open(data, { onWarning: ({ message }) => note(`warning: ${message.replace(/\d+/g, '#')}`, path) });
    times.push({ ms: performance.now() - start, size: data.length, path });
    if (values.show) console.log(`==== ${path}\n${outline(document)}`);
    if (values.round && round(document, path)) changed++;
    if (values.look) look(data, document, path);
  } catch (error) {
    note(error instanceof DocumentError ? `${error.name} ${error.message}` : `NOT A DocumentError: ${error instanceof Error ? error.stack?.split('\n').slice(0, 4).join(' ') : String(error)}`, path);
  }
}

const sum = (numbers: readonly number[]): number => numbers.reduce((total, each) => total + each, 0);
console.log(`${times.length} files of ${all.length}, ${(sum(times.map(({ ms }) => ms)) / 1000).toFixed(1)} s, ${(sum(times.map(({ size }) => size)) / 2 ** 20).toFixed(0)} MB${values.round ? `, ${changed} changed` : ''}`);
for (const [what, examples] of [...found].sort((a, b) => b[1].length - a[1].length).slice(0, 60)) console.log(`\n${examples.length} × ${what}\n  ${examples.slice(0, 4).join('\n  ')}`);
if (looks.length) {
  const total = sum(looks.map(({ words }) => words)), apart = sum(looks.map(({ moved, missing }) => moved + missing));
  console.log(`\n${looks.filter(({ moved, missing }) => !moved && !missing).length} of ${looks.length} look the same; ${((100 * (total - apart)) / Math.max(1, total)).toFixed(2)}% of ${total} words are where they were`);
  for (const { path, words, moved, missing, examples } of looks.filter(({ moved, missing }) => moved || missing).sort((a, b) => (b.moved + b.missing) / (b.words + 1) - (a.moved + a.missing) / (a.words + 1)).slice(0, 25)) console.log(`${String(moved).padStart(7)} moved ${String(missing).padStart(5)} missing of ${words}  ${path}${examples.map((example) => `\n         ${example}`).join('')}`);
}
console.log('\nslowest');
for (const { ms, size, path } of times.sort((a, b) => b.ms - a.ms).slice(0, 8)) console.log(`${ms.toFixed(0).padStart(7)} ms  ${(size / 2 ** 20).toFixed(1)} MB  ${path}`);
