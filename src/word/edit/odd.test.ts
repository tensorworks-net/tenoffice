// Selections that hands make, though nobody means them quite so: into a table and out of it, over half a merged cell, the edge
// of a content control, a footnote or hidden text, from one text into another. Every command with each of them, from both ends.
import { expect, test } from 'vitest';
import { dice } from '../../../test/dice.ts';
import type { TextSelection } from '../../core/text/edit/index.ts';
import { COMMANDS, everything, wrongWith } from './fuzzing.ts';
import { at } from './testing.ts';

const TIMES = Number(process.env['FUZZ'] ?? 1), start = everything(), all = (from: string, to: string): TextSelection => at(start, from, to);
const covered = (offset: number) => ({ path: ['body', TABLE, 'rows', 2, 'cells', 0, 'content'], offset }), TABLE = at(start, 'wi|de').focus.path[1]!;

const ODD: Readonly<Record<string, TextSelection>> = {
  'from the text into a table': all('bef[ore', 'la]st'),
  'out of a table': all('wi[de', 'fi]ll'),
  'into the table in a cell': all('bef[ore', 'in ]two'),
  'out of the table in a cell': all('in [one', 'be]low'),
  'from a cell into the table in another': all('t[all', 'in ]two'),
  'from half of a merged cell': all('ta[ll', 'hal]f'),
  'from a cell that is covered': { anchor: covered(0), focus: at(start, 'ha|lf').focus },
  'within a cell that is covered': { anchor: covered(0), focus: covered(0) },
  'over a footnote': all('befo[re', ' i]t '),
  'into a footnote': all('bef[ore', 'the ]note'),
  'out of a footnote': all('the [note', 'fi]ll'),
  'into hidden text': all('i[t ', 'uns]een'),
  'only hidden text': all('[unseen', 'unseen]'),
  'a caret in hidden text': at(start, 'uns|een'),
  'over the edge of a control': all('fi[ll', 'th]is'),
  'out of a control': all('this [in', ' or] '),
  'from one control into another': all('this [in', 'cho]ose'),
  'into a prompt': all('o[r ', 'cho]ose'),
  'into the result of a field': all('pa[ge ', '3]'),
  'into a control around paragraphs': all('pa[ge', 'arou]nd'),
  'into a table in a control': all('aro[und', 'he]ld'),
  'out of a control around paragraphs': all('[it\n', 'sha]pe'),
  'into a shape': all('sha[pe', 'writ]ten'),
  'out of a shape': all('writ[ten', 'af]ter'),
  'from the header into the text': all('hea[der', 'bef]ore'),
  'everything': all('[before', 'after]'),
};

for (const [where, { anchor, focus }] of Object.entries(ODD)) {
  test(`every command ${where}`, () => {
    const wrong = Object.keys(COMMANDS).flatMap((name) => [{ anchor, focus }, { anchor: focus, focus: anchor }].flatMap((selection, i) =>
      Array.from({ length: TIMES }, (_, seed) => wrongWith(name, start, selection, dice(seed + 1)).map((what) => `${name}${i ? ', backwards' : ''}: ${what}`)).flat()));
    expect(wrong).toEqual([]);
  }, 60_000);
}
