// What Word, Excel and PowerPoint 2021 make of our files, for computers that have no Office. They have opened every example in
// every format once (tools/office), and what came of it is in test/office:
//
//   refused/  files as we once wrote them, which they did not open. The rules of test/strict have to find why.
//   seen/     what was in the files that we write now: every text, value and place. It has to be what our model says.
//   saved/    the same files as they saved them again. We have to read the document that it was.
//
// A test cannot know whether Office opens a file that is written otherwise than then: `samples.ts --changed` gives those.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { pitch } from '../examples/slides/pitch.ts';
import { report } from '../examples/word/report.ts';
import { readCfb, readStream } from '../src/core/package/cfb.ts';
import { readZip } from '../src/core/package/zip.ts';
import { readShapes } from '../src/core/ole/art/index.ts';
import { findRecord, records } from '../src/core/ole/records.ts';
import type { Drawing, TextField } from '../src/core/drawing/model.ts';
import * as sheets from '../src/sheets/index.ts';
import { writeFormula } from '../src/sheets/xlsx/formula.ts';
import * as slides from '../src/slides/index.ts';
import { openFile } from '../src/slides/ppt/file.ts';
import { T } from '../src/slides/ppt/names.ts';
import { resolveDrawing, sheetOf } from '../src/slides/resolve/index.ts';
import * as word from '../src/word/index.ts';
import { documents, presentations, SHEETS, SLIDES, WORD, workbooks } from '../tools/office/examples.ts';
import { strictFile as strictDoc } from './strict/doc.ts';
import { strictPackage } from './strict/packages.ts';
import { strictFile as strictPpt } from './strict/ppt.ts';
import { strictXls } from './strict/xls.ts';

const HERE = new URL('office/', import.meta.url);
const file = (path: string): Uint8Array => new Uint8Array(readFileSync(new URL(path, HERE)));
const formatOf = (name: string): string => name.slice(name.lastIndexOf('.') + 1), nameOf = (name: string): string => name.slice(0, name.lastIndexOf('.'));
const seen = <Facts>(app: string): Readonly<Record<string, Readonly<Record<string, Facts>>>> => JSON.parse(new TextDecoder().decode(file(`seen/${app}.json`))) as Record<string, Record<string, Facts>>;
const rules = (name: string, data: Uint8Array): string[] => {
  const strict = { doc: strictDoc, xls: strictXls, ppt: strictPpt, rtf: strictRtf }[formatOf(name)] ?? strictPackage;
  return strict(data).map(({ rule }) => rule);
};

// Without a word about it RTF has footnotes at the end of the section, and Word makes endnotes of them.
const strictRtf = (data: Uint8Array): { readonly rule: string }[] => {
  const text = new TextDecoder('latin1').decode(data), comments = text.match(/\\atrfend \d+/g) ?? [];
  return [...(text.includes('\\ftnbj') ? [] : [{ rule: 'The file does not say that footnotes are at the bottom of the page' }]), ...(new Set(comments).size < comments.length ? [{ rule: 'Two places refer to the same comment' }] : [])];
};

const texts = documents(), books = workbooks(), decks = presentations();

// ---- what they refused ----

const REFUSED: Readonly<Record<string, readonly string[]>> = {
  'list.doc': ['There is something between the levels of the lists and their uses'],
  'thick.doc': ['A modification has a value that it may not have'],
  'permission.doc': ['Who may edit something is not said as Word does'],
  'letter.doc': ['The list of the pages of formatting is at the start of the table stream'],
  'control.docx': ['A control has something in it that is not for its kind'],
  'bound.docx': ['A control has something in it that is not for its kind'],
  'preview.docx': ['The parts have more than one address for w15'],
  'twice.docx': ['Two places refer to the same comment'],
  'twice.rtf': ['Two places refer to the same comment'],
  'dates.docx': ['A date of the properties is none for Office'],
  'everything.docx': ['A shape has no outline'],
  'linked.docx': ['The text of linked boxes has no number'],
  'preview.pptx': ['The preview is a picture of a kind that Office does not take for one'],
  'turns.docx': ['A number of an outline has more than 32 bits'],
  'budget.xlsx': ['There are words among the numbers of a chart'],
  'budget.xlsb': ['There are words among the numbers of a chart'],
  'pivots.xlsb': ['A slicer does not say which pivot tables it is for, not even that there are none', 'A slicer has no name in the workbook'],
  'invoice.xls': ['A table says how long it is'],
  'pivots.xls': ['A table says how long it is'],
  'race.pptx': ['A transition does not say how it goes'],
  'everything.ppt': ['A text says that it is bold or italic, or not, as its style does', 'Comments stand behind something else'],
  'everything.odp': ['A cell does not say in its own properties what it looks like, and PowerPoint asks no others', 'A formula speaks of logwidth, which only LibreOffice knows'],
  'faces.odp': ['A formula speaks of the width or the height, which PowerPoint takes for more than the box: right and bottom are that', 'A formula is nothing but a number in brackets', 'A path has commands that only LibreOffice knows'],
};
test.each(readdirSync(new URL('refused/', HERE)))('why %s was refused', (name) => {
  expect(rules(name, file(`refused/${name}`))).toEqual(REFUSED[name]);
});

