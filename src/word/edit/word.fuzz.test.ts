// Any command, anywhere, in any document: it is never an error nor refused, what comes out is a document as it has to be, and undo
// brings back what was there. With changes tracked, accepting them comes to the same as not tracking them, and rejecting
// them to nothing. And when two people do it at the same time, they end up with the same document, which can be mended.
import { expect, test } from 'vitest';
import { dice, pick, type Dice } from '../../../test/dice.ts';
import { applyAll, mapPosition, samePath, type TextPosition } from '../../core/document/op.ts';
import { Editor } from '../../core/edit/editor.ts';
import { caret, isCaret, isUnmarkedEnd, select, settle, textOf, textsIn, type TextSelection } from '../../core/text/edit/index.ts';
import { textLength } from '../../core/text/text.ts';
import type { WordDocument } from '../model.ts';
import { repair } from './check.ts';
import { fits } from './fits.ts';
import { COMMANDS, everything, isThere, LEFT, problems, STARTS, told, wrongWith } from './fuzzing.ts';
import { acceptRevisions, rejectRevisions, revisionsAt, revisionsIn } from './revisions.ts';
import { shown } from './testing.ts';
import { tracked } from './track.ts';

// FUZZ says how many, SEED where to begin: that of a failure, with FUZZ=1, is only that one again.
const RUNS = Number(process.env['FUZZ'] ?? 8), FIRST = Number(process.env['SEED'] ?? 1), TIME = 30_000 + 200 * RUNS;
type Editing = Editor<WordDocument, TextSelection>;

const HOME: TextSelection = { anchor: { path: ['body'], offset: 0 }, focus: { path: ['body'], offset: 0 } };
const sizeOf = (document: WordDocument): number => [...textsIn(document)].reduce((sum, { text }) => sum + textLength(text), 0);
const start = (document: WordDocument, client?: number): Editing => {
  const editor: Editing = new Editor(document, { joinWithin: -1, fits, ...(client !== undefined && { client }) });
  editor.selection = HOME;
  return editor;
};

function step(editor: Editing, roll: Dice, seed: number, at: number): { readonly name: string; readonly label: string; readonly edit: ReturnType<(typeof COMMANDS)[string]> } {
  // A selection in something that others have deleted is gone.
  const { document } = editor, selection = editor.selection ?? HOME, name = sizeOf(document) > 400 ? 'erase' : pick(roll, Object.keys(COMMANDS));
  const label = `seed ${seed}, step ${at}: ${name} at ${told(selection)} of ${JSON.stringify(shown(document))}`;
  try {
    return { name, label, edit: COMMANDS[name]!(document, selection, roll) };
  } catch (error) {
    throw new Error(label, { cause: error });
  }
}

test(`${RUNS} random sessions leave a document`, () => {
  for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
    const roll = dice(seed), editor = start(pick(roll, STARTS)()), before = editor.document;
    expect(problems(before)).toEqual([]);
    for (let at = 0; at < 30; at++) {
      const { label, edit } = step(editor, roll, seed, at);
      let after: WordDocument;
      try { after = applyAll(editor.document, edit.ops); } catch (error) { throw new Error(`${label}: ${JSON.stringify(edit.ops)}`, { cause: error }); }
      expect(problems(after), `${label} gives ${JSON.stringify(shown(after))}`).toEqual([]);
      expect(isThere(after, edit.selection), `${label}: caret at ${told(edit.selection)} of ${JSON.stringify(shown(after))}`).toBe(true);
      editor.apply(edit.ops, { selection: edit.selection });
      expect(editor.document, label).toEqual(after);
    }
    while (editor.canUndo) editor.undo();
    // Files stay, for others may use them by now.
    expect({ ...editor.document, media: before.media }, `seed ${seed}, undone`).toEqual(before);
  }
}, TIME);

// In the order of the document: by the offsets that lead to the text where the two part.
function comesBefore(a: TextPosition, b: TextPosition): boolean {
  const [one, other] = [a, b].map(({ path, offset }) => [...path, offset]) as [(string | number)[], (string | number)[]], at = one.findIndex((key, i) => key !== other[i]);
  return at < 0 || Number(one[at]) < Number(other[at]); // one that ends there is before the table that the other is in
}

const withoutEmpty = (text: string): string => text.replace(/^\n+/, '').replace(/\n+/g, '\n');

