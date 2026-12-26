import { expect, test, vi } from 'vitest';
import { rangeOf, select, type TextSelection } from '../../core/text/edit/index.ts';
import { paragraph } from '../../core/text/text.ts';
import { wordDocument } from '../layout/testing.ts';
import { knobsOf } from './knobs.ts';
import { sit } from './testing.ts';

// Lines of twenty letters, 5 wide and 10 high, that begin at 10,10. A knob is 7 below the line.
const words = wordDocument([paragraph('one two three four five six seven'), paragraph('eight')]);
async function touching(from: number, to: number) {
  const me = await sit(words, select(['body'], from, to));
  me.commands.grabs(me.editor.document, me.editor.selection!, { clientX: 0, clientY: 0 } as MouseEvent);
  await vi.waitFor(() => { expect(me.fingers.marks(me.editor.selection!, 0, {})).not.toEqual([]); }); // they are loaded
  const grabs = (x: number, y: number): boolean => me.commands.grabs(me.editor.document, me.editor.selection!, { clientX: x, clientY: y } as MouseEvent);
  const range = (): number[] => { const { from, to } = rangeOf(me.editor.document, me.editor.selection as TextSelection); return [from, to]; };
  return { ...me, grabs, range, knobs: () => knobsOf(me.layout(), me.editor.selection!, 1).map(({ at }) => at.map(Math.round)) };
}

test('selected text has a knob at each end, below the letters', async () => {
  const me = await touching(4, 7);
  expect(me.knobs()).toEqual([[30, 27], [45, 27]]);
  expect([me.grabs(45, 27), me.grabs(50, 35), me.grabs(37, 60), me.grabs(150, 27)]).toEqual([true, true, false, false]);
});

test('a finger takes an end along, over the other one too', async () => {
  const me = await touching(4, 7);
  me.drag([[45, 27], [70, 27]], { touch: 'drag' });
  expect(me.range()).toEqual([4, 12]);
  me.drag([[30, 27], [100, 27]], { touch: 'drag' });
  expect(me.range()).toEqual([12, 18]);
  me.drag([[100, 27], [35, 37]], { touch: 'drag' }); // to the second line
  expect(me.range()).toEqual([12, 24]);
});

test('beside them a finger does not take anything along, and there are none for a caret or for a mouse', async () => {
  const me = await touching(4, 7);
  expect(me.fingers.marks(me.editor.selection!, 0, {})).toHaveLength(4);
  me.drag([[20, 15], [70, 15]]);
  expect(me.range()).toEqual([2, 12]);
  expect(me.fingers.marks(me.editor.selection!, 0, {})).toEqual([]);
  me.drag([[20, 15]], { touch: 'tap' });
  expect(me.knobs()).toEqual([]);
});

test('the end of a paragraph has its knob where the paragraph ends', async () => {
  const me = await touching(0, 34);
  expect(me.knobs()[1]![1]).toBe(37);
});
