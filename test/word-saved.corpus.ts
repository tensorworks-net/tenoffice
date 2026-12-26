// Whether other programs still open what has been edited here, and find the same text in it. Takes real documents, does ten
// commands at random to each (with tracking in every other one), saves them in their own format and has LibreOffice open them.
// Then the text of all their parts is compared, and what checks files against their specifications has a look at them. The
// same is done with the files as they are, saved without a change: only what is worse in the edited one comes from editing.
//
//   ./dev node test/word-saved.corpus.ts [part of a path] [--formats docx,doc,rtf,odt] [--files 75 (of each)] [--steps 10] [--seed 1]
//     [--show 3] [--keep] [--largest 500]
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { applyAll } from '../src/core/document/op.ts';
import { textsIn } from '../src/core/text/edit/index.ts';
import { isParagraph, type RichText } from '../src/core/text/text.ts';
import { repair, tracked, type TextSelection } from '../src/word/edit/index.ts';
import { COMMANDS } from '../src/word/edit/fuzzing.ts';
import { read, write, type WordFormat } from '../src/word/index.ts';
import type { FieldStart, WordDocument } from '../src/word/model.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus } from '../tools/documents.ts';
import { dice, pick } from './dice.ts';
import { strictFile } from './strict/doc.ts';

const { values, positionals: [wanted = ''] } = parseArgs({ allowPositionals: true, options: {
  formats: { type: 'string', default: 'docx,doc,rtf,odt' }, files: { type: 'string', default: '75' }, steps: { type: 'string', default: '10' }, seed: { type: 'string', default: '1' },
  show: { type: 'string', default: '3' }, keep: { type: 'boolean' }, largest: { type: 'string', default: '500' },
} });
const work = mkdtempSync(join(LAB, 'tmp/word-saved-')), KINDS = ['plain', 'edited'] as const, who = { author: 'A', date: '2024-01-01T00:00:00Z' };
const names = Object.keys(COMMANDS), HOME: TextSelection = { anchor: { path: ['body'], offset: 0 }, focus: { path: ['body'], offset: 0 } };

// ---- what is in a document ----

// What fields say that change when a program opens the file, or that programs keep in other ways.
const CHANGING = /^\s*(?:PAGE|NUMPAGES|SECTIONPAGES|NUMWORDS|NUMCHARS|DATE|TIME|SAVEDATE|PRINTDATE|CREATEDATE|EDITTIME|FILENAME|=|TC|XE|SEQ|FORM|MERGEFIELD|PAGEREF|REF|TOC|INDEX|DOCPROPERTY|AUTHOR|TITLE|SUBJECT|STYLEREF)/i;

// Every word, with how often it is there. Where a word is does not matter: programs have their texts in other orders. Of what
// is only marked as deleted it is the number of letters, for it may stand on either side of what is new.
function wordsOf(document: WordDocument): Map<string, number> {
  const words = new Map<string, number>();
  let deleted = 0;
  const lineOf = ({ blocks }: RichText): string => {
    const line: string[] = [], left: boolean[] = []; // of the fields around, whether they are left out
    for (const block of blocks) {
      if (!isParagraph(block)) continue;
      for (const { text, embed, props } of block.content) {
        if (embed?.type === 'fieldStart') left.push(CHANGING.test((embed as FieldStart).instruction));
        else if (embed?.type === 'fieldEnd') left.pop();
        else if (left.includes(true)) continue;
        else if (props.deleted) deleted += text?.replace(/\s/g, '').length ?? 0;
        else line.push(text ?? (embed!.type.endsWith('Start') || embed!.type.endsWith('End') ? '' : ' '));
      }
      line.push('\n');
    }
    return line.join('');
  };
  // LibreOffice has fewer kinds of headers, and no separators of notes. Letters that only look like others or that nobody sees
  // are the same to us.
  for (const { path, text } of textsIn(document)) if (path[0] !== 'headers' && path[0] !== 'noteSeparators') for (const word of lineOf(text).normalize('NFKC').replace(/[\u00ad\u200b-\u200f\u2060\ufeff\u0000-\u0008\f\ue000-\uf8ff]/g, '').split(/[\s\u00a0]+/)) if (word) words.set(word, (words.get(word) ?? 0) + 1);
  if (deleted) words.set(`(${deleted} letters deleted)`, 1);
  return words;
}
const without = (all: ReadonlyMap<string, number>, some: ReadonlyMap<string, number>): Map<string, number> => new Map([...all].map(([word, count]) => [word, count - (some.get(word) ?? 0)] as const).filter(([, count]) => count > 0));

// ---- doing something to it ----