describe('nothing of that is in what we write', () => {
  test.each(Object.keys(texts))('%s', async (name) => { for (const format of WORD) expect(rules(`${name}.${format}`, await word.write(texts[name]!, format)), format).toEqual([]); });
  test.each(Object.keys(books))('%s', async (name) => { for (const format of SHEETS) expect(rules(`${name}.${format}`, await sheets.write(books[name]!, format)), format).toEqual([]); });
  test.each(Object.keys(decks))('%s', async (name) => { for (const format of SLIDES) expect(rules(`${name}.${format}`, await slides.write(decks[name]!, format)), format).toEqual([]); });
});

// ---- what they saw ----

const letters = (text: string): string => text.replaceAll(/[^\p{L}\p{N}]+/gu, ' ').trim();
// The values of a sheet, as COM gives them: errors by their names, nothing for empty cells.
const valueOf = (value: unknown): unknown => (typeof value === 'object' && value !== null && 'error' in value ? value.error : value === '' || value === undefined ? null : value);
const close = (a: unknown, b: unknown): boolean => (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a)) : a === b);

// With the tables in it, and without what is hidden.
const bodyOf = ({ blocks }: word.RichText): string => word.plainText(
  { blocks: blocks.map((block) => ('content' in block ? { ...block, content: block.content.filter(({ props }) => !props.hidden) } : block)) as word.RichText['blocks'] },
  (embed) => (embed.type === 'table' ? (embed as word.Table).rows.flatMap(({ cells }) => cells.map(({ content }) => `${bodyOf(content)}\n`)).join('') : ''),
);
interface SeenText { readonly text: string }
test.each(Object.entries(seen<SeenText>('word')))('Word sees the text of %s', (name, formats) => {
  expect(Object.keys(formats)).toEqual(WORD);
  for (const [format, { text }] of Object.entries(formats)) expect(letters(text), format).toBe(letters(bodyOf(texts[name]!.body)));
});

interface SeenBook { readonly charts: number; readonly pivots: number; readonly values: Readonly<Record<string, readonly (readonly unknown[])[] | null>> }
test.each(Object.entries(seen<SeenBook>('excel')))('Excel calculates %s as we do', (name, formats) => {
  expect(Object.keys(formats)).toEqual(SHEETS);
  for (const [format, { values }] of Object.entries(formats)) {
    const wrong = books[name]!.sheets.flatMap(({ name: sheet, grid }) => (values[sheet] ?? []).flatMap((row, r) => row.flatMap((value, c) => {
      const ours = valueOf(grid.cell(r, c)?.value);
      return close(ours, valueOf(value)) ? [] : [`${sheet} ${r},${c}: ${JSON.stringify(ours)}, Excel ${JSON.stringify(value)}`];
    })));
    expect(wrong, format).toEqual([]);
  }
});

// `grows`: a table is as high as its text needs.
interface SeenShape { readonly name: string; readonly at: readonly number[]; readonly text: string; readonly grows?: true }
const FORMULA = '\u2211';
// What PowerPoint puts elsewhere in OpenDocument: the box of a formula fits it, a connector that is tied to shapes is somewhere far
// away (without the ties it is right, but then it does not follow them), and a diagram is as wide as what is in it.
const ELSEWHERE: Readonly<Record<string, readonly string[]>> = { 'everything.odp': ['TextBox 5', 'Elbow Connector 10', 'Diagram 11'] };
interface SeenDeck { readonly animations: number; readonly places: readonly (readonly SeenShape[])[] }
const placesOf = (deck: slides.Presentation): SeenShape[][] => deck.slides.map((slide, i) => slide.shapes.map((drawing: Drawing) => {
  const { x = 0, y = 0, width = 0, height = 0 } = resolveDrawing(drawing, sheetOf(deck, slide)).frame ?? {};
  // A formula is no text to compare: each format has its own way to say it.
  const text = drawing.type !== 'shape' || !drawing.text ? '' : slides.plainText(drawing.text, (embed) => (embed.type === 'field' ? ((embed as TextField).field === 'slidenum' ? String(i + 1) : (embed as TextField).text) : embed.type === 'math' ? FORMULA : ''));
  return { name: drawing.name ?? '', at: [x, y, width, height], text, ...(drawing.type === 'table' && { grows: true }) };
}));
test.each(Object.entries(seen<SeenDeck>('powerpoint')))('PowerPoint sees the shapes of %s where they are', (name, formats) => {
  const ours = placesOf(decks[name]!);
  expect(Object.keys(formats)).toEqual(SLIDES);
  for (const [format, { places }] of Object.entries(formats)) {
    const wrong = ours.flatMap((shapes, i) => shapes.flatMap((shape, k) => {
      const theirs = places[i]?.find((one) => (shape.text.includes(FORMULA) || letters(one.text) === letters(shape.text)) && one.at.every((side, n) => Math.abs(side - shape.at[n]!) < 1 || (n === 3 && shape.grows && side > shape.at[n]!)));
      return theirs || ELSEWHERE[`${name}.${format}`]?.includes(shape.name) ? [] : [`slide ${i + 1}: ${shape.name} ${shape.at.map((side) => side.toFixed(1)).join(' ')} «${letters(shape.text).slice(0, 30)}», PowerPoint ${places[i]?.[k]?.name} ${places[i]?.[k]?.at.join(' ')} «${letters(places[i]?.[k]?.text ?? '').slice(0, 30)}»`];
    }));
    expect(places.map((shapes) => shapes.length), format).toEqual(ours.map((shapes) => shapes.length));
    expect(wrong, format).toEqual([]);
  }
});

