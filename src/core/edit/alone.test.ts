// Somebody alone: whatever they do comes to the same as in an editor for several people.
import { afterEach, expect, test, vi } from 'vitest';
import { applyAll, type Op, type TextPosition } from '../document/op.ts';
import { embeds, paragraph, plainText, richText, run } from '../text/text.ts';
import { editAlone } from './alone.ts';
import { Editor } from './editor.ts';
import { inverse } from './inverse.ts';
import { random, randomOp, START } from './testing.ts';

const RUNS = Number(process.env['FUZZ'] ?? 40), FIRST = Number(process.env['SEED'] ?? 1);
afterEach(() => void vi.useRealTimers());
const at = (offset: number): TextPosition => ({ path: ['body'], offset });

test('every operation is taken back by its inverse', () => {
  const back = (document: unknown, op: Op): unknown => {
    let undo: Op | undefined;
    const after = applyAll(document, [op], (found) => { undo = inverse(found, op); });
    return applyAll(after, [undo!]);
  };
  const text = { body: richText([paragraph([run('ab', { size: 3 }), run('cd', { bold: true })], { align: 'center' }), paragraph('ef')]), list: [1, 2, 3, 4] };
  const ops: Op[] = [
    { path: ['list'], move: 0, count: 2, to: 1 }, { path: ['list'], at: 1, remove: 2, insert: [9] }, { path: ['none'], at: 0, remove: 0, insert: [9] },
    { path: ['list'], set: undefined }, { path: ['more'], set: 1 },
    { path: ['body'], delta: [{ retain: 1 }, { delete: 5 }, { insert: 'x\ny', props: { bold: true }, paragraph: { align: 'end' } }] },
    { path: ['body'], delta: [{ retain: 7, props: { bold: true, size: null }, paragraph: { align: null, indentStart: 2 } }] },
  ];
  for (const op of ops) expect(back(text, op), JSON.stringify(op)).toEqual(text);
});

test('a selection goes with what it is in, through undo and redo as well', () => {
  const editor = editAlone<typeof START, TextPosition>(START), kept = editor.keep(at(8));
  editor.apply({ path: ['body'], delta: [{ delete: 9 }] }, { selection: at(0) });
  expect(editor.restore(kept)).toEqual(at(0));
  editor.apply({ path: ['body'], delta: [{ insert: 'abc' }] });
  expect([editor.restore(kept), editor.selection]).toEqual([at(0), at(0)]);
  editor.undo();
  editor.undo();
  expect([editor.restore(kept), editor.document]).toEqual([at(8), START]);

  const { offset } = [...embeds(START.body)][0]!, inside = { path: ['body', offset, 'cells', 0, 'content'], offset: 2 };
  editor.selection = inside;
  editor.apply({ path: ['body'], delta: [{ insert: 'x' }] });
  expect(editor.selection).toEqual({ ...inside, path: inside.path.with(1, offset + 1) });
  editor.apply({ path: ['body'], set: richText('new') });
  expect([editor.selection, plainText(editor.document.body)]).toEqual([undefined, 'new']);
  editor.undo();
  expect(editor.selection).toEqual({ ...inside, path: inside.path.with(1, offset + 1) });
});

test('where one was in a text is gone when there is another text', () => {
  const editor = editAlone<typeof START, TextPosition>(START);
  editor.selection = at(2);
  editor.apply({ path: ['body'], set: richText('new') });
  expect(editor.selection).toBeUndefined();
  editor.undo();
  expect(editor.selection).toEqual(at(2));
});

test('a step of which nothing is left to be seen is no step to undo', () => { // as when the name of a column is cleared, and put back
  const list: Op[] = [{ path: ['list'], at: 0, remove: 1, insert: [] }, { path: ['list'], at: 0, remove: 0, insert: [START.list[0]] }];
  for (const editor of [editAlone(START), new Editor(START, { client: 1 })]) {
    editor.apply({ path: ['props', 'name'], set: 'y' });
    editor.apply(list);
    expect(editor.document.list).toEqual(START.list);
    editor.undo();
    expect([editor.document, editor.canUndo]).toEqual([START, false]);
    editor.redo();
    expect(editor.document.props).toEqual({ ...START.props, name: 'y' });
  }
});

test('an operation that cannot be done leaves everything as it was', () => {
  const editor = editAlone(START);
  expect(() => editor.apply([{ path: ['props', 'name'], set: 'y' }, { path: ['list'], at: 9, remove: 1, insert: [] }])).toThrow(RangeError);
  expect([editor.document, editor.canUndo]).toEqual([START, false]);
});

test(`${RUNS} random sessions come to the same alone as among others`, () => {
  vi.useFakeTimers({ toFake: ['Date'] }); // or a second might go by between the two, and with one an edit joins the last and with the other not
  for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
    const dice = random(seed), one = editAlone(START), other = new Editor(START, { client: 1 });
    let followed: unknown = START;
    one.on(({ ops }) => { followed = applyAll(followed, ops); });
    for (let step = 0; step < 40; step++) {
      const kind = dice(5), ops = Array.from({ length: 1 + dice(3) }, () => randomOp(one.document, dice)).slice(0, kind ? 1 : 3);
      for (const editor of [one, other]) {
        if (kind === 1) editor.undo();
        else if (kind === 2) editor.redo();
        else try { editor.apply(ops, { join: 'x' }); } catch { /* the second did not fit after the first */ }
      }
      expect([one.document, one.canUndo, one.canRedo, followed], `seed ${seed}, step ${step}`).toEqual([other.document, other.canUndo, other.canRedo, one.document]);
    }
    while (one.canUndo) one.undo();
    expect(one.document, `seed ${seed}`).toEqual(START);
  }
});
