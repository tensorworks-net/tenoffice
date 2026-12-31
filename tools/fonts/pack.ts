// Makes a directory of fonts that an application puts on its server, for core/fonts/web.ts: the open fonts of the lab,
// divided so that a page loads only the letters it needs.
//
//   ./dev long node tools/fonts/pack.ts ~/tenoffice/font-pack           all, in some minutes
//   ./dev node tools/fonts/pack.ts ~/tenoffice/tmp/try --only Carlito,Caladea
//   ./dev node tools/fonts/pack.ts ~/tenoffice/tmp/try --only Carlito --usual 'Poppins,Lora'       these without their rare characters
//   ./dev node tools/fonts/pack.ts ~/tenoffice/font-pack --plan       only says what would be in it
//
// In it are `index.json`, which is loaded first and has to be asked for anew each time; a directory named by what is in
// it, whose files never change; and LICENSES.txt, which has to be passed on with them. Needs Python with uharfbuzz.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { gzipSync } from 'node:zlib';
import { FontError, type FontFile, readFonts } from '../../src/core/fonts/files/index.ts';
import { writeWidths } from '../../src/core/fonts/office-fonts.ts';
import { type FaceStyle, fileOf, type FontPack, hyphensFile, namesFile, type PackedFace, slicesFile, writeSlices } from '../../src/core/fonts/pack.ts';
import { FONT_NAMES } from '../../src/ui/text/fonts.ts';
import { fetchSource, LAB, type Source } from '../corpus/source.ts';
import { index as lab, root } from '../lab-fonts.ts';
import { PATTERNS, patternsIn } from './hyphens.ts';
import { type License, noticeOf } from './licenses.ts';
import { drawNames } from './names.ts';
import { isRare, type Piece, piecesOf } from './pieces.ts';
import { setsOf } from './sets.ts';
import { toWoff } from './woff.ts';

const POPULAR = `Archivo Black, Barlow, Barlow Condensed, DM Sans, Figtree, Geist, IBM Plex Sans, Inter, Josefin Sans, Karla, Lexend, Manrope, Mulish, Nunito,
  Oswald, Outfit, Plus Jakarta Sans, Poppins, PT Sans, Public Sans, Quicksand, Raleway, Space Grotesk, Urbanist, Work Sans,
  Bitter, Cinzel, Cormorant Garamond, Crimson Pro, DM Serif Display, Fraunces, IBM Plex Serif, Instrument Serif, Libre Baskerville, Lora, Merriweather, Playfair Display, PT Serif, Roboto Slab, Spectral, Zilla Slab,
  Abril Fatface, Alfa Slab One, Bangers, Bebas Neue, Comfortaa, Fredoka, Lobster, Luckiest Guy, Orbitron, Permanent Marker, Press Start 2P, Righteous, Special Elite, Syne, Unbounded,
  Amatic SC, Architects Daughter, Caveat, Dancing Script, Great Vibes, Indie Flower, Kalam, Pacifico, Patrick Hand, Sacramento, Satisfy, Shadows Into Light,
  Courier Prime, Fira Code, Geist Mono, IBM Plex Mono, JetBrains Mono, Roboto Mono, Space Mono`;

