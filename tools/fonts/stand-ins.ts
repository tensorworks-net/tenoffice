// Which free font looks most like each of Office's, for the table in src/core/fonts/substitutes.ts. Word made PDFs of trials in
// which each letter stands ten times in a row in all of its fonts (tools/reference/word.ts). Words are put together from pictures
// of these, and compared with the same words in the lab's fonts, as wide as those: so we draw them when the true font is not there.
//
//   ./dev light node tools/fonts/stand-ins.ts                      the best for each, and what stands in now
//   ./dev light node tools/fonts/stand-ins.ts Aptos 'Corbel bold' --try 'Lato,Source Sans 3 Light'
//   ./dev light node tools/fonts/stand-ins.ts Aptos --sizes 0.88,0.94,1     and if they were drawn smaller
//
// Like is what share of the ink is the same, at 144 dots to the inch: that depends on how high x is, how heavy the letters are,
// and how wide each of them is. What they are like otherwise a person has to see: --show writes a picture of the best.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { loadImage } from '@napi-rs/canvas';
import type { FileFonts } from '../../src/core/fonts/files/index.ts';
import { paintScene } from '../../src/core/paint/canvas.ts';
import type { Font } from '../../src/core/paint/scene.ts';
import { canvas, newCanvas } from '../environment.ts';
import { findDocuments } from '../documents.ts';
import { index, labFonts } from '../lab-fonts.ts';
import { unescapeXml } from '../reference/render.ts';

const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  try: { type: 'string' }, best: { type: 'string', default: '6' }, sizes: { type: 'string', default: '1' }, show: { type: 'string' },
} });
const TRIALS = ['word-stops-font-widths.docx'], sizes = values.sizes.split(',').map(Number);
const TEXT = 'Thank you for your order The oak has arrived from the forest and is as fine as we had hoped so that we can begin with the frames this week Total Quarterly Results 2026 Management Review Budget 14750'.split(' ');
const DOTS = 144, SHARP = 2, SCALE = (DOTS * SHARP) / 72, AROUND = 2;

interface Letter { readonly x: number; readonly y: number; readonly width: number; readonly page: number }
interface Trial { readonly file: string; readonly size: number; readonly letters: ReadonlyMap<string, Letter> }
interface Word { readonly text: string; readonly width: number; readonly size: number }

// The names in a PDF are without spaces and with their style: Aptos-Narrow-Bold, TrebuchetMS-Italic, SegoeUISymbol.
function nameOf(name: string): string {
  const bold = /Bold|Demi/.test(name), italic = /Italic|Oblique/.test(name);
  const family = name.replace(/^[A-Z]{6}\+/, '').replace(/(Regular|Bold|Italic|Oblique|PSMT|[-,])/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/\s+/g, ' ').trim();
  return `${family}${bold ? ' bold' : ''}${italic ? ' italic' : ''}`;
}

