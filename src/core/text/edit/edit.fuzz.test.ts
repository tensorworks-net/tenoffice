// Any command, anywhere, on any text: it is never an error, what comes out is a text as it has to be, the caret is where a
// caret can be, and undo brings back what was there.
import { expect, test } from 'vitest';
import { dice, pick, type Dice } from '../../../../test/dice.ts';
import { parse, show } from '../../../../test/notation.ts';
import { applyAll } from '../../document/op.ts';
import { applyDelta, mapOffset, type Delta } from '../delta.ts';
import { Editor } from '../../edit/editor.ts';
import { textLength, type RichText } from '../text.ts';
import {
  caret, changeCase, clearFormatting, deleteBackward, deleteForward, find, formatParagraphs, formatText, insertEmbed, insertFragment, isCaret, move, PLAIN, replace, select,
  selectParagraphs, selectWord, settle, splitParagraph, textProblems, toggleText, typeText, type TextEdit, type TextSelection,
} from './index.ts';
import { deltaOf } from './pieces.ts';

const RUNS = Number(process.env['FUZZ'] ?? 60), FIRST = Number(process.env['SEED'] ?? 1);
const UNITS = ['letter', 'word', 'paragraph', 'text'] as const;
const STARTS = ['|\n', 'ab cd|\nef\n', 'a<b\n#c>d\n«e\nf\n»g(h)\n', '#a{b\n«#c}\n»\n', '#\n#\n', '{a<*b*(c)d>e}\n«(a)\n»«b\n#c\n»d\n'];
const FRAGMENTS = ['x', 'x\n', 'x\ny', '#', '#x', 'x#y\n', '<x>', '(1)', '{x\ny}', '«x\n»', '«x\n#y\n»z'];

type Command = (text: RichText, selection: TextSelection, roll: Dice) => TextEdit;
const still = (selection: TextSelection): TextEdit => ({ ops: [], selection });
const COMMANDS: Readonly<Record<string, Command>> = {
  type: (text, selection, roll) => typeText(text, selection, pick(roll, ['x', ' ', 'yz', 'a\nb', '\n', '👍🏽', 'é'])),
  enter: (text, selection) => splitParagraph(text, selection, { props: { style: 'Next' } }),
  back: (text, selection, roll) => deleteBackward(text, selection, pick(roll, UNITS)),
  delete: (text, selection, roll) => deleteForward(text, selection, pick(roll, UNITS)),
  fragment: (text, selection, roll) => insertFragment(text, selection, parse(pick(roll, FRAGMENTS)).text),
  picture: (text, selection) => insertEmbed(text, selection, { type: 'drawing' }),
  bold: (text, selection) => toggleText(text, selection, PLAIN, { bold: true }),
  size: (text, selection, roll) => formatText(text, selection, PLAIN, { size: pick(roll, [9, 10, null]) }),
  align: (text, selection, roll) => formatParagraphs(text, selection, PLAIN, { align: pick(roll, ['end', 'center', null]) }),
  clear: (text, selection) => clearFormatting(text, selection, PLAIN),
  case: (text, selection, roll) => changeCase(text, selection, PLAIN, pick(roll, ['upper', 'lower', 'title', 'sentence', 'toggle'])),
  replace: (text, selection, roll) => {
    const query = { text: pick(roll, ['a', 'b.', '\\n', '[a-d]+', '\\W']), regex: true };
    return replace(text, selection, find(text, query, PLAIN), query, { text: pick(roll, ['', 'x', '$&$&', 'x\ny']) });
  },
  move: (text, selection, roll) => still(move(text, selection, pick(roll, UNITS), roll(2) ? 1 : -1, roll(2) === 0)),
  word: (text, selection) => still(selectWord(text, selection)),
  paragraphs: (text, selection) => still(selectParagraphs(text, selection)),
  anywhere: (text, _selection, roll) => still(select([], roll(textLength(text) + 1), roll(textLength(text) + 1))),
};