// Besides the lab's fonts, which LibreOffice draws the references with and which therefore stay as they are: free ones
// for Palatino, Bookman, Century Gothic, Century Schoolbook, Monotype Corsiva and Arial Narrow, instead of those under the AGPL.
const MORE: readonly Source[] = [
  { name: 'texgyre', license: 'GUST-Font-License', deb: 'fonts-texgyre', flatten: true, include: ['**/texgyre{pagella,bonum,adventor,schola,chorus,heroscn}-*.otf', '**/copyright'] },
  // The hand that Excalidraw draws with (visio/excalidraw). It says its license itself.
  { name: 'excalifont', license: 'OFL-1.1', include: ['*.woff2'], urls: ['https://excalidraw.nyc3.cdn.digitaloceanspaces.com/fonts/Excalifont-Regular.woff2'] },
  // What people choose for its look, so that a menu of fonts has more than Office's. Of variable ones a regular and a bold.
  { name: 'google-fonts', license: 'OFL-1.1 or Apache-2.0', flatten: true, include: [`{ofl,apache}/{${POPULAR.toLowerCase().replaceAll(/[ \n]/g, '')}}/*{-Regular,-Bold,-Italic,-BoldItalic,],IntoLight}.ttf`],
    git: { url: 'https://github.com/google/fonts', commit: 'ba5b6e57f9ba58c967fbe54dafb5eaa12fcc77c9' } },
  // How often each character is used, as Google found on the web: its division of Chinese, Japanese and Korean fonts.
  { name: 'slices', license: 'Apache-2.0', include: ['*.txt'], urls: ['japanese', 'korean', 'simplified-chinese', 'traditional-chinese'].map((name) =>
    `https://raw.githubusercontent.com/googlefonts/nam-files/533d55837754572ad40588fc1821c21adbf65b3e/slices/${name}_default.txt`) },
];

// Others of Office's fonts whose names are drawn, besides those in a menu: what its themes are in, and what documents often name.
const IN_DOCUMENTS = ['Aptos Display', 'Aptos Narrow', 'Arial Black', 'Candara', 'Century', 'Constantia', 'Corbel', 'Franklin Gothic Medium', 'Gill Sans MT', 'Helvetica', 'Impact', 'Rockwell', 'Tw Cen MT'];

// Twins of others in the pack, and what nobody asks for by name.
const LEFT_OUT = /^(Arimo|Tinos|Cousine|Noto Color Emoji|Amiri Quran|DejaVu Math TeX Gyre|DejaVu (Sans|Serif) Condensed|Noto Sans Mono CJK.*|Noto (Sans|Serif) CJK HK)$/;
// Those that have to do for the most common fonts of Office, with the same widths: these are known before the font is there.
const WITH_WIDTHS = new Set(['Carlito', 'Caladea', 'Liberation Sans', 'Liberation Serif', 'Liberation Mono', 'Gelasio']);
// By language, for fonts in which each character is looked for among many files.
const SLICED: Readonly<Record<string, readonly [piece: string, slices: string]>> = {
  JP: ['jpan', 'japanese'], KR: ['kore', 'korean'], SC: ['hans', 'simplified-chinese'], TC: ['hant', 'traditional-chinese'],
};
const SLICED_FAMILY = / CJK (JP|KR|SC|TC)$/;
// What web.ts can ask for: Office's usual ligatures, and what the letters of a script need. No small capitals, old figures or
// other forms of letters: they would add a tenth to every font, and hardly a document has them.
const FEATURES = ['ccmp', 'locl', 'rlig', 'rclt', 'calt', 'clig', 'liga', 'abvm', 'blwm', 'curs', 'dist', 'kern', 'mark', 'mkmk',
  'isol', 'fina', 'fin2', 'fin3', 'medi', 'med2', 'init', 'nukt', 'akhn', 'rphf', 'rkrf', 'pref', 'blwf', 'abvf', 'half', 'pstf', 'vatu', 'cjct', 'cfar', 'pres', 'abvs', 'blws',
  'psts', 'haln', 'ssty', 'dtls', 'flac', 'rtlm'];
// The fonts for Chinese, Japanese and Korean have the characters of all of them: here each is for one language.
const EAST_ASIAN_FEATURES = FEATURES.filter((name) => name !== 'locl');
const COMMON = 25, RARE = 56;              // characters in a file: with twice as many a page is a fifth larger
const EAST_ASIA = 0x3000, NORMAL_WIDTH = 5;
const STYLES = ['r', 'b', 'i', 'z'] as const;

