// How high a line of a font is in Excel, on the screen and on paper: what `src/sheets/layout/excel-lines.ts` holds, for fonts
// whose heights are fitted to pixels by hand and do not follow from their measures.
//
//   ./dev node tools/office/lines.ts make <dir> [--fonts 'Calibri,Arial'] [--points 8,9]   workbooks to ask with: <dir>/screen and <dir>/paper
//   on Windows: powershell -File rows.ps1 -From <dir>\screen -Texts > screen.txt    and    check.ps1 -App excel -From <dir>\paper -To <pdfs> -Pdf
//   ./dev node tools/office/lines.ts read screen.txt <pdfs>                 prints the data. AGAINST=office, for the measures of Office's fonts
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { type CellFormat, createWorkbook, type NewSheet, NORMAL, type Workbook, write } from '../../src/sheets/index.ts';
import { EXTRA_DIGITS, PAPER_POINTS, SCREEN_PIXELS } from '../../src/sheets/layout/excel-lines.ts';
import { digitOnPaper, DOT, ruleOnPaper, ruleOnScreen } from '../../src/sheets/layout/sizes.ts';
import { wordsOfPdf } from '../compare/pdf-words.ts';
import { fonts } from '../environment.ts';

const FONTS = [
  'Calibri', 'Calibri Light', 'Arial', 'Arial Narrow', 'Arial Black', 'Times New Roman', 'Verdana', 'Cambria', 'Aptos', 'Aptos Narrow', 'Aptos Display', 'Tahoma', 'Segoe UI', 'Courier New',
  'Georgia', 'Trebuchet MS', 'Comic Sans MS', 'Consolas', 'Century Gothic', 'Garamond', 'Book Antiqua', 'Candara', 'Corbel', 'Constantia', 'Franklin Gothic Book', 'Gill Sans MT',
  'Palatino Linotype', 'Lucida Sans Unicode', 'Lucida Console', 'Lucida Sans', 'Bookman Old Style', 'Century', 'Impact', 'Rockwell', 'Tw Cen MT', 'Microsoft Sans Serif', 'MS Gothic', 'MS PGothic',
  'MS Mincho', 'Yu Gothic', 'Yu Gothic UI', 'Meiryo', 'Meiryo UI', 'SimSun', 'DengXian', 'Microsoft YaHei', 'Microsoft JhengHei', 'PMingLiU', 'Malgun Gothic', 'Batang', 'Gulim',
  'Leelawadee UI', 'Nirmala UI', 'MS Sans Serif', 'MS Serif', 'Courier', 'System', 'Small Fonts', 'Cordia New', 'Angsana New', 'Dotum',
  'GulimChe', 'BatangChe', 'MS PMincho', 'MingLiU', 'NSimSun',
];
const DIGITS = 40;                         // of a column between two texts
const AT_ONCE = 900;                       // rows: Excel measures the first thousand when it opens a file
const toPoints = (pixels: number): number => Math.round(pixels * 0.75);

const { values, positionals: [command = '', from = '', pdfs = ''] } = parseArgs({ allowPositionals: true, options: { fonts: { type: 'string', default: FONTS.join() }, points: { type: 'string', default: PAPER_POINTS.join() } } });

const withDefault = (workbook: Workbook, latin: string, size: number): Workbook => {
  const normal = workbook.styles[NORMAL]!, { scheme: _, ...font } = normal.format.font ?? {};
  return { ...workbook, styles: { ...workbook.styles, [NORMAL]: { ...normal, format: { ...normal.format, font: { ...font, font: { latin }, size } } } } };
};

