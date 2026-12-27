import { expect, test } from 'vitest';
import { sit } from './testing.ts';

test('after Tab, Enter goes on below where the first one was', () => {
  const at = sit({}, 'B2'), tab = () => at.press({ does: 'tab', back: false });
  at.type('1');
  tab();
  at.type('2');
  tab();
  at.type('3');
  at.enter();
  expect([at.value('D2'), at.selected()]).toEqual([3, 'B3 B3']);
  at.move('right');
  at.enter();
  expect(at.selected()).toBe('C4 C4');
});

test('what begins like the only one in the column is completed', () => {
  const cells = { A1: 'Apple', A2: 'Pear', A3: 'Peach', A5: 'Orange' };
  const at = sit({ cells }, 'A4');
  at.type('a');
  expect(at.text()).toBe('a[pple]');
  at.type('x'); // over what was completed
  expect(at.text()).toBe('ax|');
  at.press({ does: 'escape' });
  at.type('P'); // two begin so
  expect(at.text()).toBe('P|');
  at.type('ear');
  expect(at.text()).toBe('Pear|');
  const other = sit({ cells }, 'A4', { completes: false });
  other.type('a');
  expect(other.text()).toBe('a|');
});

test('what is pasted while something is written goes into that', async () => {
  const at = sit();
  at.type('ab');
  await at.paste({ 'text/plain': 'c\r\nd\r\n', 'text/html': '<table><tr><td>c</td></tr></table>' });
  expect(at.text()).toBe('abc\nd|');
});

test('an application writes there too, from its own line above the sheet', () => {
  const at = sit({ cells: { A1: 1 } });
  at.input.write({ text: '=SUM(', from: 5, to: 5 });
  at.drag(['B1', 'B3']);
  expect(at.text()).toBe('=SUM(B1:B3|');
});

test('nobody begins to write where that is not wanted', () => {
  const at = sit({ cells: { A1: 1 } }, 'A1', { canWrite: ({ active }) => active !== 'A1' });
  at.type('2');
  at.press({ does: 'edit' });
  expect([at.text(), at.value('A1')]).toEqual(['|', 1]);
  at.move('right');
  at.type('3');
  at.enter();
  expect(at.value('B1')).toBe(3);
});

test('what a cell may not have stays open until it is put right', () => {
  const at = sit({}, 'A1', { check: ({ sheets: [sheet] }) => (sheet!.grid.cell(0, 0)?.value === 7 ? undefined : 'Only 7') });
  at.type('6');
  at.enter();
  expect([at.text(), at.input.editing?.problem?.message, at.value('A1')]).toEqual(['6|', 'Only 7', undefined]);
  at.input.write({ text: '7', from: 1, to: 1 });
  at.enter();
  expect([at.input.editing, at.value('A1')]).toEqual([undefined, 7]);
});

test('an application has what is written entered before it does something else', () => {
  const at = sit();
  expect(at.input.finish()).toBe(true);
  at.type('5');
  expect([at.input.finish(), at.value('A1'), at.input.editing]).toEqual([true, 5, undefined]);
  at.type('=1+');
  expect([at.input.finish(), at.text(), at.value('A1')]).toEqual([false, '=1+|', 5]);
});
