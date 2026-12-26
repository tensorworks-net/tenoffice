// Documents to be opened in Microsoft's own programs by check.ps1: the examples in every format that Office opens, one of everything,
// and real documents after random edits. Those have no macros, no objects and nothing that they would load from elsewhere,
// for they are opened on somebody's own computer.
//
//   ./dev light node --conditions=source tools/office/samples.ts <directory> [--edited 6 (of each format)] [--steps 12] [--seed 1] [--only edited|made]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { dice } from '../../test/dice.ts';
import { applyAll } from '../../src/core/document/op.ts';
import * as sheets from '../../src/sheets/index.ts';
import { insertChart } from '../../src/sheets/edit/drawings.ts';
import { repair as repairWorkbook } from '../../src/sheets/edit/check.ts';
import { select } from '../../src/sheets/edit/selection.ts';
import { insertSlicers, insertTimelines } from '../../src/sheets/edit/slicers.ts';
import { random } from '../../src/sheets/edit/testing.ts';
import { anyCommand } from '../../src/sheets/edit/trying.ts';
import { createPivot } from '../../src/sheets/pivots/edit.ts';
import * as slides from '../../src/slides/index.ts';
import { repair as repairSlides } from '../../src/slides/edit/index.ts';
import { oneOfEverything, randomEdit } from '../../src/slides/edit/testing.ts';
import * as word from '../../src/word/index.ts';
import { COMMANDS, everything } from '../../src/word/edit/fuzzing.ts';
import { repair as repairWord, tracked, type TextSelection } from '../../src/word/edit/index.ts';
import { LAB } from '../corpus/source.ts';
import { corpus } from '../documents.ts';
import { fonts } from '../environment.ts';

const { values, positionals: [target] } = parseArgs({ allowPositionals: true, options: {
  edited: { type: 'string', default: '6' }, steps: { type: 'string', default: '12' }, seed: { type: 'string', default: '1' }, only: { type: 'string', default: '' },
} });
if (!target) throw new Error('node tools/office/samples.ts <directory>');
mkdirSync(target, { recursive: true });
const said: Record<string, string> = {};
const save = (name: string, data: Uint8Array, about = ''): void => { writeFileSync(join(target, name), data); said[name] = about; };
const steps = Number(values.steps), seed = Number(values.seed);

// ---- made here ----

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

const WORD = ['docx', 'doc', 'rtf', 'odt'] as const, SHEETS = ['xlsx', 'xlsb', 'xls', 'ods'] as const, SLIDES = ['pptx', 'ppt', 'odp'] as const;
const from = (path: string): Promise<Record<string, unknown>> => import(`../../examples/${path}.ts`) as Promise<Record<string, unknown>>;
if (values.only !== 'edited') {
  const [form, invoice, letter, letters, newsletter, report] = await Promise.all(['form', 'invoice', 'letter', 'mail-merge', 'newsletter', 'report'].map((name) => from(`word/${name}`)));
  const texts = { form: form!['form'], filled: form!['filled'], invoice: invoice!['invoice'], letter: letter!['letter'], letters: letters!['letters'], newsletter: newsletter!['newsletter'], report: (report!['report'] as () => unknown)(), everything: everything() } as Record<string, word.WordDocument>;
  for (const [name, document] of Object.entries(texts)) for (const format of WORD) save(`made-${name}.${format}`, await word.write(document, format));
  const [budget, sales, bill, loan, orders, quarter, timesheet] = await Promise.all(['budget', 'export', 'invoice', 'loan', 'orders', 'report', 'timesheet'].map((name) => from(`sheets/${name}`)));
  const books = { budget: budget!['budget'], sales: (sales!['sheetOfSales'] as () => unknown)(), invoice: bill!['invoice'], loan: loan!['loan'], orders: orders!['openOrders'], report: quarter!['report'], timesheet: timesheet!['timesheet'], pivots: pivots() } as Record<string, sheets.Workbook>;
  for (const [name, book] of Object.entries(books)) for (const format of SHEETS) save(`made-${name}.${format}`, await sheets.write(book, format));
  const decks: Record<string, slides.Presentation> = { everything: oneOfEverything(undefined, { fonts }) };
  for (const name of ['album', 'company', 'pitch', 'report', 'topics']) decks[name] = (await from(`slides/${name}`))[name] as slides.Presentation;
  for (const name of ['planets', 'zoom', 'layers', 'race', 'neon', 'passages']) decks[name] = (await from(`slides/effects/${name}`))[name] as slides.Presentation;
  for (const [name, deck] of Object.entries(decks)) for (const format of SLIDES) save(`made-${name}.${format}`, await slides.write(deck, format));
}