// By font, what stands between two others of its kind: so its cell has all of it that belongs there.
const CHARACTER = /^<char quad="[^"]*" x="([^"]*)" y="([^"]*)".* c="([^"]*)"/;
function readTrial(file: string): Map<string, Trial> {
  const { stdout } = spawnSync('mutool', ['draw', '-q', '-F', 'stext', file], { encoding: 'utf8', maxBuffer: 2 ** 30 }), trials = new Map<string, Trial>();
  let name = '', size = 0, page = 0, row: { readonly char: string; readonly x: number; readonly y: number }[] = [];
  for (const line of stdout.split('\n')) {
    if (line.startsWith('<page')) page++;
    if (line.startsWith('<font')) {
      size = Number(/ size="([\d.]+)"/.exec(line)?.[1] ?? 0);
      name = nameOf(/ name="([^"]*)"/.exec(line)?.[1] ?? '');
    }
    if (!line.startsWith('<char')) { row = []; continue; }
    const [, x, y, c = ''] = CHARACTER.exec(line) ?? [], char = unescapeXml(c), last = row.at(-1);
    row = last && last.char === char && last.y === Number(y) ? [...row, { char, x: Number(x), y: last.y }] : [{ char, x: Number(x), y: Number(y) }];
    if (row.length !== 4 || !/^[A-Za-z0-9]$/.test(char)) continue;
    const trial = trials.get(name) ?? { file, size, letters: new Map<string, Letter>() }, [, second, third] = row;
    trials.set(name, trial);
    if (!trial.letters.has(char)) (trial.letters as Map<string, Letter>).set(char, { x: second!.x, y: second!.y, width: third!.x - second!.x, page });
  }
  return trials;
}

type Sheet = Parameters<ReturnType<typeof canvas>['context']['drawImage']>[0]; // an image of the canvas package, which the browser's types do not know
async function sheetsOf({ file, letters }: Trial): Promise<Map<number, Sheet>> {
  const sheets = new Map<number, Sheet>();
  for (const { page } of letters.values()) if (!sheets.has(page)) {
    const { stdout } = spawnSync('mutool', ['draw', '-q', '-r', String(DOTS * SHARP), '-F', 'png', '-o', '-', file, String(page)], { maxBuffer: 2 ** 30 });
    sheets.set(page, await loadImage(stdout) as unknown as Sheet);
  }
  return sheets;
}

interface Ink { readonly width: number; readonly height: number; readonly data: Float32Array }
const sizeOf = ({ width, size }: Word): readonly [number, number] => [Math.ceil((width + 2 * AROUND) * SCALE), Math.ceil(1.6 * size * SCALE)];
type Draw = (context: ReturnType<typeof canvas>['context']) => void;
function inkOf(word: Word, draw: Draw): Ink {
  const [across, down] = sizeOf(word), { context } = canvas(across, down);
  draw(context);
  const { data } = context.getImageData(0, 0, across, down), width = Math.floor(across / SHARP), height = Math.floor(down / SHARP), ink = new Float32Array(width * height);
  for (let y = 0; y < height * SHARP; y++) for (let x = 0; x < width * SHARP; x++) ink[Math.floor(y / SHARP) * width + Math.floor(x / SHARP)]! += (255 - data[4 * (y * across + x) + 1]!) / 255 / SHARP ** 2;
  return { width, height, data: ink };
}
const likeness = (one: Ink, other: Ink): number => {
  let apart = 0, all = 0;
  for (const [i, value] of one.data.entries()) { apart += Math.abs(value - other.data[i]!); all += Math.max(value, other.data[i]!); }
  return all ? 1 - apart / all : 0;
};

const drawTrue = (word: Word, { letters }: Trial, sheets: ReadonlyMap<number, Sheet>): Draw => (context) => {
  let across = AROUND;
  for (const char of word.text) {
    const { x, y, width, page } = letters.get(char)!, high = 1.6 * word.size;
    context.drawImage(sheets.get(page)!, x * SCALE, (y - 1.1 * word.size) * SCALE, width * SCALE, high * SCALE, across * SCALE, 0, width * SCALE, high * SCALE);
    across += width;
  }
};
const drawAs = (word: Word, font: Font, fonts: FileFonts): Draw => (context) => {
  context.scale(SCALE, SCALE);
  paintScene(context as unknown as CanvasRenderingContext2D, [{ type: 'text', text: word.text, x: AROUND, y: 1.1 * word.size, width: word.width, font, fill: { type: 'solid', color: [0, 0, 0, 1] } }],
    { fonts, createCanvas: newCanvas });
};

const usual = labFonts({ likeOffice: true, substitutes: {} }), plain = labFonts({ substitutes: {} });
// Every family with Latin letters, and its other weights by their own names.
const OTHERS = /^Noto (Sans|Serif) .|CJK|Symbol|D050000L|Emoji|Naskh|Kufi|Nastaliq|Math|CLM|Amiri|Alef|IPA|Tinos|Arimo|Cousine|Condensed(?!$)/;
const candidates = values.try?.split(',') ?? [...new Set(Object.entries(index.families).filter(([family]) => !OTHERS.test(family)).flatMap(([family, { faces }]) =>
  [family, ...faces.filter(({ style, weight, stretch = 100 }) => style === 'normal' && stretch === 100 && weight !== 400 && weight !== 700).flatMap(({ names = [] }) => names.slice(0, 1))]))].filter((name): name is string => name !== undefined);

const mean = (list: readonly number[]): number => list.reduce((sum, value) => sum + value, 0) / (list.length || 1);
const shown: { readonly word: Word; readonly draw: Draw; readonly label: string }[] = [], SHOWN = 'Management', wanted = positionals.map((one) => one.toLowerCase());

for (const trialName of TRIALS) for (const { sha256 = '' } of (await findDocuments(trialName)).slice(0, 1)) {
  for (const [name, trial] of readTrial(join(homedir(), 'tenoffice/reference-word', sha256, 'doc.pdf'))) {
    const [, family = '', bold, italic] = /^(.*?)( bold)?( italic)?$/.exec(name) ?? [], { size, letters } = trial;
    if (wanted.length ? !wanted.includes(name.toLowerCase()) : bold || italic) continue;
    const words = TEXT.filter((text) => Array.from(text).every((char) => letters.has(char))).map((text) => ({ text, size, width: Array.from(text, (char) => letters.get(char)!.width).reduce((sum, width) => sum + width, 0) }));
    if (words.length < TEXT.length / 2) continue;
    const sheets = await sheetsOf(trial), theirs = words.map((word) => inkOf(word, drawTrue(word, trial, sheets)));
    const fontOf = (stand: string, times = 1): Font => ({ family: stand, size: size * times, ...(bold && { bold: true }), ...(italic && { italic: true }) });
    const score = (stand: string, times = 1): number => mean(words.map((word, i) => likeness(theirs[i]!, inkOf(word, drawAs(word, fontOf(stand, times), plain)))));
    const now = usual.resolve(family), best = candidates.flatMap((stand) => sizes.map((times) => [times === 1 ? stand : `${stand} × ${times}`, score(stand, times)] as const)).toSorted((a, b) => b[1] - a[1]).slice(0, Number(values.best));
    console.log(`${name}, now ${now} ${score(now).toFixed(3)}: ${best.map(([stand, like]) => `${stand} ${like.toFixed(3)}`).join(', ')}`);
    const word = words.find(({ text }) => text === SHOWN);
    if (!values.show || !word) continue;
    shown.push({ word, draw: drawTrue(word, trial, sheets), label: name });
    for (const stand of new Set([now, ...best.slice(0, 3).map(([one]) => one)])) {
      const [other = '', times = '1'] = stand.split(' × ');
      shown.push({ word, draw: drawAs(word, fontOf(other, Number(times)), plain), label: `   ${stand}` });
    }
  }
}

if (values.show) {
  const ROW = 44, { canvas: sheet, context } = canvas(1000, ROW * shown.length);
  for (const [i, { word, draw, label }] of shown.entries()) {
    const [across, down] = sizeOf(word), piece = canvas(across, down);
    draw(piece.context);
    context.drawImage(piece.canvas as unknown as Sheet, 260, i * ROW, (across * ROW) / down, ROW);
    context.fillStyle = 'black';
    context.font = '14px "Liberation Sans"';
    context.fillText(label, 8, i * ROW + 26);
  }
  writeFileSync(values.show, sheet.toBuffer('image/png'));
}