const failure = (error: unknown): string => String((error as Error).stack?.split('\n').slice(0, 4).map((line) => line.trim().replace(/\(?file:.*repo\//, '')).join(' ') ?? error).slice(0, 400);
function changed(document: WordDocument, roll: ReturnType<typeof dice>, isTracked: boolean): { readonly document: WordDocument; readonly done: readonly string[] } {
  let selection = HOME;
  const done: string[] = [];
  for (let step = 0; step < Number(values.steps) * 2; step++) {
    const name = step % 2 ? pick(roll, names) : 'anywhere', edit = COMMANDS[name]!(document, selection, roll), recorded = isTracked ? tracked(document, selection, edit, who) : edit;
    document = applyAll(document, recorded.ops);
    ({ selection } = recorded);
    if (recorded.ops.length) done.push(name);
  }
  return { document, done };
}

// ---- all of them ----

const problems = new Map<string, { count: number; readonly examples: string[] }>();
const note = (problem: string, example: string): void => {
  const known = problems.get(problem) ?? { count: 0, examples: [] };
  known.count++;
  if (known.examples.length < Number(values.show)) known.examples.push(example);
  problems.set(problem, known);
};
// How often each thing that a checker prints is said: `12 × what is wrong`.
const said = (output: string): Map<string, { count: number; example: string }> =>
  new Map([...output.matchAll(/^ *(\d+) × (.*?)(?: {3}(\S.*)|\n {4}(.*))?$/gm)].map(([, count, what, beside, below]) => [what!, { count: Number(count), example: beside ?? below ?? '' }]));
const checked = (script: string, directory: string): ReturnType<typeof said> =>
  said(spawnSync(join(homedir(), 'tenoffice/venv/bin/python'), ['-I', script, directory, ...(script.includes('odf') ? ['--worst', '80'] : [])], { encoding: 'utf8', maxBuffer: 1e8 }).stdout);

for (const format of values.formats.split(',') as WordFormat[]) {
  const all = (await corpus()).filter((file) => file.format === format && file.path.includes(wanted) && file.password === undefined && !file.flags.includes('encrypted') && file.size < Number(values.largest) * 1000)
    .sort((a, b) => (a.sha256 < b.sha256 ? -1 : 1)), every = Math.max(1, Math.floor(all.length / Number(values.files))), files = all.filter((_, i) => i % every === 0).slice(0, Number(values.files));
  const counts = { files: files.length, saved: 0, 'commands done': 0, 'opened by LibreOffice': 0, 'not opened, though unedited': 0, 'same text': 0, 'as different as unedited': 0, 'other text': 0 };
  const texts = new Map<string, { readonly path: string; readonly words: Readonly<Record<(typeof KINDS)[number], Map<string, number>>>; readonly done: string }>();
  const at = (kind: string, id = ''): string => join(work, `${format}-${kind}`, id);
  for (const kind of KINDS) mkdirSync(at(kind), { recursive: true });
  for (const [index, { path, sha256 }] of files.entries()) {
    const id = sha256.slice(0, 12);
    let done: readonly string[] = [];
    try {
      const document = await read(readFileSync(join(LAB, 'corpus', path))), plain = applyAll(document, repair(document)), edited = changed(plain, dice(Number(values.seed) * 100_003 + index), index % 2 === 1);
      ({ done } = edited);
      const documents = { plain, edited: edited.document }, seen = `${path}${index % 2 ? ', tracked' : ''}: ${done.join(' ')}`;
      for (const kind of KINDS) {
        const data = await write(documents[kind], format);
        writeFileSync(at(kind, `${id}.${format}`), data);
        if (format === 'doc') for (const { rule, detail } of kind === 'edited' ? strictFile(data) : []) if (!strictFile(readFileSync(at('plain', `${id}.doc`))).some((other) => other.rule === rule)) note(`doc: ${rule}`, `${seen}: ${detail}`);
      }
      texts.set(id, { path, words: { plain: wordsOf(plain), edited: wordsOf(edited.document) }, done: seen });
      counts.saved++;
      counts['commands done'] += done.length;
    } catch (error) { note(`${format}: ${failure(error)}`, path); }
  }
  // LibreOffice reads both and says what it has read as OpenDocument.
  for (const kind of KINDS) execFileSync(process.execPath, ['test/xls.convert.ts', format, 'fodt', '--directory', at(kind)], { stdio: ['ignore', 'ignore', 'inherit'] });
  for (const [id, { path, words, done }] of texts) {
    const seen = async (kind: (typeof KINDS)[number]): Promise<Map<string, number> | undefined> => {
      const file = join(work, `${format}-${kind}-fodt`, `${id}.fodt`);
      return existsSync(file) ? wordsOf(await read(readFileSync(file))) : undefined;
    };
    try {
      const plain = await seen('plain'), edited = await seen('edited');
      if (!plain) { counts['not opened, though unedited']++; continue; }
      if (!edited) { note(`${format}: LibreOffice does not open it`, `${id} ${done}`); continue; }
      counts['opened by LibreOffice']++;
      const lost = without(words.edited, edited), more = without(edited, words.edited);
      if (!lost.size && !more.size) { counts['same text']++; continue; }
      const newly = [without(lost, without(words.plain, plain)), without(more, without(plain, words.plain))] as const;
      if (!newly[0].size && !newly[1].size) { counts['as different as unedited']++; continue; }
      counts['other text']++;
      const some = (list: ReadonlyMap<string, number>): string => [...list].slice(0, 12).map(([word, count]) => `${word.slice(0, 30)}${count > 1 ? `×${count}` : ''}`).join(' ');
      note(`${format}: other text in LibreOffice`, `${id} ${done}\n      lost: ${some(newly[0])}\n      more: ${some(newly[1])}`);
    } catch (error) { note(`${format}, what LibreOffice made of it: ${failure(error)}`, path); }
  }
  const script = { docx: 'test/docx.validate.py', odt: 'test/odf.validate.py' }[format as string];
  if (script) {
    const [plain, edited] = KINDS.map((kind) => checked(script, at(kind))) as [ReturnType<typeof said>, ReturnType<typeof said>];
    for (const [problem, { count, example }] of edited) if (count > (plain.get(problem)?.count ?? 0)) note(`${format}: ${count - (plain.get(problem)?.count ?? 0)} more × ${problem}`, `${example} ${texts.get(example.slice(0, 12))?.done ?? ''}`);
  }
  console.log(format, counts);
  for (const [problem, { count, examples }] of [...problems].sort((a, b) => b[1].count - a[1].count)) console.log(`${count} × ${problem}\n    ${examples.join('\n    ')}`);
  problems.clear();                        // said by format, for a long run may be stopped
}
if (values.keep) console.log(`the files are in ${work}`);
else rmSync(work, { recursive: true, force: true });
