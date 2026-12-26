// The documents that are opened in Microsoft's own programs, and in test/office.test.ts beside what these said: the examples, and
// one of everything.
import { budget } from '../../examples/sheets/budget.ts';
import { invoice } from '../../examples/sheets/invoice.ts';
import { loan } from '../../examples/sheets/loan.ts';
import { openOrders } from '../../examples/sheets/orders.ts';
import { report as quarter } from '../../examples/sheets/report.ts';
import { timesheet } from '../../examples/sheets/timesheet.ts';
import { album } from '../../examples/slides/album.ts';
import { company } from '../../examples/slides/company.ts';
import { layers } from '../../examples/slides/effects/layers.ts';
import { neon } from '../../examples/slides/effects/neon.ts';
import { passages } from '../../examples/slides/effects/passages.ts';
import { planets } from '../../examples/slides/effects/planets.ts';
import { race } from '../../examples/slides/effects/race.ts';
import { zoom } from '../../examples/slides/effects/zoom.ts';
import { pitch } from '../../examples/slides/pitch.ts';
import { report as review } from '../../examples/slides/report.ts';
import { topics } from '../../examples/slides/topics.ts';
import { filled, form } from '../../examples/word/form.ts';
import { invoice as bill } from '../../examples/word/invoice.ts';
import { letter } from '../../examples/word/letter.ts';
import { letters } from '../../examples/word/mail-merge.ts';
import { newsletter } from '../../examples/word/newsletter.ts';
import { report as article } from '../../examples/word/report.ts';
import { applyAll } from '../../src/core/document/op.ts';
import { fixedFonts } from '../../src/core/fonts/fixed-fonts.ts';
import * as sheets from '../../src/sheets/index.ts';
import { insertChart } from '../../src/sheets/edit/drawings.ts';
import { select } from '../../src/sheets/edit/selection.ts';
import { insertSlicers, insertTimelines } from '../../src/sheets/edit/slicers.ts';
import { createPivot } from '../../src/sheets/pivots/edit.ts';
import type { Presentation } from '../../src/slides/index.ts';
import { oneOfEverything } from '../../src/slides/edit/testing.ts';
import type { WordDocument } from '../../src/word/index.ts';
import { everything } from '../../src/word/edit/fuzzing.ts';

const fonts = fixedFonts();               // the same on every computer
export const WORD = ['docx', 'doc', 'rtf', 'odt'] as const, SHEETS = ['xlsx', 'xlsb', 'xls', 'ods'] as const, SLIDES = ['pptx', 'ppt', 'odp'] as const;

function pivots(): sheets.Workbook {
  const rows = Array.from({ length: 60 }, (_, i) => [['North', 'South', 'East'][i % 3]!, ['Tea', 'Coffee', 'Juice', 'Water'][(i * 7) % 4]!, new Date(2026, i % 12, 1 + (i * 5) % 28), 10 + (i * 37) % 90]);
  let book = sheets.createWorkbook({ sheets: [{ name: 'Data', rows: [{ table: 'Sales', columns: ['Region', 'Item', 'Date', 'Price'], rows }] }, { name: 'Pivot' }] });
  const context = { fonts }, then = ({ ops }: { readonly ops: Parameters<typeof applyAll>[1] }): void => { book = applyAll(book, ops); };
  then(createPivot(book, select(1, 'A3'), { source: 'Sales', rows: ['Item'], columns: ['Region'], values: ['Price'] }, context));
  then(insertSlicers(book, select(1, 'A4'), ['Region'], context));
  then(insertTimelines(book, select(1, 'A4'), ['Date'], context));
  then(insertSlicers(book, select(0, 'A2'), ['Region', 'Item'], context));
  then(insertChart(book, select(0, 'C1:D13'), 'column', context));
  return book;
}

export const documents = (): Readonly<Record<string, WordDocument>> => ({ form, filled, invoice: bill, letter, letters, newsletter, report: article(), everything: everything() });
export const workbooks = (): Readonly<Record<string, sheets.Workbook>> => ({ budget, invoice, loan, orders: openOrders, report: quarter, timesheet, pivots: pivots() });
export const presentations = (): Readonly<Record<string, Presentation>> => ({
  everything: oneOfEverything(undefined, { fonts }), album, company, pitch, report: review, topics, planets, zoom, layers, race, neon, passages,
});
