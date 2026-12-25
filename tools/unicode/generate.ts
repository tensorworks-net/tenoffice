// Packs what layout needs of the Unicode Character Database into src/core/text/unicode/data.ts.
//
//   ./dev node tools/unicode/generate.ts [directory] [version]
//
// Files that are not in the directory (default ~/tenoffice/specs/unicode) are fetched from unicode.org first, those
// for the conformance tests too: test/unicode.corpus.ts reads them from there.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { letterOf } from '../../src/core/text/unicode/table.ts';

const directory = process.argv[2] ?? join(homedir(), 'tenoffice/specs/unicode');
const version = process.argv[3] ?? '17.0.0';
const FILES = [
  'extracted/DerivedBidiClass.txt', 'extracted/DerivedJoiningType.txt', 'BidiBrackets.txt', 'BidiMirroring.txt', 'LineBreak.txt', 'EastAsianWidth.txt',
  'IndicSyllabicCategory.txt', 'IndicPositionalCategory.txt', 'BidiTest.txt', 'BidiCharacterTest.txt', 'auxiliary/LineBreakTest.txt',
];

async function fetchMissing(): Promise<void> {
  mkdirSync(directory, { recursive: true });
  for (const file of FILES) {
    const path = join(directory, basename(file));
    if (existsSync(path)) continue;
    const response = await fetch(`https://www.unicode.org/Public/${version}/ucd/${file}`);
    if (!response.ok) throw new Error(`${file}: ${response.status}`);
    writeFileSync(path, new Uint8Array(await response.arrayBuffer()));
  }
}

const LAST = 0x10ffff;
const read = (name: string): string => readFileSync(join(directory, name), 'utf8');

