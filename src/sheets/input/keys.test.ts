import { expect, test } from 'vitest';
import { commonFormat } from '../edit/formats.ts';
import { select, type SheetSelection } from '../edit/selection.ts';
import { nameOf } from './keys.ts';
import { sit } from './testing.ts';

const NUMBERS = { cells: { A1: 1, A2: 2, B1: 3, B2: 4 } };

test('keys are known by what they say, digits and foreign letters by their place', () => {
  const key = (event: Partial<Parameters<typeof nameOf>[0]>, mac = false): string =>
    nameOf({ key: '', code: '', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...event }, mac);
  expect([
    key({ key: '!', code: 'Digit1', ctrlKey: true, shiftKey: true }), key({ key: '+', code: 'Equal', ctrlKey: true, shiftKey: true }),
    key({ key: 'в', code: 'KeyD', ctrlKey: true }), key({ key: 'D', code: 'KeyD', metaKey: true }, true), key({ key: 'F4', code: 'F4' }), key({ key: ' ', code: 'Space', shiftKey: true }),
  ]).toEqual(['ctrl+shift+1', 'ctrl++', 'ctrl+d', 'ctrl+d', 'F4', 'shift+space']);
});

test('rows and columns are selected, put in, taken away and hidden', () => {
  const at = sit(NUMBERS, 'B1');
  at.key('ctrl+space');
  expect(at.selected()).toBe('B:B B1');
  at.key('ctrl++');
  expect([at.value('B1'), at.value('C1')]).toEqual([undefined, 3]);
  at.key('ctrl+-');
  expect(at.value('B1')).toBe(3);
  at.key('ctrl+0');
  expect(at.editor.document.sheets[0]!.grid.column(1)?.hidden).toBe(true);
  at.key('ctrl+shift+0');
  expect(at.editor.document.sheets[0]!.grid.column(1)?.hidden).toBeFalsy();
});

test('cells are put in and taken away the way that Excel offers', () => {
  const at = sit(NUMBERS, 'A1');
  at.key('ctrl++');
  expect([at.value('A1'), at.value('A2'), at.value('B1')]).toEqual([undefined, 1, 3]);
  at.key('ctrl+-');
  expect(at.value('A1')).toBe(1);
  const tall = sit(NUMBERS, 'A1:A2');
  tall.key('ctrl+-');
  expect([tall.value('A1'), tall.value('A2')]).toEqual([3, 4]);
});

test('formats, borders and fonts', () => {
  const at = sit(NUMBERS), format = () => commonFormat(at.editor.document, at.editor.selection as SheetSelection);
  at.key('ctrl+shift+5');
  at.key('ctrl+2');
  at.key('ctrl+5');
  at.key('ctrl+shift+7');
  expect(format()).toMatchObject({ number: '0%', font: { bold: true, strike: 'single' }, borders: { left: { style: 'thin' } } });
  at.key('ctrl+~');
  at.key('ctrl+_');
  expect([format().number ?? 'General', format().borders?.left]).toEqual(['General', undefined]);
});

test('the day and the time are written as the country has them', () => {
  const now = new Date(2026, 11, 25, 15, 5), at = sit({}, 'A1', { context: { now } }), there = sit({}, 'A1', { context: { now, locale: 'de-DE' } });
  at.key('ctrl+;');
  at.type(' ');
  at.key('ctrl+:');
  there.key('ctrl+;');
  expect([at.text(), there.text()]).toEqual(['12/25/2026 3:05 PM|', '25.12.2026|']);
});

test('what is above comes down, as a formula or as its value', () => {
  const at = sit({ cells: { A1: 2, B1: { formula: 'A1*2' } } }, 'B2');
  at.key('ctrl+\'');
  expect(at.text()).toBe('=A1*2|');
  at.press({ does: 'escape' });
  at.key('ctrl+"');
  expect(at.text()).toBe('4|');
});

test('a sum is offered of what is above, and put below a selection at once', () => {
  const at = sit(NUMBERS, 'A3');
  at.key('alt+=');
  expect(at.text()).toBe('=SUM([A1:A2])');
  at.drag(['B1', 'B2']); // others instead
  at.enter();
  expect(at.value('A3')).toBe('=SUM(B1:B2)');
  const both = sit(NUMBERS, 'A1:C3');
  both.key('alt+=');
  expect(['A3', 'B3', 'C1', 'C2', 'C3'].map(both.value)).toEqual(['=SUM(A1:A2)', '=SUM(B1:B2)', '=SUM(A1:B1)', '=SUM(A2:B2)', '=SUM(A3:B3)']);
});