const { values: options, positionals: [target] } = parseArgs({ allowPositionals: true, options: { only: { type: 'string' }, usual: { type: 'string' }, plan: { type: 'boolean' } } });
if (!target) throw new Error('Say where to put it');
const usual = options.usual?.split(',') ?? [], only = options.only || usual.length ? [...options.only?.split(',') ?? [], ...usual] : undefined;
const sources = join(LAB, 'cache/font-pack');
for (const source of [...MORE, PATTERNS]) await fetchSource(source, { target: sources, log: console.log, finish: unpacked });

// Fonts that are only to be had as they go to browsers, as plain ones beside them, and variable ones as those that are made of them.
async function unpacked(directory: string): Promise<void> {
  const python = async (what: string, ...given: string[]): Promise<void> => {
    const process = spawn(join(LAB, 'venv/bin/python'), ['-I', ...given], { stdio: ['ignore', 'ignore', 'inherit'] });
    const code = await new Promise((done) => { process.on('close', done); });
    if (code !== 0) throw new Error(`${what} could not be unpacked`);
  };
  const files = readdirSync(directory);
  for (const name of files.filter((file) => file.endsWith('.woff2'))) {
    const program = 'import sys; from fontTools.ttLib import TTFont; font = TTFont(sys.argv[1], recalcTimestamp=False); font.flavor = None; font.save(sys.argv[2])';
    await python(name, '-c', program, join(directory, name), join(directory, name.replace(/woff2$/, 'ttf')));
  }
  if (files.some((file) => file.endsWith('].ttf'))) await python('Variable fonts', join(import.meta.dirname, 'instances.py'), directory);
}

// ---- which fonts ----

interface Face {
  readonly family: string;
  readonly style: FaceStyle;
  readonly file: string;
  readonly index: number;
  readonly font: FontFile;
}
interface Family { readonly license: License; readonly copyright: string; readonly reserved: boolean; readonly faces: Map<FaceStyle, Face> }

const families = new Map<string, Family>(), refused = new Map<string, string>();
const files = [...new Set(Object.entries(lab.families).filter(([family]) => !only || only.includes(family)).flatMap(([, { faces }]) => faces.map(({ file }) => join(root, file))))];
const more = ['texgyre', 'excalifont', 'google-fonts'].flatMap((name) => readdirSync(join(sources, name)).filter((file) => /\.[ot]tf$/.test(file)).map((file) => join(sources, name, file)));
for (const file of [...files, ...more]) {
  let fonts: FontFile[];
  try { fonts = readFonts(readFileSync(file)); } catch (error) { if (error instanceof FontError) continue; throw error; }
  for (const [index, font] of fonts.entries()) {
    const [family, style] = calledIn(font);
    if (LEFT_OUT.test(family) || (only && !only.includes(family))) continue;
    const { license, copyright, said, reserved } = noticeOf(family, font.table('name'));
    if (!license || !font.measures.embeddable) { refused.set(family, said.slice(0, 100)); continue; }
    let known = families.get(family);
    if (!known) families.set(family, (known = { license, copyright, reserved, faces: new Map() }));
    if (!known.faces.has(style)) known.faces.set(style, { family, style, file, index, font });
  }
}

// The family and style of a font as the index has them. By its older names 'Inconsolata Bold' is a family, and 'TeXGyreSchola'
// one without spaces; by the newer ones all weights are of one family, of which a document can only ask for two.
function calledIn({ names: { family, typographicFamily }, measures: { weight, stretch, bold, italic } }: FontFile): readonly [family: string, style: FaceStyle] {
  const isUsual = (weight === 400 || weight === 700) && stretch === NORMAL_WIDTH, isSame = family === typographicFamily.replaceAll(' ', '');
  const isBold = bold || (isUsual && weight === 700), isItalic = italic || (isUsual && / Italic$/.test(family));
  return [isUsual || isSame ? typographicFamily : family, isBold ? (isItalic ? 'z' : 'b') : isItalic ? 'i' : 'r'];
}

// ---- how they are divided ----

