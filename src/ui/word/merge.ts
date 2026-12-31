// Letters to the people in a list: what of the list the document says, how it reads to each of them, and all of them as files or on
// paper. The document itself stays as it is. The list is known for as long as this is open, and is in no file.
import type { AnyDocument } from '../../index.ts';
import type { TextEdit, TextSelection } from '../../core/text/edit/selection.ts';
import { writeZip, type ZipFile } from '../../core/package/zip.ts';
import { recipientsIn, type Recipients } from '../../recipients.ts';
import { insertField, insertMergeField } from '../../word/edit/fields.ts';
import { joinDocuments } from '../../word/edit/join.ts';
import { columnsIn, isLetter, letterFor, lettersOf, type Letter, type LetterFacts } from '../../word/fields/merge.ts';
import { greetingFor, hasColumn, rowName } from '../../word/fields/rows.ts';
import type { WordDocument } from '../../word/model.ts';
import type { OtherFile } from '../file/open.ts';
import { dataOf, giveDocument, giveFile, nameOf, printOf } from '../file/save.ts';
import type { Entries, Option } from '../kit/control.ts';
import { ask } from '../kit/form.ts';
import type { WordUi } from './ui.ts';

const SLICE = 50, QUIET = 800;             // milliseconds: of work at a time, and until it is said how far it is
const MOST = 1000;                         // so many are in the list to choose from. Others are found by writing who it is

export async function startMerge(ui: WordUi, { document: workbook }: OtherFile<'sheets'>): Promise<void> {
  const lists = await recipientsIn(workbook);
  let [list] = lists;
  if (!list) { ui.kit.say('This spreadsheet has a row of names at most, and nobody to write to', 'error'); return; }
  if (lists.length > 1) {
    const given = await ask(ui.kit, 'Recipients', { fields: { sheet: { kind: 'choice', label: 'Sheet', options: lists.map(({ sheet, rows }, i) => [String(i), `${sheet} (${rows.length.toLocaleString()})`] as const) } }, done: 'Use', width: 320 });
    if (!given) return;
    list = lists[Number(given.sheet)]!;
  }
  const merging = ui.merging = new Merging(ui, list, await ui.facts()), names = list.columns.map(({ name }) => name), missing = columnsIn(ui.document).filter((name) => !hasColumn(names, name));
  merging.isShown = isLetter(ui.document);
  ui.refresh();
  if (missing.length) ui.kit.say(`The list has no ${new Intl.ListFormat('en', { type: 'disjunction' }).format(missing.map((name) => `\u201c${name}\u201d`))}`, 'error');
}

// What can be put in where the caret is: a column, or what is put together from several.
export function fieldEntries({ merging }: WordUi): Entries<WordUi> {
  if (!merging) return [];
  const { columns } = merging.list, put = (label: string, command: (document: WordDocument, at: TextSelection) => TextEdit) => ({ label, run: (ui: WordUi) => { ui.text(command); } });
  const field = (label: string, instruction: string, result: string) => put(label, (document, at) => insertField(document, at, instruction, { result: `\u00ab${result}\u00bb` }));
  return [
    ...columns.map(({ name, format }) => put(name, (document, at) => insertMergeField(document, at, name, format === undefined ? {} : { format }))), '-',
    field('Address', 'ADDRESSBLOCK', 'AddressBlock'), field('Greeting', greetingFor(columns.map(({ name }) => name)), 'GreetingLine'), field('Go on to the next recipient', 'NEXT', 'Next Record'),
  ];
}

export class Merging {
  readonly list: Recipients;
  readonly #ui: WordUi;
  readonly #facts: LetterFacts;
  #at = 0;
  #isShown = false;
  #made: { readonly document: WordDocument; readonly at: number; readonly letter: WordDocument | undefined } | undefined;

  constructor(ui: WordUi, list: Recipients, facts: LetterFacts) {
    this.#ui = ui;
    this.list = list;
    this.#facts = facts;
  }

  // ---- one of them, on the pages ----