// ---- real ones, edited ----

const STRANGE = /fuzz|crash|cve|attack|bomb|exploit|poc|corrupt|invalid|broken|malicious|macro|vba|ole|embed|link|extern|password|encrypt|protect/i;
// What a program would run, open or load.
const RISKY = /vbaProject|activeX|oleObject|embeddings\/|externalLink|attachedTemplate|ObjectPool|_VBA_PROJECT|Equation Native/;
const isHarmless = (data: Uint8Array): boolean => !RISKY.test(Buffer.from(data).toString('latin1')) && !RISKY.test(Buffer.from(data).toString('utf16le'));
const HOME: TextSelection = { anchor: { path: ['body'], offset: 0 }, focus: { path: ['body'], offset: 0 } };

async function edited(app: 'word' | 'sheets' | 'slides', format: string, data: Uint8Array, name: string, i: number): Promise<{ readonly plain: Uint8Array; readonly data: Uint8Array; readonly done: string }> {
  const done: string[] = [];
  if (app === 'word') {
    const read = await word.read(data, { name }), roll = dice(seed * 1000 + i), names = Object.keys(COMMANDS), who = { author: 'A', date: '2026-01-01T00:00:00Z' };
    let document = applyAll(read, repairWord(read)), selection = HOME;
    for (let step = 0; step < steps * 2; step++) {
      const command = step % 2 ? names[roll(names.length)]! : 'anywhere', edit = COMMANDS[command]!(document, selection, roll), recorded = i % 2 ? tracked(document, selection, edit, who) : edit;
      document = applyAll(document, recorded.ops);
      ({ selection } = recorded);
      if (recorded.ops.length) done.push(command);
    }
    return { plain: await word.write(read, format as word.WordFormat), data: await word.write(document, format as word.WordFormat), done: done.join(' ') };
  }
  if (app === 'sheets') {
    const read = await sheets.read(data, { name }), roll = random(seed * 1000 + i);
    let book = applyAll(read, repairWorkbook(read));
    for (let step = 0; step < steps; step++) { const { label, result } = anyCommand(book, roll); if (result.ops.length) { book = applyAll(book, result.ops); done.push(label); } }
    return { plain: await sheets.write(read, format as sheets.WorkbookFormat), data: await sheets.write(book, format as sheets.WorkbookFormat), done: done.join(', ') };
  }
  const read = await slides.read(data, { name }), roll = dice(seed * 1000 + i);
  let deck = applyAll(read, repairSlides(read));
  for (let step = 0; step < steps; step++) { const made = randomEdit(deck, roll, { fonts }); if (made?.edit.ops.length) { deck = applyAll(deck, made.edit.ops); done.push(made.detail ? `${made.name}.${made.detail}` : made.name); } }
  return { plain: await slides.write(read, format as slides.PresentationFormat), data: await slides.write(deck, format as slides.PresentationFormat), done: done.join(' ') };
}

const documents = (await corpus()).filter(({ password, flags, size, path }) => password === undefined && !flags.includes('encrypted') && size < 300_000 && size > 8000 && !STRANGE.test(path)).sort((a, b) => (a.sha256 < b.sha256 ? -1 : 1));
if (values.only !== 'made') for (const [app, formats] of [['word', ['docx', 'doc']], ['sheets', ['xlsx', 'xls']], ['slides', ['pptx', 'ppt']]] as const) for (const format of formats) {
  const all = documents.filter((file) => file.format === format), count = Number(values.edited);
  for (let at = (seed * 97) % 200, made = 0; made < count && at < all.length; at += Math.max(1, Math.floor(all.length / (count * 5)))) {
    const { path, sha256 } = all[at]!, id = sha256.slice(0, 8), source = new Uint8Array(readFileSync(join(LAB, 'corpus', path)));
    if (!isHarmless(source)) continue;
    try {
      const { plain, data, done } = await edited(app, format, source, path, made);
      if (!isHarmless(data)) continue;
      save(`edited-${id}.${format}`, data, `${path}: ${done}`);
      save(`plain-${id}.${format}`, plain, path);
      made++;
    } catch (error) {
      console.log(`${path}: ${String(error).slice(0, 200)}`);
    }
  }
}
writeFileSync(join(target, 'samples.json'), JSON.stringify(said, null, 1));
console.log(`${Object.keys(said).length} documents`);