const slices = new Map<string, readonly (readonly number[])[]>(); // by the name of the piece
function slicesOf(family: string, characters: ReadonlySet<number>): readonly [name: string, slices: readonly (readonly number[])[]] | undefined {
  const [name, file] = SLICED[SLICED_FAMILY.exec(family)?.[1] ?? ''] ?? [];
  if (!name) return undefined;
  let known = slices.get(name);
  if (!known) {
    // What the alphabets of all fonts have is left to them. The most frequent come last in the file.
    const letters = new Set(piecesOf(characters, 'text').filter((piece) => /^(latin|greek|cyrillic)/.test(piece.name)).flatMap((piece) => [...piece.characters]));
    const text = readFileSync(join(sources, 'slices', `${file}_default.txt`), 'utf8');
    known = text.split(/^subsets \{/m).slice(1).map((part) => [...part.matchAll(/codepoints: (\d+)/g)].map(([, code]) => Number(code))
      .filter((code) => characters.has(code) && !letters.has(code))).reverse().flatMap((part, i) => (i ? chunks(part, part.length < 2 * COMMON + 10 ? COMMON : RARE) : [part]));
    slices.set(name, known);
  }
  return [name, known];
}

function chunks<T>(list: readonly T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
}

interface Part { readonly face: Face; readonly file: string; readonly characters: readonly number[]; readonly raw: string }

const parts: Part[] = [], cuts: { readonly face: Face; readonly pieces: readonly Piece[] }[] = [];
const out = resolve(target), fresh = `${out}.part`, temporary = `${out}.raw`, pack = { version: 'files' };

for (const [family, { faces }] of [...families].sort(([a], [b]) => (a < b ? -1 : 1))) {
  for (const style of STYLES) {
    const face = faces.get(style);
    if (!face) continue;
    const characters = new Set(Array.from(face.font.characters(), ([code]) => code)), [sliced, own = []] = slicesOf(family, characters) ?? [];
    // What is seldom, all fonts for Chinese, Japanese and Korean have alike: one for each look is enough.
    const pieces = piecesOf(characters, / Math$/.test(family) ? 'formulas' : 'text', new Set(own.flat()))
      .filter(({ name }) => (!sliced || sliced === 'hans' || !name.startsWith('other')) && !(usual.includes(family) && isRare(name)));
    const add = (codes: Iterable<number>, name: string, slice?: number): void => {
      const file = fileOf(pack, family, style, name, slice);
      parts.push({ face, file, characters: [0x20, 0xa0, ...codes], raw: join(temporary, `${parts.length}.font`) });
    };
    const all = (piece: Piece | undefined): number[] => (piece ? [...piece.characters, ...all(pieces.find(({ name }) => name === piece.includes))] : []);
    for (const piece of pieces) add(all(piece), piece.name);
    own.forEach((codes, i) => add(codes, sliced!, i));
    cuts.push({ face, pieces: [...pieces, ...(sliced ? [{ name: sliced, characters: coarse(own.flat()) }] : [])] });
  }
}

const there = new Set(cuts.flatMap(({ pieces }) => pieces.flatMap(({ characters }) => [...characters])));
const lost = new Set(cuts.flatMap(({ face }) => Array.from(face.font.characters(), ([code]) => code)).filter((code) => code >= 0x20 && !there.has(code)));
console.log(`characters that no file has: ${[...lost].map((code) => code.toString(16)).join(' ')}`);

const { sets, covers: all } = setsOf(cuts.map(({ pieces }) => pieces)), covers: string[] = [], packed: Record<string, Partial<Record<FaceStyle, PackedFace>>> = {};
for (const [i, { face: { family, style, font } }] of cuts.entries()) {
  const cover = JSON.stringify(all[i]), entry = (packed[family] ??= {}), measures = measuresOf(font);
  if (!covers.includes(cover)) covers.push(cover);
  entry[style] = [covers.indexOf(cover), isLikeRegular(measures, entry.r?.[1]) ? '' : measures, WITH_WIDTHS.has(family) ? writeWidths(font) : averageOf(font)];
}

// Which characters exactly are in the slices, their list says when it is there. For the index the blocks of 256 are enough in
// which there are any of East Asia.
function coarse(codes: readonly number[]): ReadonlySet<number> {
  const blocks = new Set(codes.filter((code) => code >= EAST_ASIA).map((code) => code >> 8));
  return new Set([...codes, ...[...blocks].flatMap((block) => Array.from({ length: 256 }, (_, i) => (block << 8) + i))]);
}

function measuresOf({ measures: m }: FontFile): string {
  return [m.unitsPerEm, m.ascent, m.descent, m.lineGap, m.across.ascent, m.across.descent, m.across.lineGap, m.underlinePosition, m.underlineThickness, m.strikePosition,
    m.xHeight, m.capHeight, m.eastAsian ? 1 : 0].map(Math.round).join(' ');
}
// Lines are as high as in the regular one: where a stroke below them is, does not matter until the font is there.
function isLikeRegular(measures: string, regular: string | undefined): boolean {
  return measures.split(' ').slice(0, 7).join() === regular?.split(' ').slice(0, 7).join();
}
function averageOf(font: FontFile): number {
  const letters = Array.from('abcdefghijklmnopqrstuvwxyz', (char) => font.advance(font.glyph(char.charCodeAt(0))));
  return Math.round(letters.reduce((sum, width) => sum + width, 0) / 26);
}

const hyphens = patternsIn(join(sources, PATTERNS.name));
const index = (version: string): FontPack => ({ version, sets, covers: covers.map((cover) => JSON.parse(cover)),
  slices: Object.fromEntries([...slices].map(([name, own]) => [name, own.length])), families: packed, hyphens: hyphens.languages, names: true });
const kilobytes = (bytes: number): string => `${(bytes / 1024).toFixed(1)} KB`, zipped = (value: unknown): string => kilobytes(gzipSync(JSON.stringify(value), { level: 9 }).length);
console.log(`index ${kilobytes(JSON.stringify(index('0123456789')).length)}, compressed ${zipped(index('0123456789'))}: ${sets.length} sets ${zipped(sets)}, ${covers.length} covers ${zipped(covers)}, families ${zipped(packed)}, languages ${zipped(hyphens.languages)}`);
console.log(`left out for their license:\n${[...refused, ...hyphens.refused].map(([family, said]) => `  ${family}: ${said}`).join('\n')}`);
if (options.plan) process.exit();

// ---- making them ----

for (const directory of [fresh, temporary]) await rm(directory, { recursive: true, force: true });
await mkdir(temporary, { recursive: true });

const python = join(LAB, 'venv/bin/python'), byFace = Map.groupBy(parts, ({ face }) => face);
await Promise.all(Array.from({ length: 3 }, async (_, worker, some = [...byFace].filter((_, i) => i % 3 === worker)) => {
  const process = spawn(python, ['-I', join(import.meta.dirname, 'subset.py')], { stdio: ['pipe', 'ignore', 'inherit'] });
  const done = new Promise<void>((resolve, reject) => process.on('exit', (code) => (code ? reject(new Error(`subset.py ended with ${code}`)) : resolve())));
  process.stdin.end(some.map(([{ family, file, index }, own]) => `${JSON.stringify({ file, index, features: SLICED_FAMILY.test(family) ? EAST_ASIAN_FEATURES : FEATURES,
    pieces: own.map(({ raw, characters }) => ({ out: raw, characters: [...new Set(characters)] })) })}\n`).join(''));
  await done;
}));

// By their places in the list that was asked for: with others added at its end, those that were there stay the same to the byte.
const hash = createHash('sha256'), numbers = new Map((only ?? [...families.keys()]).map((family, i) => [family, i + 1]));
const written = new Map<string, number>();
for (const { face: { family, style, font }, file, raw } of parts) {
  const { copyright, reserved, license } = families.get(family)!, look = { r: 'Regular', b: 'Bold', i: 'Italic', z: 'Bold Italic' }[style];
  // A changed font may not go by a name that its makers have reserved. Nobody gets to see the names in these files.
  const name = reserved ? `Web Font ${numbers.get(family)}` : font.names.family;
  const data = toWoff(await readFile(raw), new Map([[0, copyright], [1, name], [2, look], [4, `${name} ${look}`], [6, `${name}-${look}`.replaceAll(' ', '')],
    [13, `Part of the original font. License: ${license}`]]));
  hash.update(file).update(data);
  written.set(file, data.length);
  await mkdir(dirname(join(fresh, file)), { recursive: true });
  await writeFile(join(fresh, file), data);
}
await rm(temporary, { recursive: true });
for (const [name, own] of slices) await writeFile(join(fresh, slicesFile(pack, name)), JSON.stringify(writeSlices(own)));

for (const [name, data] of hyphens.files) {
  hash.update(data);
  await writeFile(join(fresh, hyphensFile(pack, name)), data);
}
const names = JSON.stringify(drawNames([...families.keys(), ...FONT_NAMES, ...IN_DOCUMENTS], new Map([...families].flatMap(([family, { faces }]) => (faces.has('r') ? [[family, faces.get('r')!.font]] : [])))));
hash.update(names);
await writeFile(join(fresh, namesFile(pack)), names);
const version = hash.digest('hex').slice(0, 10);
await rename(join(fresh, pack.version), join(fresh, version));
await writeFile(join(fresh, 'index.json'), JSON.stringify(index(version)));
await writeFile(join(fresh, 'LICENSES.txt'), licenses());
await rm(out, { recursive: true, force: true });
await rename(fresh, out);

// ---- licenses ----

function licenses(): string {
  const texts: Record<License, string> = {
    'OFL-1.1': readFileSync(join(root, 'gelasio/OFL.txt'), 'utf8').replace(/^[\s\S]*?(?=-{5,}\s*SIL OPEN FONT LICENSE)/, ''),
    'Apache-2.0': readFileSync('/usr/share/common-licenses/Apache-2.0', 'utf8'),
    'Bitstream-Vera': section([join(LAB, 'opt'), '/opt'].map((opt) => join(opt, 'libreoffice26.8/LICENSE')).find(existsSync) ?? '', /^## Deja ?Vu/m), 'GUST-Font-License': readFileSync(join(sources, 'texgyre', 'copyright'), 'utf8'),
  };
  const used = [...new Set([...families.values()].map(({ license }) => license))];
  return [
    'The fonts in this directory are parts of the fonts named below: some of their characters each, without the instructions for hinting and without',
    'seldom used forms of letters. Where the name of a font is reserved, its parts have another one inside. Pass this file on with them.', '',
    'The files hyph-*.tex are from the hyph-utf8 package of TeX, unchanged. Each says at its start who made it and how it may be used.', '',
    ...[...families].sort(([a], [b]) => (a < b ? -1 : 1)).map(([family, { license, copyright }]) => `${family}\n    ${license}. ${copyright}`), '',
    ...used.flatMap((license) => [`${'='.repeat(100)}\n${license}\n${'='.repeat(100)}\n`, texts[license].trim(), '']),
  ].join('\n');
}
function section(file: string, heading: RegExp): string {
  const text = readFileSync(file, 'utf8'), at = text.search(heading);
  if (at < 0) throw new Error(`${file} has no part ${heading}`);
  const end = text.slice(at + 4).search(/^## /m);
  return text.slice(at, end < 0 ? undefined : at + 4 + end);
}

// ---- what became of it ----

console.log(`names ${kilobytes(names.length)}, compressed ${zipped(JSON.parse(names))}`);
console.log(`${families.size} families, ${byFace.size} faces, ${parts.length} files, ${kilobytes([...written.values()].reduce((sum, size) => sum + size, 0))}`);
