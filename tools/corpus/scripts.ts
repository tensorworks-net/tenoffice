// Which documents of the corpus are written in what: Arabic, Hebrew, Thai, Japanese…, so that each can be looked at by
// itself. What has been read is remembered in ~/tenoffice/cache/scripts.json; a run that is stopped goes on from there.
//
//   ./dev long node tools/corpus/scripts.ts                   reads what is new, and says how many there are of each
//   ./dev node tools/corpus/scripts.ts --count                how many there are of each, of those that have been read
//   ./dev node tools/corpus/scripts.ts --list thai            the documents that are mostly Thai
//   ./dev node tools/corpus/scripts.ts --list vertical --format docx
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { isZip, readZip } from '../../src/core/package/zip.ts';
import { corpus, readDocument } from '../documents.ts';
import type { CorpusDocument } from './index.ts';
import { LAB } from './source.ts';

const SCRIPTS = ['Arabic', 'Hebrew', 'Syriac', 'Thaana', 'Devanagari', 'Bengali', 'Gurmukhi', 'Gujarati', 'Oriya', 'Tamil', 'Telugu', 'Kannada', 'Malayalam', 'Sinhala',
  'Thai', 'Lao', 'Khmer', 'Myanmar', 'Tibetan', 'Mongolian', 'Ethiopic', 'Hangul', 'Hiragana', 'Katakana', 'Bopomofo', 'Han'] as const;
const FINDERS = SCRIPTS.map((name) => [name, new RegExp(`\\p{Script=${name}}`, 'gu')] as const);
const OTHERS = /[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}]/gu, FOREIGN = /[\u0590-\u1cff\u2e80-\ud7ff\uf900-\ufaff\ufb1d-\ufdff\ufe70-\ufefc]/;

const count = (text: string, pattern: RegExp): number => text.match(pattern)?.length ?? 0;

// What a text is written in, if at least half of it is and that is some twenty letters: a word of Arabic in an English
// document says nothing about how Arabic documents look.
export function writingOf(text: string): string | undefined {
  if (!FOREIGN.test(text)) return undefined;
  const found = new Map<string, number>(FINDERS.map(([name, pattern]) => [name, count(text, pattern)])), of = (name: string): number => found.get(name) ?? 0;
  const eastAsian = of('Han') + of('Hiragana') + of('Katakana') + of('Hangul') + of('Bopomofo');
  let best = '', most = 0, all = count(text, OTHERS);
  for (const [name, letters] of found) { all += letters; if (letters > most) [best, most] = [name, letters]; }
  if (eastAsian > most || eastAsian === most) [best, most] = ['eastAsian', eastAsian];
  if (most < 20 || most * 2 < all) return undefined;
  if (best === 'eastAsian') {
    if (of('Hangul') > 0.3 * eastAsian) return 'korean';
    return of('Hiragana') + of('Katakana') > 0.05 * eastAsian ? 'japanese' : 'chinese';
  }
  // Letters that Arabic does not have, but Persian and Urdu
  if (best === 'Arabic') return count(text, /[ٹڈڑںےھہ]/g) > 0.02 * most ? 'urdu' : count(text, /[پچژگکی]/g) > 0.02 * most ? 'persian' : 'arabic';
  return best.toLowerCase();
}

// ---- the text of a file ----

const PARTS = /^(?:word\/(?:document|header\d*|footer\d*|footnotes)|xl\/(?:sharedStrings|worksheets\/sheet\d+)|ppt\/slides\/slide\d+|content)\d*\.xml$/;
const VERTICAL = /w:textDirection w:val="(?:tbRl|rl|btLr|lr|tbRlV|rlV|lrV|tbLrV)"|\bvert="(?:eaVert|vert|vert270|wordArtVert|mongolianVert)"|writing-mode="(?:tb|tb-rl|tb-lr|bt-lr)"|textRotation="255"/;
const SPECIAL: readonly (readonly [name: string, pattern: RegExp])[] = [
  ['ruby', /<w:ruby>|<text:ruby[ >]/], ['emphasis', /<w:em w:val="(?!none)|text-emphasize="(?!none)/], ['grid', /<w:docGrid [^>]*w:type="|layout-grid-mode="(?!none)/],
  ['kashida', /w:jc w:val="\w*[kK]ashida/], ['context digits', /w:numFmt w:val="(?:arabic|hindi|thai|ideograph|chinese|japanese|korean|hebrew|taiwan)/],
];

interface Seen { readonly writing?: string; readonly vertical?: boolean; readonly special?: readonly string[] }