test('F8 selects on without Shift, Shift+F8 something else beside it', () => {
  const at = sit();
  at.key('F8');
  at.move('right');
  expect(at.selected()).toBe('A1:B1 A1');
  at.key('shift+F8');
  at.move('down');
  at.move('down');
  expect(at.selected()).toBe('A1:B1 A3 A3');
  at.press({ does: 'escape' });
  at.move('down');
  expect(at.selected()).toBe('A4 A4');
});

test('the active cell goes to the corners, and alone it is selected again', () => {
  const at = sit({}, 'A1:B2'), corners = [0, 1, 2, 3].map(() => { at.key('ctrl+.'); return at.selected(); });
  expect(corners).toEqual(['A1:B2 B1', 'A1:B2 B2', 'A1:B2 A2', 'A1:B2 A1']);
  at.key('shift+Backspace');
  expect(at.selected()).toBe('A1 A1');
});

test('the space bar ticks boxes and else is a letter, and the arrow opens a list', () => {
  const opened: string[] = [], list = { ranges: 'B1', type: 'list', formulas: ['"a,b"'] } as const;
  const at = sit({ cells: { A1: { value: true, format: { checkbox: true } } }, validations: [list] }, 'A1', { hit: ({ type }) => { opened.push(type); return true; } });
  at.key('space');
  expect(at.value('A1')).toBe(false);
  at.move('right');
  expect([at.key('space'), at.key('alt+ArrowDown'), opened]).toEqual([false, true, ['list']]);
});

test('hidden sheets are passed over', () => {
  const at = sit([{}, { state: 'hidden' }, {}]);
  at.key('ctrl+alt+PageDown');
  expect(at.input.sheet).toBe(2);
  expect(at.key('ctrl+alt+PageDown')).toBe(false);
});

test('while something is written the keys for cells do nothing', () => {
  const at = sit(NUMBERS, 'A3');
  at.type('x');
  expect([at.key('ctrl+d'), at.key('ctrl+-'), at.text()]).toEqual([false, false, 'x|']);
});

test('from a formula to the cells that it uses and back, directly and all the way', async () => {
  const cells = { A1: 1, A2: 2, B1: { formula: 'SUM(A1:A2)' }, C1: { formula: 'B1+A1' }, D1: { formula: 'C1' }, E1: { formula: 'Sheet2!B3' }, F1: 5 };
  const at = sit([{ cells }, { cells: { B3: 7 } }], 'C1');
  await at.calculation.finish();
  const pressed = (from: string, key: string): string => {
    at.editor.selection = select(0, from);
    return at.key(key) ? at.selected() : 'nothing';
  };
  expect([pressed('C1', 'ctrl+['), pressed('C1', 'ctrl+{'), pressed('A1', 'ctrl+]'), pressed('A1', 'ctrl+}')]).toEqual(['A1:B1 A1', 'B1 A1:A2 B1', 'B1:C1 B1', 'B1:D1 B1']);
  expect([pressed('F1', 'ctrl+['), pressed('F1', 'ctrl+]')]).toEqual(['nothing', 'nothing']);
  expect([pressed('E1', 'ctrl+['), at.input.sheet]).toEqual(['B3 B3', 1]);
});

test('F9 works out what is selected of a formula, or all of it', () => {
  const at = sit({ cells: { A1: 2, A2: 3 } }, 'C1');
  const pressed = (text: string, from: number, to: number): string => {
    at.input.write({ text, from, to });
    at.key('F9');
    return at.text();
  };
  expect([pressed('=A1*(A2+1)', 4, 10), pressed('=SUM(A1:A2)', 5, 10), pressed('=A1+A2', 6, 6), pressed('="a"&A1', 7, 7)])
    .toEqual(['=A1*[4]', '=SUM([{2;3}])', '5|', '="a2"|']);
  expect([pressed('=A1*(A2+1)', 3, 5), pressed('text', 0, 4)]).toEqual(['=A1[*(]A2+1)', '[text]']);
});

test('formulas are shown instead of their results, and not any more', () => {
  const at = sit();
  at.key('ctrl+`');
  expect(at.editor.document.sheets[0]!.view?.formulas).toBe(true);
  at.key('ctrl+`');
  expect(at.editor.document.sheets[0]!.view?.formulas).toBeUndefined();
});
