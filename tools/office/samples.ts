// Documents to be opened in Microsoft's own programs by check.ps1: the examples in every format that Office opens, one of everything,
// and real documents after random edits. Those have no macros, no objects and nothing that they would load from elsewhere,
// for they are opened on somebody's own computer.
//
//   ./dev light node --conditions=source tools/office/samples.ts <directory> [--edited 6 (of each format)] [--steps 12] [--seed 1] [--only edited|made|commands|charts|real] [--changed] [--trace <id or name>]
//
// --only commands: the largest example after each kind of edit by itself, done --steps times.
// --only charts: every kind of chart with one, two and three series, in every format that has charts.
// --only real: --edited documents of each format, or of the --formats, as they are in the corpus, by their hashes, for tools/reference/office.ts.
// --changed: only the examples that are written otherwise than when Office last opened them (test/office/seen). Whether Office still
// opens those no test can say.
import './steady.ts';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { dice } from '../../test/dice.ts';
import { CHART_KINDS, createChart, type ChartKind } from '../../src/core/chart/create.ts';
import type { ChartData } from '../../src/core/chart/model.ts';
import { applyAll } from '../../src/core/document/op.ts';
import * as sheets from '../../src/sheets/index.ts';
import { repair as repairWorkbook } from '../../src/sheets/edit/check.ts';
import { random } from '../../src/sheets/edit/testing.ts';
import { anyCommand, COMMAND_NAMES as SHEET_COMMANDS } from '../../src/sheets/edit/trying.ts';
import * as slides from '../../src/slides/index.ts';
import { repair as repairSlides } from '../../src/slides/edit/index.ts';
import { COMMAND_NAMES as SLIDE_COMMANDS, randomEdit } from '../../src/slides/edit/testing.ts';
import * as word from '../../src/word/index.ts';
import { COMMANDS } from '../../src/word/edit/fuzzing.ts';
import { repair as repairWord, tracked, type TextSelection } from '../../src/word/edit/index.ts';
import { LAB } from '../corpus/source.ts';
import { corpus } from '../documents.ts';
import { fonts } from '../environment.ts';
import * as examples from './examples.ts';

const { values, positionals: [target] } = parseArgs({ allowPositionals: true, options: {
  edited: { type: 'string', default: '6' }, steps: { type: 'string', default: '12' }, seed: { type: 'string', default: '1' }, only: { type: 'string', default: '' }, formats: { type: 'string', default: 'docx,doc,rtf,xlsx,xls,xlsb,pptx,ppt' }, trace: { type: 'string', default: '' }, changed: { type: 'boolean', default: false },
} });
if (!target) throw new Error('node tools/office/samples.ts <directory>');
mkdirSync(target, { recursive: true });
const said: Record<string, string> = {};
const opened = new Set(values.changed ? ['word', 'excel', 'powerpoint'].flatMap((app) =>
  Object.values(JSON.parse(readFileSync(new URL(`../../test/office/seen/${app}.json`, import.meta.url), 'utf8')) as Record<string, Record<string, { readonly hash: string }>>).flatMap((formats) => Object.values(formats).map(({ hash }) => hash))) : []);
const save = (name: string, data: Uint8Array, about = ''): void => {
  if (opened.has(createHash('sha256').update(data).digest('hex'))) return;
  writeFileSync(join(target, name), data); said[name] = about; };
const steps = Number(values.steps), seed = Number(values.seed);

// ---- made here ----

if (!values.only || values.only === 'made') {
  const { sheetOfSales } = await import('../../examples/sheets/export.ts');
  for (const [name, document] of Object.entries(examples.documents())) for (const format of examples.WORD) save(`made-${name}.${format}`, await word.write(document, format));
  for (const [name, book] of Object.entries({ ...examples.workbooks(), ...(!values.changed && { sales: sheetOfSales() }) })) for (const format of examples.SHEETS) save(`made-${name}.${format}`, await sheets.write(book, format));
  for (const [name, deck] of Object.entries(examples.presentations())) for (const format of examples.SLIDES) save(`made-${name}.${format}`, await slides.write(deck, format));
}

// ---- charts ----