// What a command does on text without a mark is what it does on the same with those marks.
// Where these go depends on how long the texts are, they see the marks, or they take either side of one for the same place.
const PLACED = new Set(['paint', 'duplicate', 'drop', 'replaceAll', 'control']);
test(`${RUNS * 10} commands on what several people have left`, () => {
  for (let seed = FIRST; seed < FIRST + RUNS * 10; seed++) {
    const roll = dice(seed), left = pick(roll, LEFT)(), ops = repair(left), mended = applyAll(left, ops);
    const somewhere = COMMANDS['anywhere']!(left, HOME, roll).selection, name = pick(roll, Object.keys(COMMANDS).filter((name) => !name.endsWith('where'))), again = roll(1e9);
    const same = samePath(somewhere.anchor.path, somewhere.focus.path), text = textOf(left, somewhere.focus.path), [from, to] = [somewhere.anchor.offset, somewhere.focus.offset].sort((a, b) => a - b) as [number, number];
    const selection = !same ? somewhere : from === to ? caret(somewhere.focus.path, settle(text, from) ?? from) : select(somewhere.focus.path, from, to);
    const move = (position: TextPosition, side: -1 | 1): TextPosition => ops.reduce((at, op) => mapPosition(at, op, side)!, position);
    // What begins the stretch is after the mark there, and what ends it before.
    const isBackward = !same && comesBefore(selection.focus, selection.anchor), sides = isCaret(selection) ? [-1, -1] as const : isBackward ? [-1, 1] as const : [1, -1] as const;
    const meantAt = { anchor: move(selection.anchor, sides[0]), focus: move(selection.focus, sides[1]) };
    const label = `seed ${seed}: ${name} at ${told(selection)} of ${JSON.stringify(shown(left))}`;
    // Done, and recorded as a change that is accepted, and that is rejected.
    const run = (document: WordDocument, selection: TextSelection): string[] => {
      const edit = COMMANDS[name]!(document, selection, dice(again)), recorded = tracked(document, selection, edit, { author: 'A' }), after = applyAll(document, recorded.ops);
      return [applyAll(document, edit.ops), ...[acceptRevisions, rejectRevisions].map((settle) => applyAll(after, settle(after, recorded.selection).ops))].map((result) => shown(applyAll(result, repair(result))));
    };
    const meant = run(mended, meantAt);
    let done: string[];
    try { done = run(left, selection); } catch (error) { throw new Error(label, { cause: error }); }
    // When all of such text is settled as gone, an empty paragraph may be left where the other has none.
    // A drop cap goes to the paragraph that the focus is in, and at the end of one without a mark that is not the table behind it.
    const isEither = name === 'dropCap' && !isCaret(selection) && isUnmarkedEnd(textOf(left, selection.focus.path), selection.focus.offset);
    if (!PLACED.has(name) && !isEither) expect([done[0], ...done.slice(1).map(withoutEmpty)], label).toEqual([meant[0], ...meant.slice(1).map(withoutEmpty)]);
  }
}, TIME);

test(`${RUNS * 5} random changes, undone and tracked`, () => {
  for (let seed = FIRST; seed < FIRST + RUNS * 5; seed++) {
    const roll = dice(seed), document = pick(roll, [...STARTS, everything])(), { selection } = COMMANDS['anywhere']!(document, HOME, roll), name = pick(roll, Object.keys(COMMANDS));
    expect(wrongWith(name, document, selection, roll), `seed ${seed}: ${name} at ${told(selection)} of ${JSON.stringify(shown(document))}`).toEqual([]);
  }
}, TIME);

test(`${RUNS} random sessions, tracked by two people`, () => {
  for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
    const roll = dice(seed), editor = start(pick(roll, STARTS)());
    for (let at = 0; at < 20; at++) {
      const { label, edit } = step(editor, roll, seed, at), { document } = editor, selection = editor.selection!, choice = roll(12);
      const settle = choice === 0 ? acceptRevisions : choice === 1 ? rejectRevisions : undefined;
      try {
        const done = settle ? settle(document, selection, revisionsAt(document, selection)) : tracked(document, selection, edit, { author: pick(roll, ['A', 'B']) });
        editor.apply(done.ops, { selection: done.selection });
      } catch (error) { throw new Error(`${label} (${choice})`, { cause: error }); }
      expect(problems(editor.document), `${label} (${choice}) gives ${JSON.stringify(shown(editor.document))}`).toEqual([]);
      expect(isThere(editor.document, editor.selection!), `${label} (${choice}): caret at ${told(editor.selection!)} of ${JSON.stringify(shown(editor.document))}`).toBe(true);
    }
    for (const settle of [acceptRevisions, rejectRevisions]) {
      const after = applyAll(editor.document, settle(editor.document, HOME).ops);
      expect(problems(after), `seed ${seed}, ${settle.name} of ${JSON.stringify(shown(editor.document))}`).toEqual([]);
      expect(revisionsIn(after), `seed ${seed}, ${settle.name}`).toEqual([]);
    }
  }
}, TIME);

test(`${RUNS} times two people at once`, () => {
  for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
    const roll = dice(seed), document = pick(roll, [...STARTS, ...LEFT])(), editors = [start(document, 1), start(document, 2)] as const;
    for (let round = 0; round < 4; round++) {
      for (const editor of editors) for (let at = 0; at < 1 + roll(5); at++) {
        // What the others did may have left something odd. A command has to do with that too.
        if (roll(2)) editor.apply(repair(editor.document));
        const { label, edit } = step(editor, roll, seed, round * 10 + at);
        try { editor.apply(edit.ops, { selection: edit.selection }); } catch (error) { throw new Error(label, { cause: error }); }
        if (roll(8) === 0 && editor.canUndo) editor.undo();
      }
      const [one, other] = editors, versions = [one.version, other.version] as const;
      other.merge(one.changes(versions[1]));
      one.merge(other.changes(versions[0]));
      expect(one.document, `seed ${seed}, round ${round}`).toEqual(other.document);
      const mended = applyAll(one.document, repair(one.document));
      expect(problems(mended), `seed ${seed}, round ${round}, mended: ${JSON.stringify(shown(one.document))}`).toEqual([]);
    }
  }
}, TIME);