test(`${RUNS} random sessions leave a text`, () => {
  for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
    const roll = dice(seed), editor = new Editor<RichText, TextSelection>(parse(pick(roll, STARTS)).text, { joinWithin: -1 });
    editor.selection = select([], 0, 0);
    const before = editor.document;
    for (let step = 0; step < 40; step++) {
      const text = editor.document, selection = editor.selection!;
      const name = textLength(text) > 300 ? 'back' : pick(roll, Object.keys(COMMANDS));
      const label = `seed ${seed}, step ${step}: ${name} on ${JSON.stringify(show(text, selection))}`;
      let edit: TextEdit;
      try { edit = COMMANDS[name]!(text, selection, roll); } catch (error) { throw new Error(label, { cause: error }); }
      const after = applyAll(text, edit.ops);
      expect([...textProblems(after)].map(({ message, offset }) => `${message} at ${offset}`), `${label} gives ${JSON.stringify(show(after))}`).toEqual([]);
      for (const { path, offset } of [edit.selection.anchor, edit.selection.focus]) {
        expect(path, label).toEqual([]);
        expect(offset >= 0 && offset <= textLength(after), `${label}: caret at ${offset}`).toBe(true);
      }
      const { offset } = edit.selection.focus;
      if (edit.ops.length && name !== 'replace' && isCaret(edit.selection) && settle(text, selection.focus.offset) === selection.focus.offset) expect(settle(after, offset), `${label}: caret in ${JSON.stringify(show(after))}`).toBe(offset);
      editor.apply(edit.ops, { selection: edit.selection });
      expect(show(editor.document), label).toBe(show(after));
    }
    while (editor.canUndo) editor.undo();
    expect(editor.document, `seed ${seed}, undone`).toEqual(before);
  }
}, 20_000 + 60 * RUNS);

// What several people have done may leave text without a mark, before a table or at the end. A command on that does what it does
// on the same text with those marks.
const LEFT = ['ab cd#ef\n', 'ab#c', 'a\nb', 'ab cd#', 'ab', '#ab#\n', 'a<b#c>d', 'x{a}#«*b*»', 'a\nb#c\nd#'];
const mend = (text: RichText): Delta => deltaOf([...textProblems(text)].filter(({ message }) => UNMARKED.includes(message)).flatMap(({ fix }) => fix));
const UNMARKED = ['A paragraph without its mark', 'No paragraph at all'];

test(`${RUNS * 10} commands on what others have left`, () => {
  for (let seed = FIRST; seed < FIRST + RUNS * 10; seed++) {
    const roll = dice(seed), text = parse(pick(roll, LEFT)).text, name = pick(roll, Object.keys(COMMANDS).filter((name) => name !== 'anywhere'));
    const mended = applyDelta(text, mend(text)), a = settle(text, roll(textLength(text) + 1))!, b = roll(3) ? a : roll(textLength(text) + 1), again = roll(1e9);
    const selection = select([], Math.min(a, b), Math.max(a, b));
    // A caret is before the mark, and so is the end of a selection, but its beginning is after it.
    const within = (delta: Delta, { anchor, focus }: TextSelection): TextSelection => {
      const [from, to] = [Math.min(anchor.offset, focus.offset), Math.max(anchor.offset, focus.offset)];
      return from === to ? caret([], mapOffset(delta, from, -1)!) : select([], mapOffset(delta, from, 1)!, mapOffset(delta, to, -1)!);
    };
    const label = `seed ${seed}: ${name} on ${JSON.stringify(show(text, selection))}`;
    const run = (text: RichText, selection: TextSelection): string => {
      const edit = COMMANDS[name]!(text, selection, dice(again)), after = applyAll(text, edit.ops);
      return show(applyDelta(after, mend(after)), isCaret(edit.selection) && (edit.ops.length || a === b) ? within(mend(after), edit.selection) : undefined);
    };
    const meant = run(mended, within(mend(text), selection));
    let done: string;
    try { done = run(text, selection); } catch (error) { throw new Error(label, { cause: error }); }
    // To find is to see a mark or none.
    if (name !== 'replace') expect(done, label).toBe(meant);
  }
});