  get at(): number { return this.#at; }    // whom of the list it is for, from 0 on
  has(at: number): boolean { return at >= 0 && at < this.list.rows.length; }
  go(at: number): void {
    if (!this.has(at)) return;
    this.#at = at;
    this.#isShown = true;
    this.#ui.refresh();
    if (!this.#letter) this.#ui.kit.say('There is no letter to this one');
  }
  get isShown(): boolean { return this.#isShown; }
  set isShown(isShown: boolean) {
    if (isShown === this.#isShown) return;
    this.#isShown = isShown;
    this.#ui.refresh();
  }
  // Undefined while the document is seen. Of whom it leaves out, by a field that says so, there is only that to see.
  get letter(): WordDocument | undefined { return this.#isShown ? this.#letter ?? this.#ui.document : undefined; }
  get #letter(): WordDocument | undefined {
    const { document } = this.#ui;
    if (this.#made?.document !== document || this.#made.at !== this.#at) this.#made = { document, at: this.#at, letter: letterFor(document, this.list.rows, this.#at, this.#facts) };
    return this.#made.letter;
  }

  said(at = this.#at): string { return `${(at + 1).toLocaleString()} of ${this.list.rows.length.toLocaleString()}`; }
  options(): Option[] {
    const { document } = this.#ui;
    return this.list.rows.slice(0, MOST).map((row, at) => ({ value: this.said(at), label: rowName(row, document) || this.said(at), note: (at + 1).toLocaleString() }));
  }
  // By the number or by the name.
  find(text: string): void {
    const number = /^([\d.,\u00a0\u202f ]+)(?:of\b.*)?$/.exec(text.trim())?.[1]?.replace(/\D/g, ''), { document } = this.#ui, wanted = text.trim().toLowerCase();
    if (number) { this.go(Math.min(Number(number), this.list.rows.length) - 1); return; }
    const names = this.list.rows.map((row) => rowName(row, document).toLowerCase()), begins = names.findIndex((name) => name.startsWith(wanted)), at = begins < 0 ? names.findIndex((name) => name.includes(wanted)) : begins;
    if (at < 0) this.#ui.kit.say(`Nobody is called ${text.trim()}`);
    else this.go(at);
  }

  end(): void {
    const ui = this.#ui;
    if (ui.merging !== this) return;
    ui.merging = undefined;
    ui.refresh();
  }

  // ---- all of them ----

  async print(isOne = false): Promise<void> {
    const document = isOne ? this.letter : await this.#joined();
    if (document) await printOf(this.#ui, {}, () => Promise.resolve(document));
  }
  async giveOne(format: 'pdf' | 'docx'): Promise<void> {
    const document = await this.#joined();
    if (document) await giveDocument(this.#ui, document, format, this.#name);
  }
  async giveEach(format: 'pdf' | 'docx'): Promise<void> {
    const { rows } = this.list, template = this.#ui.document, digits = String(rows.length).length;
    const files = await this.#all(async ({ document, row }): Promise<ZipFile> => {
      const name = nameOf(document, `${String(row + 1).padStart(digits, '0')} ${rowName(rows[row]!, template)}`);
      return { name: `${name}.${format}`, data: await dataOf(this.#ui, document, format, name) };
    });
    if (files) giveFile(this.#ui, { name: `${this.#name}.zip`, type: 'application/zip', data: writeZip(files) });
  }

  get #name(): string { return `${nameOf(this.#ui.document as AnyDocument, this.#ui.options.fileName)} letters`; }
  async #joined(): Promise<WordDocument | undefined> {
    const letters = await this.#all(({ document }) => document);
    return letters && joinDocuments(letters);
  }

  // Whoever has thousands of them can go on meanwhile, and end it.
  async #all<T>(make: (letter: Letter) => T | Promise<T>): Promise<T[] | undefined> {
    const { kit, document } = this.#ui, { rows } = this.list, made: T[] = [], facts = { ...this.#facts, now: new Date() };
    let until = performance.now() + SLICE, told = performance.now();
    for (const letter of lettersOf(document, rows, facts)) {
      made.push(await make(letter));
      const now = performance.now();
      if (now < until) continue;
      if (now - told > QUIET) {
        told = now;
        kit.say(`${(letter.row + 1).toLocaleString()} of ${rows.length.toLocaleString()} letters`);
      }
      await new Promise((next) => { setTimeout(next); });
      if (this.#ui.merging !== this) return undefined;
      until = performance.now() + SLICE;
    }
    if (made.length) return made;
    kit.say('There are no letters', 'error');
    return undefined;
  }
}