// ---- what they saved ----

const all = async (document: word.WordDocument): Promise<string> => letters(new TextDecoder().decode(await word.write(document, 'txt')));
test.each(readdirSync(new URL('saved/', HERE)))('%s, saved by Office, is the document that it was', async (path) => {
  const name = nameOf(path), format = formatOf(path), data = file(`saved/${path}`);
  if ((WORD as readonly string[]).includes(format)) expect(await all(await word.read(data))).toBe(await all(texts[name]!));
  else if ((SHEETS as readonly string[]).includes(format)) {
    const cells = ({ sheets: list }: sheets.Workbook): unknown[] => list.map(({ name: sheet, grid }) => [sheet, Array.from({ length: 200 }, (_, r) => Array.from({ length: 20 }, (_, c) => {
      const cell = grid.cell(r, c), value = valueOf(cell?.value);
      return [typeof value === 'number' ? Number(value.toPrecision(12)) : value, cell?.formula !== undefined];
    }))]);
    expect(cells(await sheets.read(data))).toEqual(cells(books[name]!));
  } else {
    // In OpenDocument PowerPoint has footers in front of all else.
    const was = placesOf(decks[name]!), is = placesOf(await slides.read(data)), shown = (shapes: readonly SeenShape[], beside: readonly SeenShape[]): string[] =>
      shapes.filter((shape) => ![shape, ...beside.filter((other) => other.name === shape.name)].some(({ text }) => text.includes(FORMULA))).map(({ text }) => letters(text)).sort();
    expect(is.map((shapes, i) => shown(shapes, was[i]!))).toEqual(was.map((shapes, i) => shown(shapes, is[i]!)));
  }
});

// ---- what only a look at the file shows ----

const inside = (data: Uint8Array, parts: RegExp): string => [...readZip(data)].filter(([name]) => parts.test(name)).map(([, entry]) => new TextDecoder().decode(entry.read())).join('\n');
const wide = (bytes: Uint8Array): string => new TextDecoder('utf-16le').decode(bytes.subarray(0, bytes.length & ~1));

test('Excel: what refers to nothing names no cell, and no table is named like a cell', () => {
  expect(writeFormula('#REF!A1+1')).toBe('#REF!+1');
  expect(writeFormula('SUM(T1[Price])')).toBe('SUM(#REF!)');
  expect(writeFormula('SUM(Sales[Price])')).toBe('SUM(Sales[Price])');
});

test('Word: citations are text in .doc, for as fields they show nothing', async () => {
  const text = wide(readStream(readCfb(await word.write(report(), 'doc')), 'WordDocument')!);
  expect(text).toContain('needs (Hoadley, 2000, pp. 231-240), and');
  expect(text).not.toMatch(/CITATION|BIBLIOGRAPHY/);
});

test('PowerPoint: a placeholder in .ppt says where it is, though the layout does', async () => {
  const pages = openFile(await slides.write(pitch, 'ppt'), {}).all(T.Slide);
  const drawn = pages.flatMap((slide) => readShapes(records(findRecord(records(slide), T.Drawing)!)[0]!).shapes).flatMap(({ props: { metroBlob } }) => (metroBlob ? [inside(metroBlob, /e2oDoc\.xml$/)] : []));
  const placeholders = drawn.filter((shape) => shape.includes('<p:ph'));
  expect(placeholders.length).toBeGreaterThan(0);
  expect(placeholders.filter((shape) => !shape.includes('<a:off'))).toEqual([]);
});