async function make(dir: string): Promise<void> {
  const names = values.fonts.split(',');
  for (const folder of ['screen', 'paper']) mkdirSync(join(dir, folder), { recursive: true });
  const rows = names.flatMap((latin) => SCREEN_PIXELS.flatMap((pixels) => [false, true].map((bold) =>
    [{ value: `${latin}|${pixels}|${Number(bold)}`, format: { font: { font: { latin }, size: toPoints(pixels), ...(bold && { bold }) } } satisfies CellFormat }])));
  for (let i = 0; i < rows.length; i += AT_ONCE)
    writeFileSync(join(dir, 'screen', `lines-${i / AT_ONCE}.xlsx`), await write(withDefault(createWorkbook({ sheets: [{ name: 'Lines', columns: [90], rows: rows.slice(i, i + AT_ONCE) }] }), 'Arial', 1), 'xlsx'));
  const sheet: NewSheet = { name: 'Lines', columns: [12, DIGITS, 12], rows: Array.from({ length: 11 }, (_, i) => [`H${i}`, ...(i ? [] : ['B0', 'C0'])]) };
  for (const latin of names) for (const size of values.points.split(',').map(Number)) writeFileSync(join(dir, 'paper', `${latin}-${size}.xlsx`), await write(withDefault(createWorkbook({ sheets: [sheet] }), latin, size), 'xlsx'));
}

async function read(list: string, dir: string): Promise<void> {
  const screen = new Map<string, Map<string, number>>(), paper = new Map<string, number[]>(), digits = new Map<string, number[]>();
  for (const [, latin, pixels, bold, height] of readFileSync(list, 'utf8').matchAll(/([^|\n=]+)\|(\d+)\|([01])=([\d.]+)/g)) {
    let sizes = screen.get(latin!);
    if (!sizes) screen.set(latin!, (sizes = new Map()));
    sizes.set(`${pixels}|${bold}`, Math.round(Number(height) / 0.75));
  }
  for (const file of readdirSync(dir).filter((name) => name.endsWith('.pdf'))) {
    const [, latin, size] = /^(.*)-(\d+)\.xlsx\.pdf$/.exec(file) ?? [];
    if (!latin) continue;
    const words = await wordsOfPdf(readFileSync(join(dir, file)), 1), at = (text: string): number => words.find((word) => word.text === text)!.y, i = PAPER_POINTS.indexOf(Number(size));
    const put = (to: Map<string, number[]>, dots: number): void => { to.set(latin, (to.get(latin) ?? PAPER_POINTS.map(() => 0)).with(i, Math.round(dots))); };
    put(paper, (at('H10') - at('H0')) / 10 / DOT);
    const [from, to] = ['B0', 'C0'].map((text) => words.find((word) => word.text === text)?.x);
    if (from !== undefined && to !== undefined) put(digits, (to - from) / DIGITS / DOT);
  }
  const extra = (latin: string, bold: number): string => SCREEN_PIXELS.map((pixels) => EXTRA_DIGITS[screen.get(latin)!.get(`${pixels}|${bold}`)! - pixels]).join('');
  const entry = (name: string, value: string): string => `  ${/^\w+$/.test(name) ? name : `'${name}'`}: ${value},`;
  console.log('// screen');
  for (const latin of screen.keys()) {
    const [regular, bold] = [extra(latin, 0), extra(latin, 1)];
    const isRule = [0, 1].every((bold) => SCREEN_PIXELS.every((pixels) => ruleOnScreen(fonts, { family: latin, size: pixels * 0.75, ...(bold && { bold: true }) }, pixels).height === screen.get(latin)!.get(`${pixels}|${bold}`)));
    if (!isRule) console.log(entry(latin, `'${regular}${bold === regular ? '' : ` ${bold}`}'`));
  }
  console.log('// paper');
  const print = (all: Map<string, number[]>, rule: typeof ruleOnPaper): void => {
    for (const [latin, dots] of all) if (dots.some((each, i) => each && each !== rule(fonts, { family: latin, size: PAPER_POINTS[i]! }))) console.log(entry(latin, `[${dots.join(', ')}]`));
  };
  print(paper, ruleOnPaper);
  console.log('// digits');
  print(digits, digitOnPaper);
}

if (command === 'make') await make(from);
else if (command === 'read') await read(from, pdfs);
else throw new Error('make <dir>, or read <list> <pdfs>');
