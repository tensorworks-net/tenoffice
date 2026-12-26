// What Word, Excel and PowerPoint 2021 do not open, or show wrong, though the specifications say nothing about it. Each was
// found with the programs themselves (tools/office), which no test can start.
import { expect, test } from 'vitest';
import { pitch } from '../examples/slides/pitch.ts';
import { budget } from '../examples/sheets/budget.ts';
import { report } from '../examples/word/report.ts';
import { readCfb, readStream } from '../src/core/package/cfb.ts';
import { readZip } from '../src/core/package/zip.ts';
import { readShapes } from '../src/core/ole/art/index.ts';
import { findRecord, records } from '../src/core/ole/records.ts';
import { applyAll } from '../src/core/document/op.ts';
import { createWorkbook, write as writeWorkbook } from '../src/sheets/index.ts';
import { select } from '../src/sheets/edit/selection.ts';
import { insertSlicers } from '../src/sheets/edit/slicers.ts';
import { writeFormula } from '../src/sheets/xlsx/formula.ts';
import { write as writeSlides } from '../src/slides/index.ts';
import { openFile } from '../src/slides/ppt/file.ts';
import { T } from '../src/slides/ppt/names.ts';
import { write as writeDocument } from '../src/word/index.ts';
import { everything } from '../src/word/edit/fuzzing.ts';
import { fonts } from '../tools/environment.ts';

const texts = (file: Uint8Array, parts: RegExp): string =>
  [...readZip(file)].filter(([name]) => parts.test(name)).map(([, entry]) => new TextDecoder().decode(entry.read())).join('\n');
const wide = (bytes: Uint8Array): string => new TextDecoder('utf-16le').decode(bytes.subarray(0, bytes.length & ~1)) + new TextDecoder('utf-16le').decode(bytes.subarray(1, 1 + ((bytes.length - 1) & ~1)));

test('Excel: there are no words among the numbers of a chart', async () => {
  const caches = texts(await writeWorkbook(budget, 'xlsx'), /charts\/chart\d+\.xml$/).match(/<c:numCache>.*?<\/c:numCache>/gs)!;
  expect(caches.length).toBeGreaterThan(0);
  expect(caches.flatMap((cache) => [...cache.matchAll(/<c:v>(.*?)<\/c:v>/g)].map(([, value]) => value!)).filter((value) => Number.isNaN(Number(value)))).toEqual([]);
});

test('Excel: what refers to nothing names no cell, and no table is named like a cell', () => {
  expect(writeFormula('#REF!A1+1')).toBe('#REF!+1');
  expect(writeFormula('SUM(T1[Price])')).toBe('SUM(#REF!)');
  expect(writeFormula('SUM(Sales[Price])')).toBe('SUM(Sales[Price])');
});

test('Excel: every slicer has a name in the workbook, in binary files too', async () => {
  const book = createWorkbook({ sheets: [{ name: 'Data', rows: [{ table: 'Sales', columns: ['Region', 'Price'], rows: [['North', 1], ['South', 2]] }] }] });
  const sliced = applyAll(book, insertSlicers(book, select(0, 'A2'), ['Region'], { fonts }).ops);
  expect(texts(await writeWorkbook(sliced, 'xlsx'), /workbook\.xml$/)).toContain('<definedName name="Slicer_Region">#N/A</definedName>');
  expect(wide(readZip(await writeWorkbook(sliced, 'xlsb')).get('xl/workbook.bin')!.read())).toContain('Slicer_Region');
});

test('Word: every shape has an outline', async () => {
  const shapes = texts(await writeDocument(everything(), 'docx'), /document\.xml$/).match(/<wps:spPr(?: [^>]*)?(?:\/>|>.*?<\/wps:spPr>)/gs)!;
  expect(shapes.length).toBeGreaterThan(0);
  expect(shapes.filter((shape) => !/<a:(?:prst|cust)Geom/.test(shape))).toEqual([]);
});

test('Word: citations are text in .doc, for as fields they show nothing', async () => {
  const text = wide(readStream(readCfb(await writeDocument(report(), 'doc')), 'WordDocument')!);
  expect(text).toContain('needs (Hoadley, 2000, pp. 231-240), and');
  expect(text).not.toMatch(/CITATION|BIBLIOGRAPHY/);
});

test('PowerPoint: a placeholder in .ppt says where it is, though the layout does', async () => {
  const slides = openFile(await writeSlides(pitch, 'ppt'), {}).all(T.Slide);
  const drawn = slides.flatMap((slide) => readShapes(records(findRecord(records(slide), T.Drawing)!)[0]!).shapes).flatMap(({ props: { metroBlob } }) => (metroBlob ? [texts(metroBlob, /e2oDoc\.xml$/)] : []));
  const placeholders = drawn.filter((shape) => shape.includes('<p:ph'));
  expect(placeholders.length).toBeGreaterThan(0);
  expect(placeholders.filter((shape) => !shape.includes('<a:off'))).toEqual([]);
});

test('PowerPoint: formulas in .odp do not speak of logwidth', async () => {
  expect(texts(await writeSlides(pitch, 'odp'), /(content|styles)\.xml$/)).not.toMatch(/logwidth|logheight/);
});