function lookAt(xml: string): Seen {
  const writing = writingOf(xml.replace(/<[^>]*>/g, ' ').replace(/&#(x?)([\da-f]+);/gi, (_, hex: string, code: string) => String.fromCodePoint(Math.min(0x10ffff, parseInt(code, hex ? 16 : 10)))));
  const special = SPECIAL.filter(([, pattern]) => pattern.test(xml)).map(([name]) => name);
  return { ...(writing && { writing }), ...(VERTICAL.test(xml) && { vertical: true }), ...(special.length && { special }) };
}

// All texts in what a reader made of a file.
function textsIn(value: unknown, into: string[] = [], key = ''): string[] {
  if (typeof value === 'string') { if (key === 'text' || key === 'value' || key === '') into.push(value); }
  else if (Array.isArray(value)) for (const each of value) textsIn(each, into, typeof each === 'string' ? key : '-');
  else if (value instanceof Map) for (const each of value.values()) textsIn(each, into, '-');
  else if (value && typeof value === 'object' && !ArrayBuffer.isView(value)) for (const [name, each] of Object.entries(value)) textsIn(each, into, name);
  return into;
}

const LARGEST = 6e6, PLAIN = ['csv', 'tsv', 'slk', 'dif'];
async function look({ path, format, password, size }: CorpusDocument): Promise<Seen> {
  if (size > LARGEST || PLAIN.includes(format)) return {};
  const file = join(LAB, 'corpus', path), data = new Uint8Array(readFileSync(file)), decoder = new TextDecoder();
  if (isZip(data) && format !== 'xlsb') return lookAt([...readZip(data)].filter(([name]) => PARTS.test(name)).slice(0, 40).map(([, entry]) => decoder.decode(entry.read())).join('\n'));
  if (data[0] === 0x3c || (data[0] === 0xef && data[3] === 0x3c)) return lookAt(decoder.decode(data));
  const { document } = await readDocument({ path: file, password }), writing = writingOf(textsIn(document).join('\n')), model = JSON.stringify(document, (key, value: unknown) => (ArrayBuffer.isView(value) || key === 'text' ? undefined : value));
  return { ...(writing && { writing }), ...(/"(?:textDirection|direction)":"(?:down|up|eastAsian|horizontalRotated|downRotated|rotated90|rotated270|stacked)"/.test(model) && { vertical: true }) };
}

// ---- all of them ----

const MEMORY = join(LAB, 'cache/scripts.json');
const remembered = (): Record<string, Seen> => (existsSync(MEMORY) ? JSON.parse(readFileSync(MEMORY, 'utf8')) as Record<string, Seen> : {});
function keep(seen: Record<string, Seen>): void {
  writeFileSync(`${MEMORY}.new`, JSON.stringify(seen));
  renameSync(`${MEMORY}.new`, MEMORY);
}

// 'arabic', 'thai', 'japanese'…, or 'vertical', 'ruby', 'emphasis', 'grid', 'kashida'. Those that `run` has seen.
export async function writtenIn(what: string): Promise<CorpusDocument[]> {
  const seen = remembered();
  return (await corpus()).filter(({ sha256 }) => {
    const { writing, vertical, special } = seen[sha256] ?? {};
    return what === 'vertical' ? vertical : writing === what || special?.includes(what);
  });
}

async function run(): Promise<void> {
  const seen = remembered(), documents = await corpus();
  let done = 0, failed = 0;
  for (const document of documents) {
    if (seen[document.sha256]) continue;
    try { seen[document.sha256] = await look(document); } catch { seen[document.sha256] = {}; failed++; }
    if (++done % 500 === 0) { keep(seen); console.log(`${done} read`); }
  }
  keep(seen);
  console.log(`${done} read now, ${failed} of them could not be`);
  tell(seen, documents);
}

function tell(seen: Record<string, Seen>, documents: readonly CorpusDocument[]): void {
  const tally = new Map<string, Map<string, number>>();
  for (const { sha256, format } of documents) {
    const { writing, vertical, special = [] } = seen[sha256] ?? {};
    for (const what of [...(writing ? [writing] : []), ...(vertical ? ['vertical'] : []), ...special]) {
      const formats = tally.get(what) ?? new Map<string, number>();
      tally.set(what, formats.set(format, (formats.get(format) ?? 0) + 1));
    }
  }
  const sum = (formats: ReadonlyMap<string, number>): number => [...formats.values()].reduce((a, b) => a + b, 0);
  for (const [what, formats] of [...tally].sort(([, a], [, b]) => sum(b) - sum(a)))
    console.log(`${what.padEnd(16)}${String(sum(formats)).padStart(5)}  ${[...formats].sort(([, a], [, b]) => b - a).map(([format, many]) => `${format} ${many}`).join(', ')}`);
  console.log(`${documents.filter(({ sha256 }) => seen[sha256]).length} of ${documents.length} read`);
}

if (import.meta.main) {
  const { values: { list, count, format } } = parseArgs({ options: { list: { type: 'string' }, count: { type: 'boolean' }, format: { type: 'string', multiple: true } } });
  if (list) for (const document of await writtenIn(list)) { if (!format || format.includes(document.format)) console.log(document.sha256.slice(0, 10), document.format, document.path); }
  else if (count) tell(remembered(), await corpus());
  else await run();
}