if (values.only === 'charts') {
  const texts = (...values: readonly string[]): ChartData => ({ values }), size = { width: 500, height: 300 };
  for (const kind of Object.keys(CHART_KINDS) as ChartKind[]) for (const count of [1, 2, 3]) {
    const series = Array.from({ length: count }, (_, i) => ({ name: texts(`S${i + 1}`), values: { values: [3 + i, 5, 2 + i, 4] } })), name = `charts-${kind}-${count}`;
    const drawing = { type: 'chart', id: '50', name: 'Chart', frame: { x: 100, y: 120, ...size }, chart: createChart(kind, { categories: texts('a', 'b', 'c', 'd'), series }, { onSlide: true }) } as const, inline: word.InlineDrawing = { type: 'drawing', drawing };
    const page = word.createDocument([{ type: 'paragraph', props: {}, content: [{ text: kind, props: {} }, { embed: inline, props: {} }] }]);
    const book = sheets.createWorkbook({ sheets: [{ ...sheets.createSheet('Chart', 's1'), drawings: [{ anchor: { x: 20, y: 20, ...size }, drawing }] }] });
    const deck = slides.createPresentation({ slides: [{ title: kind }] }), shown = { ...deck, slides: deck.slides.map((slide) => ({ ...slide, shapes: [...slide.shapes, drawing] })) };
    for (const format of ['docx', 'doc'] as const) save(`${name}.${format}`, await word.write(page, format));
    for (const format of ['xlsx', 'xlsb', 'xls'] as const) save(`${name}.${format}`, await sheets.write(book, format));
    for (const format of ['pptx', 'ppt'] as const) save(`${name}.${format}`, await slides.write(shown, format));
  }
}

// ---- real ones, edited ----

const STRANGE = /fuzz|crash|cve|attack|bomb|exploit|poc|corrupt|invalid|broken|malicious|macro|vba|ole|embed|link|extern|password|encrypt|protect/i;
// What a program would run, open or load.
const RISKY = /vbaProject|activeX|oleObject|embeddings\/|externalLink|attachedTemplate|ObjectPool|_VBA_PROJECT|Equation Native/;
const isHarmless = (data: Uint8Array): boolean => !RISKY.test(Buffer.from(data).toString('latin1')) && !RISKY.test(Buffer.from(data).toString('utf16le'));
const HOME: TextSelection = { anchor: { path: ['body'], offset: 0 }, focus: { path: ['body'], offset: 0 } };

async function edited(app: 'word' | 'sheets' | 'slides', format: string, data: Uint8Array, name: string, i: number, among?: readonly string[], onState?: (label: string, write: () => Promise<Uint8Array>) => Promise<void>): Promise<{ readonly plain: Uint8Array; readonly data: Uint8Array; readonly done: string }> {
  const done: string[] = [];
  if (app === 'word') {
    const read = await word.read(data, { name }), roll = dice(seed * 1000 + i), names = among ?? Object.keys(COMMANDS), who = { author: 'A', date: '2026-01-01T00:00:00Z' };
    let document = applyAll(read, repairWord(read)), selection = HOME;
    for (let step = 0; step < steps * 2; step++) {
      const command = step % 2 ? names[roll(names.length)]! : 'anywhere', edit = COMMANDS[command]!(document, selection, roll), recorded = i % 2 ? tracked(document, selection, edit, who) : edit;
      document = applyAll(document, recorded.ops);
      ({ selection } = recorded);
      if (!recorded.ops.length) continue;
      done.push(command);
      const state = document;
      await onState?.(command, () => word.write(state, format as word.WordFormat));
    }
    return { plain: await word.write(read, format as word.WordFormat), data: await word.write(document, format as word.WordFormat), done: done.join(' ') };
  }
  if (app === 'sheets') {
    const read = await sheets.read(data, { name }), roll = random(seed * 1000 + i);
    let book = applyAll(read, repairWorkbook(read));
    for (let step = 0; step < steps; step++) {
      const { label, result } = anyCommand(book, roll, among);
      if (!result.ops.length) continue;
      book = applyAll(book, result.ops);
      done.push(label);
      const state = book;
      await onState?.(label, () => sheets.write(state, format as sheets.WorkbookFormat));
    }
    return { plain: await sheets.write(read, format as sheets.WorkbookFormat), data: await sheets.write(book, format as sheets.WorkbookFormat), done: done.join(', ') };
  }
  const read = await slides.read(data, { name }), roll = dice(seed * 1000 + i);
  let deck = applyAll(read, repairSlides(read));
  for (let step = 0; step < steps; step++) {
    const made = randomEdit(deck, roll, { fonts }, among);
    if (!made?.edit.ops.length) continue;
    deck = applyAll(deck, made.edit.ops);
    const label = made.detail ? `${made.name}.${made.detail}` : made.name, state = deck;
    done.push(label);
    await onState?.(label, () => slides.write(state, format as slides.PresentationFormat));
  }
  return { plain: await slides.write(read, format as slides.PresentationFormat), data: await slides.write(deck, format as slides.PresentationFormat), done: done.join(' ') };
}

