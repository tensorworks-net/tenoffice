// What the comparison does with documents that say when they were opened, or something at random.
import { expect, test } from 'vitest';
import { embedded, paragraph, run } from '../src/core/text/text.ts';
import { wordsIn, workbookOf } from '../src/sheets/layout/testing.ts';
import { createPresentation } from '../src/slides/create.ts';
import type { Presentation } from '../src/slides/model.ts';
import { createDocument } from '../src/word/create.ts';
import type { FieldStart } from '../src/word/model.ts';
import { summary } from '../tools/compare/report.ts';
import { another, lookAlike, mayChange } from '../tools/compare/moment.ts';
import { layOut } from '../tools/compare/ours.ts';
import { hasLabFonts } from '../tools/lab-fonts.ts';
import type { OpenedDocument } from '../tools/documents.ts';

const NOW = new Date(2026, 4, 17, 9, 30);
const sheet = (cells: Record<string, string>): OpenedDocument =>
  ({ app: 'sheets', format: 'xlsx', warnings: [], document: workbookOf({ cells: Object.fromEntries(Object.entries(cells).map(([name, formula]) => [name, { value: 1, formula }])) }) });
const letter = (instruction: string, locked = false): OpenedDocument => ({
  app: 'word', format: 'docx', warnings: [],
  document: createDocument({ blocks: [paragraph([embedded({ type: 'fieldStart', instruction, ...(locked && { locked }) } as FieldStart), run('old'), embedded({ type: 'fieldEnd' })])] }),
});
const said = async (opened: OpenedDocument): Promise<string> => (await layOut(opened, 2, { now: NOW, likeLibreOffice: true })).flatMap(({ scene }) => wordsIn(scene)).join(' ');
const isChanging = async (opened: OpenedDocument): Promise<boolean> =>
  mayChange(opened) && !lookAlike(await layOut(opened, 2, { now: NOW, likeLibreOffice: true }), await layOut(opened, 2, { ...another(NOW), likeLibreOffice: true }));

test.runIf(hasLabFonts)('what is of today is as of the day of the reference, and nothing else is worked out anew', async () => {
  expect(await said(sheet({ A1: 'YEAR(TODAY())', A2: 'A1+1', A3: '1+1' }))).toBe('2026 2027 1');
  expect(await said(letter('DATE \\@ "d.M.yyyy"'))).toBe('17.5.2026');
  expect(await said(letter('DATE \\@ "d.M.yyyy"', true))).toBe('old');
  expect(new Date().getTime()).not.toBe(NOW.getTime()); // the clock goes on
});

test.runIf(hasLabFonts)('only pages that change with the time of day or with random numbers are left out', async () => {
  expect(await Promise.all([sheet({ A1: '1+1' }), letter('PAGE')].map(mayChange))).toEqual([false, false]);
  const changing: boolean[] = [];
  for (const opened of [sheet({ A1: 'TODAY()' }), sheet({ A1: 'RANDBETWEEN(3,3)' }), letter('DATE \\@ "d MMMM"')]) changing.push(await isChanging(opened));
  for (const opened of [sheet({ A1: 'RAND()' }), sheet({ A1: 'HOUR(B9)', B9: 'NOW()' }), letter('TIME \\@ "HH:mm"')]) changing.push(await isChanging(opened));
  expect(changing).toEqual([false, false, false, true, true, true]);
});

test('the place for a date that a layout has does not change a slide without one', () => {
  const document = createPresentation({ date: { field: 'datetime1' } }), opened = { app: 'slides', format: 'pptx', warnings: [], document } as const;
  expect(mayChange(opened)).toBe(true);
  expect(mayChange({ ...opened, document: { ...document, slides: document.slides.map((slide) => ({ ...slide, shapes: [] })) } as Presentation })).toBe(false);
});

test('the summary counts and names them, and they have no part in the score', () => {
  const some = { sha256: 'a', format: 'xls', pages: 1, expectedPages: 1, time: { open: 1, layout: 1, paint: 1 } };
  const told = summary([{ ...some, path: 'good.xls', status: 'ok', score: 90 }, { ...some, sha256: 'b', path: 'random.xls', status: 'changing', score: 0 }]);
  expect(told).toContain('1 documents, score 90.0');
  expect(told).toContain('1 left out that change with the time of day or with random numbers: random.xls');
});
