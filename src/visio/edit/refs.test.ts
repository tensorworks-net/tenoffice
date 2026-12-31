import { expect, it } from 'vitest';
import { Draft } from '../../core/drawing/edit/draft.ts';
import { parseFormula } from '../formula/parse.ts';
import { drawingOf, shapeOf } from '../testing.ts';
import { letGo, mentions, renumbered, renumberFormula } from './refs.ts';

it('renumbers local sheet references without changing literals or sheets on other pages or masters', () => {
  const formula = '"He said ""Sheet.5!""."&Sheet.5!Width&Pages["Sheet.5!"]!Sheet.5!Width&Masters[Box]! Sheet.5!Width';
  expect(mentions(formula)).toEqual(['5']);
  const copy = renumbered(shapeOf('5', { Name: ['text', formula] }), new Map([['5', '11']]));
  expect(copy.cells['Name']?.formula).toBe(formula.replace('&Sheet.5!', '&Sheet.11!'));
  expect(renumberFormula('2" + Sheet.1!Width + 3" + Sheet.2!Width', (id) => '1' + id)).toBe('2" + Sheet.11!Width + 3" + Sheet.12!Width');
});

it('recognizes quoted local ids and preserves quoted shape names', () => {
  const formula = "'Sheet.2'!Width+'My Sheet.2!'!Width+Pages[Other]!'Sheet.2'!Width";
  expect(mentions(formula)).toEqual(['2']);
  expect(renumberFormula(formula, () => '8')).toBe("Sheet.8!Width+'My Sheet.2!'!Width+Pages[Other]!'Sheet.2'!Width");
  expect(renumberFormula(formula, () => undefined)).toBeUndefined();
});

it('removing a shape only releases formulas that actually refer to it', () => {
  const other = 'Pages[Other]!Sheet.1!Width', text = '"Sheet.1!Width"';
  const doc = drawingOf([shapeOf('1'), shapeOf('2', { Width: [9, other], Height: [2, 'Sheet.1!Height'], Name: ['name', text] })]);
  const draft = new Draft(doc);
  letGo(draft, ['pages', 0], new Set(['1']));
  const cells = draft.document.pages[0]!.shapes[1]!.cells;
  expect(cells['Width']?.formula).toBe(other);
  expect(cells['Name']?.formula).toBe(text);
  expect(cells['Height']).toEqual({ value: 2 });
});

it('respects brackets and doubled quotes in a page or master name', () => {
  const other = "Pages['O''Brien] Sheet.2!']!Sheet.5!Width", master = 'Masters["A ""box""] Sheet.4!"]!Sheet.9!Height';
  expect(parseFormula(other)).toMatchObject({ sheet: { page: "O'Brien] Sheet.2!", shape: 'Sheet.5' } });
  expect(parseFormula(master)).toMatchObject({ sheet: { master: 'A "box"] Sheet.4!', shape: 'Sheet.9' } });
  expect(mentions(other + '+' + master + '+Sheet.7!Width')).toEqual(['7']);
  expect(mentions('Pages[' + '['.repeat(10000) + 'Sheet.7!Width')).toEqual([]);
});