// The lines of a file as [first, last, value…], those of `@missing` (what holds for everything not listed) first.
function* entries(name: string): Generator<[number, number, ...string[]]> {
  const text = read(name);
  const parse = (line: string): [number, number, ...string[]] => {
    const [range, ...fields] = line.split(';').map((field) => field.trim());
    const [first, last] = range!.split('..');
    return [parseInt(first!, 16), parseInt(last ?? first!, 16), ...fields];
  };
  for (const [, line] of text.matchAll(/^# @missing: (.+)$/gm)) yield parse(line!);
  for (const line of text.split('\n')) {
    const content = line.replace(/#.*/, '').trim();
    if (content) yield parse(content);
  }
}

// The value of a property for every character, by the names in `values`; what is not there becomes the first of them.
function property(file: string, values: readonly string[], long: Readonly<Record<string, string>> = {}): Uint8Array {
  const all = new Uint8Array(LAST + 1);
  for (const [first, last, name] of entries(file)) {
    const value = values.indexOf(long[name!] ?? name!);
    all.fill(Math.max(0, value), first, last + 1);
  }
  return all;
}

function pack(all: Uint8Array): string {
  let runs = '';
  for (let at = 0; at <= LAST; ) {
    let end = at;
    while (end <= LAST && all[end] === all[at]) end++;
    runs += letterOf(all[at]!) + (end - at > 1 ? end - at : '');
    at = end;
  }
  return runs;
}

function table(name: string, comment: string, values: readonly string[], all: Uint8Array): string {
  return `// ${comment}\nexport const ${name} = {\n  values: [${values.map((value) => `'${value}'`).join(', ')}],\n  runs: '${pack(all)}',\n} as const;\n`;
}

await fetchMissing();

const BIDI = ['L', 'R', 'AL', 'EN', 'ES', 'ET', 'AN', 'CS', 'NSM', 'BN', 'B', 'S', 'WS', 'ON', 'LRE', 'LRO', 'RLE', 'RLO', 'PDF', 'LRI', 'RLI', 'FSI', 'PDI'];
const bidi = property('DerivedBidiClass.txt', BIDI, { Left_To_Right: 'L', Right_To_Left: 'R', Arabic_Letter: 'AL', European_Terminator: 'ET', Boundary_Neutral: 'BN' });

// The classes as they are resolved by rule LB1, but for SA, whose words are looked up. Quotation marks are told apart
// by which side they stand on, which rules LB15 and LB19 ask for.
const LINE_BREAK = [
  'AL', 'HL', 'NU', 'SP', 'CM', 'ZWJ', 'ID', 'EB', 'EM', 'NS', 'CJ', 'OP', 'CL', 'CP', 'EX', 'IS', 'SY', 'QU', 'QI', 'QF', 'BA', 'HY', 'HH', 'BB', 'B2', 'GL', 'WJ', 'ZW',
  'IN', 'PR', 'PO', 'SA', 'JL', 'JV', 'JT', 'H2', 'H3', 'RI', 'CB', 'BK', 'CR', 'LF', 'NL', 'AK', 'AP', 'AS', 'VF', 'VI', 'DC', 'XP', 'XA',
];
const lineBreak = property('LineBreak.txt', LINE_BREAK, { Unknown: 'AL' });
for (let c = 0; c <= LAST; c++) {
  const name = LINE_BREAK[lineBreak[c]!];
  const char = c >= 0xd800 && c < 0xe000 ? '\ue000' : String.fromCodePoint(c);
  let resolved = name;
  if (name === 'SA' && /[\p{Mn}\p{Mc}]/u.test(char)) resolved = 'CM';
  else if (name === 'QU' && /\p{Pi}/u.test(char)) resolved = 'QI';
  else if (name === 'QU' && /\p{Pf}/u.test(char)) resolved = 'QF';
  else if (c === 0x25cc) resolved = 'DC';                                            // the dotted circle, an AL that takes part in LB28a
  else if ((name === 'ID' || name === 'AL') && /\p{Cn}/u.test(char) && /\p{Extended_Pictographic}/u.test(char)) resolved = name === 'ID' ? 'XP' : 'XA'; // LB30b
  if (resolved !== name) lineBreak[c] = LINE_BREAK.indexOf(resolved!);
}

const WIDE = ['N', 'W'];
const wide = property('EastAsianWidth.txt', ['N', 'W', 'F', 'H'], { Wide: 'W' }).map((value) => (value ? 1 : 0));

const JOINING = ['U', 'R', 'L', 'D', 'C', 'T'];
const joining = property('DerivedJoiningType.txt', JOINING, { Non_Joining: 'U' });

// Pairs as one string: a character and the one it is exchanged with.
const pairs = (file: string, keep: (fields: string[]) => boolean): string => {
  let text = '';
  for (const [first, , ...fields] of entries(file)) if (/^[0-9A-F]+$/.test(fields[0] ?? '') && keep(fields)) text += String.fromCodePoint(first, parseInt(fields[0]!, 16));
  return text;
};
const quoted = (text: string): string => `'${[...text].map((char) => (/['\\]/.test(char) ? `\\${char}` : char)).join('')}'`;

const output = join(import.meta.dirname, '../../src/core/text/unicode/data.ts');
writeFileSync(output, `// Made by tools/unicode/generate.ts from Unicode ${version}. table.ts says how to read it.
/* eslint-disable */
${table('BIDI_CLASS', 'UAX #9', BIDI, bidi)}
${table('LINE_BREAK', 'UAX #14, resolved by LB1. QI and QF are quotation marks that open and close, DC the dotted circle, XP and XA the ID and AL that may become an emoji', LINE_BREAK, lineBreak)}
${table('EAST_ASIAN_WIDTH', 'UAX #11: W for wide, fullwidth and halfwidth', WIDE, wide)}
${table('JOINING_TYPE', 'How Arabic and its like join: UAX #44', JOINING, joining)}
// Brackets that open, each followed by the one that closes it.
export const BRACKETS = ${quoted(pairs('BidiBrackets.txt', ([, type]) => type === 'o'))};
// Characters that are drawn as their mirror image from right to left, each followed by the character that looks like it.
export const MIRRORS = ${quoted(pairs('BidiMirroring.txt', () => true))};
`);
console.log(`${output}: ${readFileSync(output).length} bytes`);
