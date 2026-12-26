// Whether the books that are made of Word documents are right in the eyes of epubcheck, the validator of the W3C, and whether what is
// read of them again is the same text. On server1, which has Java:
//
//   ./dev node test/books.ts --number 40 [--seed 1] [--files <part of a path>] [--format docx] [--plain]
//   ./dev node test/books.ts --read ~/tenoffice/corpus/pandoc-other     # reads books instead, and says what is in them
import { spawn } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { isParagraph } from '../src/core/text/text.ts';
import { read, write, type WordDocument } from '../src/word/index.ts';
import { textsIn } from '../src/word/walk.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus, openDocument } from '../tools/documents.ts';
import { fonts } from '../tools/environment.ts';
import { dice, pick } from './dice.ts';

const { values } = parseArgs({ options: {
  number: { type: 'string', default: '20' }, seed: { type: 'string', default: '1' }, files: { type: 'string', default: '' }, format: { type: 'string' }, plain: { type: 'boolean' }, read: { type: 'string' }, keep: { type: 'string' },
} });
const lettersOf = (document: WordDocument): string => [...textsIn(document.body)].flatMap(({ blocks }) => blocks.filter(isParagraph)).map(({ content }) => content.map(({ text = '' }) => text).join('')).join('').replace(/\s+/g, '');

if (values.read) {
  for (const name of (await readdir(values.read, { recursive: true })).filter((name) => name.endsWith('.epub')).sort()) {
    const start = performance.now(), warnings: string[] = [];
    try {
      const document = await read(await readFile(join(values.read, name)), { onWarning: ({ message }) => warnings.push(message) }), styles = new Map<string, number>();
      for (const { props } of document.body.blocks.filter(isParagraph)) styles.set(props.style ?? 'Normal', (styles.get(props.style ?? 'Normal') ?? 0) + 1);
      const { title, author, language } = document.properties;
      console.log(`${name}: ${Math.round(performance.now() - start)} ms, ${document.body.blocks.length} blocks, ${lettersOf(document).length} letters, ${Object.keys(document.media).length} pictures, ${[title, author, language].join(' / ')}, ${[...styles].map((each) => each.join(' ')).join(', ')} ${warnings.join('; ')}`);
    } catch (error) { console.log(`${name}: ${String(error)}`); }
  }
  process.exit();
}

interface Message { readonly severity: string; readonly ID: string; readonly message: string; readonly locations: readonly { readonly path: string; readonly line: number }[] }
const check = (file: string): Promise<readonly Message[]> => new Promise((resolve, reject) => {
  const child = spawn(join(LAB, 'opt/jre/bin/java'), ['-Xmx1g', '-jar', join(LAB, 'opt/epubcheck/epubcheck.jar'), file, '--json', '-', '--quiet']), parts: Buffer[] = [];
  child.stdout.on('data', (part: Buffer) => parts.push(part));
  child.on('error', reject);
  child.on('close', () => { const text = Buffer.concat(parts).toString(); try { resolve((JSON.parse(text.slice(text.indexOf('{'))) as { messages: Message[] }).messages); } catch { reject(new Error(`epubcheck said: ${text.slice(0, 300)}`)); } });
});

const roll = dice(Number(values.seed)), all = (await corpus()).filter(({ app, format, path, flags }) => app === 'word' && (!values.format || format === values.format) && path.includes(values.files) && !flags.includes('encrypted') && !flags.includes('corrupt'));
const chosen = values.files ? all : Array.from({ length: Number(values.number) }, () => pick(roll, all)), directory = await mkdtemp(join(LAB, 'tmp/epub-')), found = new Map<string, { count: number; first: string }>();
const tell = (what: string, where: string): void => { const known = found.get(what); if (known) known.count++; else found.set(what, { count: 1, first: where }); };
let right = 0, made = 0;
const waiting = [...chosen.entries()];
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let next = waiting.shift(); next; next = waiting.shift()) {
    const [i, { path }] = next, file = join(directory, `${i}.epub`);
    try {
      const { document } = await openDocument(await readFile(join(LAB, 'corpus', path)), path), word = document as WordDocument, book = await write(word, 'epub', { fonts, plain: values.plain } as object);
      made++;
      await writeFile(file, book);
      if (values.keep) await writeFile(values.keep, book);
      const problems = (await check(file)).filter(({ severity }) => severity !== 'USAGE' && severity !== 'INFO');
      if (!problems.length) right++;
      for (const problem of new Map(problems.map((each) => [each.ID + each.message.replace(/"[^"]*"/g, '""'), each])).values()) tell(`${problem.severity} ${problem.ID} ${problem.message.replace(/\s+/g, ' ').slice(0, 220)}`, `${path} ${problem.locations[0]?.path}:${problem.locations[0]?.line}`);
      if (lettersOf(await read(book)).length < 0.98 * lettersOf(word).length) tell('less text than in the document', path);
    } catch (error) { tell(`failed: ${String(error).slice(0, 160)}`, path); }
    await rm(file, { force: true });
  }
}));
await rm(directory, { recursive: true, force: true });
for (const [what, { count, first }] of [...found].sort(([, a], [, b]) => b.count - a.count)) console.log(`${String(count).padStart(5)}  ${what}\n         ${first}`);
console.log(`${made} books of ${chosen.length} documents, ${right} without anything to say about them`);
