import { expect, test } from 'vitest';
import { select } from '../edit/selection.ts';
import { gapAt, turnReferences } from './picking.ts';
import { sit } from './testing.ts';

// '|' is the caret, '[…]' what is selected.
const written = (marked: string) => {
  const from = marked.search(/[|[]/), isCaret = marked[from] === '|', text = isCaret ? marked.replace('|', '') : marked.replace('[', '').replace(']', '');
  return { text, from, to: isCaret ? from : marked.indexOf(']') - 1 };
};

test('a reference fits behind an operator, a bracket and a comma, and in the place of another', () => {
  const gaps: Readonly<Record<string, string | undefined>> = {
    '=|': '', '=1+|': '', '=SUM(|': '', '=SUM(A1,|)': '', '=A1 |': '', '= |': '', '=A1=|': '', '-|': '', '=1+ |': '',
    '=A1|': 'A1', '=A1+$B$2:C3|': '$B$2:C3', '=|A1+B1': 'A1', '=[A1]+1': '', '=\'My sheet\'!A1|*2': '\'My sheet\'!A1',
    '=1|': undefined, '=SUM(A1)|': undefined, '=SU|': undefined, '="a|"': undefined, 'A1|': undefined, '=5%|': undefined, '=1 |': undefined, '|=': undefined,
  };
  expect(Object.fromEntries(Object.keys(gaps).map((marked) => {
    const text = written(marked), gap = gapAt(text);
    return [marked, gap && (gap[0] === text.from && gap[1] === text.to ? '' : text.text.slice(...gap))];
  }))).toEqual(gaps);
  expect([gapAt(written('=SUMME(A1;|'), 'de-DE'), gapAt(written('=1,5|'), 'de-DE')]).toEqual([[10, 10], undefined]);
});

test('F4 goes through the four ways to fix a reference', () => {
  const turned = (marked: string): string | undefined => turnReferences(written(marked))?.text;
  expect(['=A1|', '=$A$1|', '=A$1|', '=$A1|'].map(turned)).toEqual(['=$A$1', '=A$1', '=$A1', '=A1']);
  expect(['=SUM(A1:B2|)', '=A:B|', '=2:|3', '=[A1+B2]', '=A1+B|2', '=Data!A1|'].map(turned))
    .toEqual(['=SUM($A$1:$B$2)', '=$A:$B', '=$2:$3', '=$A$1+$B$2', '=A1+$B$2', '=Data!$A$1']);
  expect([turned('=1|'), turned('A1|')]).toEqual([undefined, undefined]);
});

test('the pointer picks cells for a formula, more with Shift and others with Ctrl', () => {
  const at = sit();
  at.type('=');
  at.drag(['B2']);
  expect([at.text(), at.selected()]).toEqual(['=B2|', 'A1 A1']);
  at.drag(['C3', 'D5']);
  expect(at.text()).toBe('=C3:D5|');
  at.type('+SUM(');
  at.drag(['B2']);
  at.drag(['B4'], { shiftKey: true });
  at.drag(['D2'], { ctrlKey: true });
  expect(at.text()).toBe('=C3:D5+SUM(B2:B4,D2|');
  at.type(')');
  at.drag(['E5']); // nothing fits there, so it is done
  expect([at.writing.editing, at.value('A1'), at.selected()]).toEqual([undefined, '=C3:D5+SUM(B2:B4,D2)', 'E5 E5']);
});

test('whole columns and rows are picked by their headings', () => {
  const at = sit(), heading = (column: string): readonly [number, number] => [at.middle(`${column}1`)[0], 5];
  at.type('=SUM(');
  at.drag([heading('B'), heading('C')]);
  expect(at.text()).toBe('=SUM(B:C|');
  at.drag([[5, at.middle('A3')[1]]]);
  expect(at.text()).toBe('=SUM(3:3|');
});

test('the arrows pick as well, but not in a text that was there', () => {
  const at = sit({ cells: { A1: 1, A2: 2, B2: '=A1' } }, 'B2');
  at.type('=');
  at.move('left');
  at.move('up');
  expect(at.text()).toBe('=A1|');
  at.move('down', true);
  expect(at.text()).toBe('=A1:A2|');
  at.type('+B1');
  at.move('down'); // behind what was typed an arrow leads out
  expect([at.value('B2'), at.selected()]).toEqual(['=A1:A2+B1', 'B3 B3']);
  at.move('up');
  at.press({ does: 'edit' });
  expect(at.move('left')).toBe(false);
});

test('on another sheet the reference has its name, and Enter comes back', () => {
  const at = sit([{}, { cells: { B2: 5 } }]);
  at.type('=1+');
  at.input.show(1);
  expect([at.input.sheet, at.selected()]).toEqual([1, 'A1 A1']);
  at.drag(['B2']);
  expect(at.text()).toBe('=1+Sheet2!B2|');
  at.enter();
  expect([at.input.sheet, at.value('A1'), at.selected()]).toEqual([0, '=1+Sheet2!B2', 'A2 A2']);
  at.type('7');
  at.input.show(1); // no formula: it is entered, and one goes there
  expect([at.input.sheet, at.value('A2'), at.writing.editing]).toEqual([1, 7, undefined]);
});

test('the places of a formula are painted in the colors that they have in its text', () => {
  const at = sit([{}, {}]);
  at.type('=A1+B2:C3+A1+Sheet2!D4');
  const { places } = at.input;
  expect(places.map(({ at, end, areas: [area] }) => [at, end, area!.sheet])).toEqual([[1, 3, 0], [4, 9, 0], [10, 12, 0], [13, 22, 1]]);
  expect(new Set(places.map(({ color }) => color)).size).toBe(3);
  expect(at.input.marks()).toHaveLength(3); // on this sheet
});

test('cells of a table are picked by the names of its columns', () => {
  const table = { id: 't', name: 'Sales', range: 'B2:D6', totals: true, columns: [{ name: 'Item' }, { name: 'Unit price' }, { name: 'Count' }] };
  const cells = { B2: 'Item', C2: 'Unit price', D2: 'Count', B3: 'a', B4: 'b', B5: 'c', D3: 1, D4: 2, D5: 3 }, at = sit([{ cells, tables: [table] }, {}], 'F4');
  const picked = (from: string, places: readonly string[]): string => {
    at.editor.selection = select(0, from);
    at.type('=');
    at.drag(places);
    const text = at.text();
    at.press({ does: 'escape' });
    return text;
  };
  expect(['D4', 'C4', 'D3', 'D2', 'D6', 'D8'].map((name) => picked('F4', [name]))).toEqual([
    '=Sales[@Count]|', '=Sales[@[Unit price]]|', '=D3|', '=Sales[[#Headers],[Count]]|', '=Sales[[#Totals],[Count]]|', '=D8|',
  ]);
  const ranges = [['D3', 'D5'], ['C3', 'D5'], ['B3', 'D5'], ['B2', 'D6'], ['D2', 'D5'], ['C4', 'D4'], ['B4', 'D4'], ['D3', 'D4'], ['D5', 'E5']];
  expect(ranges.map((places) => picked('F4', places))).toEqual([
    '=Sales[Count]|', '=Sales[[Unit price]:[Count]]|', '=Sales|', '=Sales[#All]|', '=Sales[[#Headers],[#Data],[Count]]|',
    '=Sales[@[Unit price]:[Count]]|', '=Sales[@]|', '=D3:D4|', '=D5:E5|',
  ]);
  expect([picked('D4', ['C4']), picked('D4', ['C3', 'C5'])]).toEqual(['=[@[Unit price]]|', '=[Unit price]|']);
});
