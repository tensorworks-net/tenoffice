import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyAll } from '../src/core/document/op.ts';
import { Editor } from '../src/core/edit/editor.ts';
import { equal } from '../src/core/equal.ts';
import type { TextSelection } from '../src/core/text/edit/index.ts';
import { textLength } from '../src/core/text/text.ts';
import { copy, paste, repair, tracked, validate } from '../src/word/edit/index.ts';
import { COMMANDS } from '../src/word/edit/fuzzing.ts';
import { createDocument } from '../src/word/create.ts';
import type { WordDocument } from '../src/word/model.ts';
import { docx } from '../src/word/docx/index.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus } from '../tools/documents.ts';
import { dice, pick } from './dice.ts';

const [path = '', every = '40', seed = '2'] = process.argv.slice(2);
const documents = (await corpus()).filter(({ format }) => format === 'docx').filter((_, index) => index % Number(every) === 0), index = documents.findIndex((one) => one.path.includes(path));
let document: WordDocument = await docx.read!(readFileSync(join(LAB, 'corpus', documents[index]!.path)));
document = applyAll(document, repair(document));
const start: TextSelection = { anchor: { path: ['body'], offset: 0 }, focus: { path: ['body'], offset: 0 } }, who = { author: 'A', date: '2024-01-01T00:00:00Z' };
const part = copy(document, { ...start, focus: { path: ['body'], offset: textLength(document.body) } })!;
console.log('copy', validate(part)), console.log('paste', validate(applyAll(createDocument('x'), paste(createDocument('x'), start, part, 'keepLook').ops)));
const roll = dice(Number(seed) * 100_003 + index), editor = new Editor<WordDocument, TextSelection>(document, { joinWithin: -1 });
editor.selection = start;
const states = [document], names: string[] = [];
const difference = (a: unknown, b: unknown, at = ''): void => {
  if (equal(a, b)) return;
  if (typeof a === 'object' && a && typeof b === 'object' && b) for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) difference((a as never)[key], (b as never)[key], `${at}/${key}`);
  else console.log(at, JSON.stringify(a)?.slice(0, 300), JSON.stringify(b)?.slice(0, 300));
};
for (let step = 0; step < 25; step++) {
  const name = step % 2 ? pick(roll, Object.keys(COMMANDS)) : 'anywhere', before = editor.document, selection = editor.selection!;
  const done = COMMANDS[name]!(before, selection, roll), recorded = tracked(before, selection, done, who), kept = applyAll(before, recorded.ops);
  if (validate(kept).length) {
    console.log(step, name, JSON.stringify(selection), validate(kept));
    console.log('ops', JSON.stringify(done.ops).slice(0, 1500), '\ntracked', JSON.stringify(recorded.ops).slice(0, 2500));
  }
  editor.apply(done.ops, { selection: done.selection });
  if (editor.document !== states.at(-1)) { states.push(editor.document); names.push(`${step} ${name} ${JSON.stringify(done.ops).slice(0, 900)}`); }
}
while (editor.canUndo) {
  editor.undo();
  states.pop();
  if (!equal({ ...editor.document, media: 0 }, { ...states.at(-1), media: 0 })) { console.log('not undone', names.at(-1)); difference({ ...states.at(-1), media: 0 }, { ...editor.document, media: 0 }); break; }
  names.pop();
}
