// Whether what is typed is still there after saving. Something is typed into every text of a document, wherever it is: body,
// headers, notes, comments, shapes, word art, cells, notes of a slide. Then the document is saved in its own format, or in
// another one, and opened again. Counts by the kind of place what is gone, with the first files it happened in.
//
//   ./dev node test/edits-kept.corpus.ts [part of a path] [--every 1] [--from 0] [--formats docx,odt] [--as rtf] [--show 3] [--seconds 60]
//   --exact: each place by itself, with its text and what it is in
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { applyAll, get } from '../src/core/document/op.ts';
import { caret, textsIn, typeText } from '../src/core/text/edit/index.ts';
import { blockStarts, isParagraph, plainText, type RichText } from '../src/core/text/text.ts';
import { read, write, type AnyDocument } from '../src/index.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus } from '../tools/documents.ts';

const { values, positionals: [wanted = ''] } = parseArgs({
  allowPositionals: true,
  options: {
    every: { type: 'string', default: '1' }, from: { type: 'string', default: '0' }, show: { type: 'string', default: '3' }, seconds: { type: 'string', default: '60' },
    formats: { type: 'string', default: 'docx,docm,dotx,doc,odt,rtf,pptx,pptm,ppsx,ppt,odp,xlsx,xlsm,xls,xlsb,ods' }, as: { type: 'string' }, exact: { type: 'boolean', default: false },
  },
});

// At the start of its first paragraph with letters, or else of its first: not in the result of a field, which is worked out anew.
function placeIn(text: RichText): number | undefined {
  const starts = blockStarts(text), has = (letters: boolean) => text.blocks.findIndex((block) => isParagraph(block) && (!letters || (block.content[0]?.text ?? '').trim() !== ''));
  const index = has(true) >= 0 ? has(true) : has(false);
  return index < 0 ? undefined : starts[index];
}
const mark = (i: number): string => `Q${i}Z`;
const kindOf = (path: readonly (string | number)[]): string => path.map((key, i) => (typeof key === 'number' || ['media', 'headers', 'footers', 'comments'].includes(String(path[i - 1])) ? '*' : key)).join('/');

// The object a text is in, without its long parts.
function around(document: AnyDocument, path: readonly (string | number)[]): string {
  return JSON.stringify(get(document, path.slice(0, -1)), (key, value: unknown) => (key === 'text' || key === 'content' ? undefined : typeof value === 'string' ? value.slice(0, 60) : value))?.slice(0, 700) ?? '';
}

interface Lost { count: number; readonly files: Set<string> }
const lost = new Map<string, Lost>(), failed = new Map<string, Lost>();
const add = (to: Map<string, Lost>, what: string, file: string): void => {
  const entry = to.get(what) ?? { count: 0, files: new Set() };
  entry.count++;
  entry.files.add(file);
  to.set(what, entry);
};

async function check(file: string, format: string, password?: string): Promise<number> {
  let document: AnyDocument;
  try { document = await read(new Uint8Array(readFileSync(join(LAB, 'corpus', file))), { name: file, ...(password && { password }) }); } catch { return 0; } // whether it opens is for others to check
  const texts = [...textsIn(document)], typed: string[] = [], holders: string[] = [];
  // From behind: what is in a text is named by where it stands there.
  for (let i = texts.length - 1; i >= 0; i--) {
    const { path, text } = texts[i]!, at = placeIn(text);
    // Nobody types into the instructions of a field, or into a cell that is covered by a merged one.
    if (at === undefined || path.at(-1) === 'code' || path.some((key, i) => key === 'cells' && (get(document, path.slice(0, i + 2)) as { props?: { merge?: string } }).props?.merge === 'continue')) continue;
    document = applyAll(document, typeText(document, caret(path, at), mark(i)).ops);
    typed[i] = kindOf(path);
    if (values.exact) holders[i] = around(document, path); // now, for what is typed before it moves it
  }
  const warnings: string[] = [], again = await read(await write(document as never, format as never, { onWarning: ({ message }) => { warnings.push(message); } }), { name: `x.${format}` });
  const said = [...textsIn(again)].map(({ text }) => plainText(text)).join('\n');
  typed.forEach((kind, i) => {
    if (said.includes(mark(i))) return;
    if (values.exact) console.log(`${texts[i]!.path.join('/')}: ${JSON.stringify(plainText(texts[i]!.text).slice(0, 70))}\n    in ${holders[i]}`);
    add(lost, `${format} ${kind}${warnings.length ? `   (warned: ${[...new Set(warnings)].join('; ').slice(0, 90)})` : ''}`, file);
  });
  return Object.keys(typed).length;
}

const formats = values.formats.split(','), files = (await corpus()).filter(({ path, format, flags }) => formats.includes(format) && path.includes(wanted) && !flags.includes('corrupt'))
  .filter((_, i) => i % Number(values.every) === Number(values.from));
let documents = 0, texts = 0, slow = 0;
for (const { path, format, password } of files) {
  const start = performance.now();
  try { texts += await check(path, values.as ?? format, password); documents++; } catch (error) { add(failed, `${values.as ?? format}: ${String((error as Error).message).slice(0, 120)}`, path); }
  if (performance.now() - start > Number(values.seconds) * 1000) { slow++; console.log(`slow: ${path} ${Math.round((performance.now() - start) / 1000)} s`); }
}
const list = (title: string, entries: Map<string, Lost>): void => {
  console.log(`\n${title}`);
  for (const [what, { count, files }] of [...entries].sort(([, a], [, b]) => b.files.size - a.files.size)) {
    console.log(`${String(files.size).padStart(6)} files, ${count} texts  ${what}\n         ${[...files].slice(0, Number(values.show)).join('\n         ')}`);
  }
};
console.log(`${documents} documents, ${texts} texts with something typed into them${slow ? `, ${slow} slow` : ''}`);
if (lost.size) list('Gone after saving:', lost);
if (failed.size) list('Failed:', failed);
