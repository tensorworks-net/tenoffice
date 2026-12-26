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
