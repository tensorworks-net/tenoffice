// Any command, anywhere, in any document: it is never an error nor refused, what comes out is a document as it has to be, and undo
// brings back what was there. With changes tracked, accepting them comes to the same as not tracking them, and rejecting
// them to nothing. And when two people do it at the same time, they end up with the same document, which can be mended.
import { expect, test } from 'vitest';
import { dice, pick, type Dice } from '../../../test/dice.ts';
import { applyAll, mapPosition, samePath, type TextPosition } from '../../core/document/op.ts';
import { Editor } from '../../core/edit/editor.ts';
import { caret, isCaret, select, settle, textOf, textsIn, type TextSelection } from '../../core/text/edit/index.ts';
import { textLength } from '../../core/text/text.ts';
import type { WordDocument } from '../model.ts';
import { repair, validate } from './check.ts';
import { fits } from './fits.ts';
import { COMMANDS, LEFT, STARTS } from './fuzzing.ts';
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
const problems = (document: WordDocument): string[] => validate(document).map(({ message, path }) => `${message} at ${path.join('/')}`);
const isThere = (document: WordDocument, { anchor, focus }: TextSelection): boolean => [anchor, focus].every(({ path, offset }) => {
  const text = [...textsIn(document)].find((one) => samePath(one.path, path))?.text;
  return text !== undefined && offset >= 0 && offset <= textLength(text);
});
const told = ({ anchor, focus }: TextSelection): string => `${anchor.path.join('/')}:${anchor.offset} to ${focus.path.join('/')}:${focus.offset}`;

function step(editor: Editing, roll: Dice, seed: number, at: number): { readonly label: string; readonly edit: ReturnType<(typeof COMMANDS)[string]> } {
  // A selection in something that others have deleted is gone.
  const { document } = editor, selection = editor.selection ?? HOME, name = sizeOf(document) > 400 ? 'erase' : pick(roll, Object.keys(COMMANDS));
  const label = `seed ${seed}, step ${at}: ${name} at ${told(selection)} of ${JSON.stringify(shown(document))}`;
  try {
    return { label, edit: COMMANDS[name]!(document, selection, roll) };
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

const withoutEmpty = (text: string): string => text.replace(/^\n+/, '').replace(/\n+/g, '\n');

// What a command does on text without a mark is what it does on the same with those marks.
// Where these go depends on how long the texts are, they see the marks, or they take either side of one for the same place.
const PLACED = new Set(['paint', 'duplicate', 'drop', 'replace', 'control']);
test(`${RUNS * 10} commands on what several people have left`, () => {
  for (let seed = FIRST; seed < FIRST + RUNS * 10; seed++) {
    const roll = dice(seed), left = pick(roll, LEFT)(), ops = repair(left), mended = applyAll(left, ops);
    const somewhere = COMMANDS['anywhere']!(left, HOME, roll).selection, name = pick(roll, Object.keys(COMMANDS).filter((name) => !name.endsWith('where'))), again = roll(1e9);
    const same = samePath(somewhere.anchor.path, somewhere.focus.path), text = textOf(left, somewhere.focus.path), [from, to] = [somewhere.anchor.offset, somewhere.focus.offset].sort((a, b) => a - b) as [number, number];
    const selection = !same ? somewhere : from === to ? caret(somewhere.focus.path, settle(text, from) ?? from) : select(somewhere.focus.path, from, to);
    const move = (position: TextPosition, side: -1 | 1): TextPosition => ops.reduce((at, op) => mapPosition(at, op, side)!, position);
    const meantAt = { anchor: move(selection.anchor, isCaret(selection) ? -1 : 1), focus: move(selection.focus, -1) };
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
    if (!PLACED.has(name)) expect([done[0], ...done.slice(1).map(withoutEmpty)], label).toEqual([meant[0], ...meant.slice(1).map(withoutEmpty)]);
  }
}, TIME);

// That a bookmark goes with its text cannot be recorded: it is left with nothing in it, perhaps in a paragraph of its own.
const isSame = (accepted: WordDocument, meant: WordDocument): boolean => {
  const EMPTY = '<bookmarkStart><bookmarkEnd>', forms = (document: WordDocument): string[] => [shown(document).replaceAll(EMPTY, ''), shown(document).replaceAll(`${EMPTY}\n`, '').replaceAll(EMPTY, '')];
  return forms(accepted).some((form) => forms(meant).includes(form));
};

test(`${RUNS} random changes, tracked`, () => {
  const who = { author: 'A', date: '2024-01-01T00:00:00Z' };
  for (let seed = FIRST; seed < FIRST + RUNS * 5; seed++) {
    const roll = dice(seed), document = pick(roll, STARTS)(), editor = start(document);
    editor.apply([], { selection: COMMANDS['anywhere']!(document, editor.selection!, roll).selection });
    const { label, edit } = step(editor, roll, seed, 0);
    let recorded: typeof edit, after: WordDocument;
    try {
      recorded = tracked(document, editor.selection!, edit, who);
      after = applyAll(document, recorded.ops);
    } catch (error) { throw new Error(label, { cause: error }); }
    expect(problems(after), `${label}, tracked: ${JSON.stringify(shown(after))}`).toEqual([]);
    expect(isThere(after, recorded.selection), `${label}, tracked: caret at ${told(recorded.selection)} of ${JSON.stringify(shown(after))}`).toBe(true);
    const accepted = applyAll(after, acceptRevisions(after, recorded.selection).ops), rejected = applyAll(after, rejectRevisions(after, recorded.selection).ops);
    const meant = applyAll(document, edit.ops);
    if (!isSame(accepted, meant)) expect(shown(accepted), `${label}, accepted`).toBe(shown(meant));
    expect(problems(accepted), `${label}, accepted`).toEqual([]);
    expect(problems(rejected), `${label}, rejected`).toEqual([]);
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
