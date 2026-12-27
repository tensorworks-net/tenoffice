import { expect, test } from 'vitest';
import { type AnyDocument, formatsOf } from '../../index.ts';
import { createWorkbook } from '../../sheets/index.ts';
import { createDocument } from '../../word/index.ts';
import { createPresentation } from '../../slides/index.ts';
import { nameOf, OFFERED } from './save.ts';

const documents = (): readonly AnyDocument[] => [createDocument([]), createWorkbook(), createPresentation()];
const MADE_HERE = new Set(['pdf', 'png']);

test('what is offered can be written, under its own ending and type', async () => {
  for (const document of documents()) {
    const written = new Map((await formatsOf(document)).map((format) => [format.id, format]));
    for (const { format, type } of OFFERED[document.kind]) {
      if (MADE_HERE.has(format)) continue;
      expect(written.get(format)?.type, `${document.kind} ${format}`).toBe(type);
      expect(written.get(format)?.extensions[0]).toBe(format);
    }
  }
});

test('a file has the name it was given, or its title, or that of its kind', () => {
  const [word, workbook, presentation] = documents() as [AnyDocument, AnyDocument, AnyDocument];
  expect(nameOf(word, 'Report 2026')).toBe('Report 2026');
  expect(nameOf({ ...word, properties: { title: 'Q1/Q2: "plans"' } } as AnyDocument)).toBe('Q1 Q2   plans');
  expect(nameOf(workbook)).toBe('Spreadsheet');
  expect(nameOf(presentation, ' / ')).toBe('Slideshow');
});