const documents = (await corpus()).filter(({ password, flags, size, path }) => password === undefined && !flags.includes('encrypted') && size < 300_000 && size > 8000 && !STRANGE.test(path)).sort((a, b) => (a.sha256 < b.sha256 ? -1 : 1));
if (!values.only || values.only === 'edited') for (const [app, formats] of [['word', ['docx', 'doc']], ['sheets', ['xlsx', 'xls']], ['slides', ['pptx', 'ppt']]] as const) for (const format of formats) {
  const all = documents.filter((file) => file.format === format), count = Number(values.edited);
  for (let at = (seed * 97) % 200, made = 0; made < count && at < all.length; at += Math.max(1, Math.floor(all.length / (count * 5)))) {
    const { path, sha256 } = all[at]!, id = sha256.slice(0, 8), source = new Uint8Array(readFileSync(join(LAB, 'corpus', path)));
    if (!isHarmless(source)) continue;
    try {
      // With --trace <id> only that one is saved, but as it is after each edit: to find the one that does harm.
      const isTraced = values.trace !== '' && id.startsWith(values.trace);
      let state = 0;
      const { plain, data, done } = await edited(app, format, source, path, made, undefined, isTraced ? async (label, write) => save(`state-${id}-${String(++state).padStart(3, '0')}.${format}`, await write(), label) : undefined);
      if (!isHarmless(data)) continue;
      if (values.trace && !isTraced) { made++; continue; }
      save(`edited-${id}.${format}`, data, `${path}: ${done}`);
      save(`plain-${id}.${format}`, plain, path);
      made++;
    } catch (error) {
      console.log(`${path}: ${String(error).slice(0, 200)}`);
    }
  }
}

// ---- real ones as they are ----

if (values.only === 'real') for (const format of values.formats.split(',')) {
  const all = documents.filter((file) => file.format === format), step = Math.max(1, Math.floor(all.length / (Number(values.edited) * 3)));
  for (let at = (seed * 97) % step, made = 0; made < Number(values.edited) && at < all.length; at += step) {
    const { path, sha256 } = all[at]!, source = new Uint8Array(readFileSync(join(LAB, 'corpus', path)));
    if (!isHarmless(source)) continue;
    save(`${sha256}.${format}`, source, path);
    made++;
  }
}

// ---- each edit by itself ----

if (values.only === 'commands') {
  const [article, deck] = [examples.documents()['everything']!, examples.presentations()['everything']!], books = Object.entries(examples.workbooks()).filter(([name]) => ['report', 'pivots', 'timesheet'].includes(name));
  const all = [
    ['word', await word.write(article, 'docx'), ['docx', 'doc'], Object.keys(COMMANDS), ''],
    ...await Promise.all(books.map(async ([name, book]) => ['sheets', await sheets.write(book, 'xlsx'), ['xlsx', 'xls'], SHEET_COMMANDS, `-${name}`] as const)),
    ['slides', await slides.write(deck, 'pptx'), ['pptx', 'ppt'], SLIDE_COMMANDS, ''],
  ] as const;
  for (const [app, data, formats, names, of] of all) for (const [i, name] of names.entries()) for (const format of formats) {
    const isTraced = values.trace === `${name}${of}.${format}`; // the name of a file that a run without --trace has made
    if (values.trace && !isTraced) continue;
    let state = 0;
    try {
      const { data: written, done } = await edited(app, format, data, 'everything', i, [name], isTraced ? async (label, write) => save(`state-${name}-${String(++state).padStart(3, '0')}.${format}`, await write(), label) : undefined);
      if (done) save(`${name}${of}.${format}`, written, done);
    } catch (error) { console.log(`${name}${of}.${format}: ${String(error).slice(0, 200)}`); }
  }
}
writeFileSync(join(target, 'samples.json'), JSON.stringify(said, null, 1));
console.log(`${Object.keys(said).length} documents`);
