import { expect, test } from 'vitest';
import { toLinear } from '../linear/write.ts';
import { fromLinear } from '../linear/read.ts';
import type { RowPath } from '../model.ts';
import { equationText, readEquation } from '../omml.ts';
import { mathRevisions, settleMath } from '../revisions.ts';
import { deleteText, fraction, insertStructure, tracking, typeText, type MathChange, type MathState } from './index.ts';

const ADA = { author: 'Ada', date: '2026-01-01T10:00:00Z' }, BEN = { author: 'Ben', date: '2026-01-01T11:00:00Z' };
const at = (text: string, row: RowPath, start: number, end = start): MathState => ({ equation: { lines: [fromLinear(text)] }, selection: { anchor: { row, offset: start }, focus: { row, offset: end } } });
const move = (state: MathState, row: RowPath, start: number, end = start): MathState => ({ ...state, selection: { anchor: { row, offset: start }, focus: { row, offset: end } } });

// What it is with all changes accepted, and with all rejected.
function settled(state: MathState): readonly [accepted: string, rejected: string] {
  const omml = equationText(state.equation), all = mathRevisions(omml);
  return [true, false].map((accept) => {
    const text = settleMath(omml, accept, all);
    return text === undefined ? '' : toLinear(readEquation(text));
  }) as [string, string];
}

test.each<[name: string, state: MathState, changes: MathChange[], accepted: string, caret: readonly [RowPath, number]]>([
  ['a letter typed', at('a+b', [0], 3), [typeText('c')], 'a+bc', [[0], 4]],
  ['a letter over others', at('abc', [0], 1, 2), [typeText('x')], 'axc', [[0], 3]],
  ['backspace', at('abc', [0], 2), [deleteText(false)], 'ac', [[0], 1]],
  ['delete', at('abc', [0], 1), [deleteText(true)], 'ac', [[0], 2]],
  ['a letter in a denominator', at('1/2 +x', [0, 0, 1], 1), [typeText('3')], '1/23+x', [[0, 0, 1], 2]],
  ['a fraction made of what is selected', at('a+b', [0], 0, 3), [insertStructure(fraction())], '(a+b)/()', [[0, 3, 1], 0]],
  ['a fraction that goes', at('x+1/2', [0], 2, 3), [deleteText(false)], 'x+', [[0], 2]],
])('%s: accepted it is as if it had not been tracked, rejected as it was', (_, state, changes, accepted, [row, offset]) => {
  const after = tracking(ADA, ...changes)(state);
  expect(settled(after)).toEqual([accepted, toLinear(state.equation)]);
  expect(after.selection.focus).toEqual({ row, offset });
});

test('one takes back what one has put in oneself, and marks what others have', () => {
  const typed = tracking(ADA, typeText('xy'))(at('a', [0], 1));
  expect(equationText(tracking(ADA, deleteText(false))(typed).equation)).toBe(equationText(tracking(ADA, typeText('x'))(at('a', [0], 1)).equation));
  const byBen = tracking(BEN, deleteText(false))(typed);
  expect(equationText(byBen.equation)).toContain('<w:ins w:id="0" w:author="Ada" w:date="2026-01-01T10:00:00Z"><w:del w:id="0" w:author="Ben" w:date="2026-01-01T11:00:00Z"><m:t>y</m:t></w:del></w:ins>');
});

test('what one types builds up as it does otherwise', () => {
  const typed = Array.from('q^2 ').reduce((state, letter) => tracking(ADA, typeText(letter))(state), tracking(ADA, deleteText(false))(at('7a', [0], 2)));
  expect(typed.equation.lines[0]!.map(({ type }) => type)).toEqual(['run', 'script', 'run']);
  expect(settled(typed)).toEqual(['7q^2', '7a']);
  expect(typed.selection.focus).toEqual({ row: [0], offset: 2 });
});

test('what is deleted already stays as it is', () => {
  const once = tracking(ADA, deleteText(false))(at('abc', [0], 2)), twice = tracking(BEN, deleteText(false))(move(once, [0], 0, 3));
  const marks = mathRevisions(equationText(twice.equation));
  expect(marks.map(({ kind, revision }) => [kind, revision.author])).toEqual([['deleted', 'Ben'], ['deleted', 'Ada']]);
  expect(settled(twice)).toEqual(['', 'abc']);
});

test('changes of one person are settled without those of another', () => {
  const both = tracking(BEN, typeText('z'))(move(tracking(ADA, typeText('x'))(at('a', [0], 1)), [0], 0)), omml = equationText(both.equation);
  const [ben] = mathRevisions(omml).filter(({ revision }) => revision.author === 'Ben');
  const left = settleMath(omml, false, [ben!])!;
  expect(toLinear(readEquation(left))).toBe('ax');
  expect(mathRevisions(left).map(({ revision }) => revision.author)).toEqual(['Ada']);
});

test('typing in one go is one change', () => {
  const typed = tracking(ADA, typeText('y'))(tracking(ADA, typeText('x'))(at('a', [0], 1)));
  expect(equationText(typed.equation)).toContain('<m:t>xy</m:t>');
});
