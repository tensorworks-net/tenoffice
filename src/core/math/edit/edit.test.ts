import { describe, expect, test } from 'vitest';
import { applyAll } from '../../document/op.ts';
import { toLinear } from '../linear/write.ts';
import { fromLinear } from '../linear/read.ts';
import { mathRun as run, type Row, type RowPath } from '../model.ts';
import { equationText, readEquation } from '../omml.ts';
import { buildDown, buildUp, breakLine, deleteCells, deleteText, editEquation, formatMath, fraction, insertCells, insertStructure, insertText, matrix, nary, setStructure, typeText,
  type MathChange, type MathState } from './index.ts';

const at = (text: string | Row, row: RowPath, start: number, end = start): MathState =>
  ({ equation: { lines: [typeof text === 'string' ? fromLinear(text) : text] }, selection: { anchor: { row, offset: start }, focus: { row, offset: end } } });
const after = (state: MathState, ...changes: MathChange[]): MathState => changes.reduce((next, change) => change(next), state);
const said = (state: MathState): string => toLinear(state.equation);
const typed = (text: string): MathState => typeText(text)(at('', [0], 0));

describe('typing', () => {
  test('a space builds what is before it and is gone', () => {
    const state = typed('1/2 ');
    expect(state.equation.lines[0]).toEqual([{ type: 'fraction', numerator: [run('1')], denominator: [run('2')] }]);
    expect(state.selection.focus).toEqual({ row: [0], offset: 1 });
  });
  test('an operator builds and stays', () => {
    expect(typed('x^2+').equation.lines[0]).toEqual([{ type: 'script', base: [run('x')], sup: [run('2')] }, run('+')]);
    expect(typed('x^2').equation.lines[0]).toEqual([run('x^2')]);
  });
  test('a point between digits is within the number', () => {
    expect(typed('10/9.81 ').equation.lines[0]).toEqual([{ type: 'fraction', numerator: [run('10')], denominator: [run('9.81')] }]);
    expect(typed('1/2. ').equation.lines[0]!.map(({ type }) => type)).toEqual(['fraction', 'run']);
    expect(typed('a/b.').equation.lines[0]!.map(({ type }) => type)).toEqual(['fraction', 'run']);
  });
  test('what is in open brackets is built, what is before them waits', () => {
    expect(typed('1/(x^2+1) ').equation.lines[0]).toEqual([{ type: 'fraction', numerator: [run('1')], denominator: [{ type: 'script', base: [run('x')], sup: [run('2')] }, run('+1')] }]);
  });
  test('names become letters', () => expect(typed('\\alpha +\\beta ').equation.lines[0]).toEqual([run('α+β')]));
  test('a space that has brackets built is used up', () => expect(typed('+(y+1) ').equation.lines[0]!.map(({ type }) => type)).toEqual(['run', 'delimiter']));
  test('spaces between letters stay', () => expect(typed('a b=').equation.lines[0]).toEqual([run('a b=')]));
  test('after a function or a sum one goes on in what it is of', () => {
    expect(typed('sin x').equation.lines[0]).toEqual([{ type: 'function', name: [run('sin', { style: 'plain' })], base: [run('x')] }]);
    expect(said(typed('\\sum_(k=0)^n k^2 '))).toBe('∑_(k=0)^n▒k^2');
  });
  test('in words nothing is built', () => {
    const state = after(at([run('if', { normal: true })], [0], 2), typeText(' x^2 '));
    expect(state.equation.lines[0]).toEqual([run('if x^2 ', { normal: true })]);
  });
  test('a letter looks as the one before it', () => {
    expect(after(at([run('a', { style: 'bold' }), run('b')], [0], 1), insertText('x')).equation.lines[0]).toEqual([run('ax', { style: 'bold' }), run('b')]);
  });
});

describe('structures', () => {
  test('what is selected goes into a new one, and the caret to what is empty', () => {
    const state = after(at('a+b', [0], 0, 3), insertStructure(fraction()));
    expect(state.equation.lines[0]).toEqual([{ type: 'fraction', numerator: [run('a+b')], denominator: [] }]);
    expect(state.selection.focus).toEqual({ row: [0, 0, 1], offset: 0 });
    expect(said(after(state, insertText('c')))).toBe('(a+b)/c');
  });
  test('limits that are not there are passed by', () => {
    expect(after(at('', [0], 0), insertStructure(nary('∫', 'none'))).selection.focus).toEqual({ row: [0, 0, 2], offset: 0 });
  });
  test('Backspace selects one first', () => {
    const once = after(at('a+1/2', [0], 3), deleteText(false));
    expect(said(once)).toBe('a+1/2');
    expect([once.selection.anchor.offset, once.selection.focus.offset]).toEqual([3, 2]);
    expect(said(after(once, deleteText(false)))).toBe('a+');
  });
  test('Backspace at the start of an empty side of a fraction leaves the other', () => {
    const state = after(at('1/2', [0, 0, 1], 1), deleteText(false), deleteText(false));
    expect([said(state), state.selection.focus]).toEqual(['1', { row: [0], offset: 0 }]);
  });
  test('the kind of a fraction one is in', () => {
    const state = after(at('√(1/2)', [0, 0, 1, 0, 0], 1), setStructure('fraction', { kind: 'skewed' }));
    expect(said(state)).toBe('√(1⁄2)');
    expect(said(after(state, setStructure('fraction', { kind: null })))).toBe('√(1/2)');
  });
  test('Enter adds a row to equations under each other', () => {
    const state = after(at('█(a+b@c)', [0, 0, 0], 2), breakLine);
    expect([said(state), state.selection.focus]).toEqual(['█(a+@b@c)', { row: [0, 0, 1], offset: 0 }]);
  });
});

describe('matrices', () => {
  const start = at('■(a&b@c&d)', [0, 0, 3], 0);
  test('rows and columns are added beside the cell', () => {
    expect(said(after(start, insertCells('above')))).toBe('■(a&b@&@c&d)');
    const wider = after(start, insertCells('left'));
    expect([said(wider), wider.selection.focus.row]).toEqual(['■(a&&b@c&&d)', [0, 0, 4]]);
  });
  test('and deleted', () => {
    expect(said(after(start, deleteCells('row')))).toBe('■(a&b)');
    expect(said(after(start, deleteCells('column'), deleteCells('column')))).toBe('■(a@c)');
  });
  test('a new one is as large as asked', () => expect(after(at('', [0], 0), insertStructure(matrix(2, 3))).equation.lines[0]).toMatchObject([{ rows: [[[], [], []], [[], [], []]] }]));
});

describe('looks', () => {
  test('letters in structures too', () => {
    expect(after(at('x/y', [0], 0, 1), formatMath({ style: 'bold' })).equation.lines[0]).toEqual([{ type: 'fraction', numerator: [run('x', { style: 'bold' })], denominator: [run('y', { style: 'bold' })] }]);
  });
  test('the color of the bar is that of the letters', () => {
    const text = equationText(after(at('x/y', [0], 0, 1), formatMath({ color: 'FF0000' })).equation);
    expect(text.match(/<w:color w:val="FF0000"\/>/g)).toHaveLength(3);
    expect(text).toContain('<m:ctrlPr><w:rPr>');
  });
  test('the look of a structure goes on in what is typed after it, and is changed in parts', () => {
    const red = after(at('x/y', [0], 0, 1), formatMath({ color: 'FF0000' }));
    const typedAfter = after({ ...red, selection: at('', [0], 1).selection }, insertText('z')), sized = after(red, formatMath({ size: 20 }));
    expect(equationText(typedAfter.equation)).toContain('<m:r><w:rPr><w:color w:val="FF0000"/></w:rPr><m:t>z</m:t></m:r>');
    expect(equationText(sized.equation)).toContain('<m:ctrlPr><w:rPr><w:color w:val="FF0000"/><w:sz w:val="40"/><w:szCs w:val="40"/></w:rPr></m:ctrlPr>');
  });
  test('a structure that was inserted stays so', () => {
    const inserted = '<m:ctrlPr><w:ins w:id="1" w:author="A"><w:rPr><w:color w:val="FF0000"/></w:rPr></w:ins></m:ctrlPr>';
    const equation = readEquation(`<m:oMath><m:rad><m:radPr>${inserted}</m:radPr><m:deg/><m:e/></m:rad></m:oMath>`);
    const changed = formatMath({ color: '0000FF' })({ equation, selection: at('', [0], 0, 1).selection });
    expect(equationText(changed.equation)).toContain(inserted.replace('FF0000', '0000FF'));
  });
  test('built and in a line', () => {
    const line = after(at('x^2/3', [0], 0), buildDown);
    expect(line.equation.lines[0]).toEqual([run('x^2/3')]);
    expect(after(line, buildUp).equation.lines[0]).toEqual(fromLinear('x^2/3'));
  });
});

test('an equation in a document is changed with one operation', () => {
  const document = { shapes: [{ text: { type: 'math', omml: '<m:oMath><m:r><m:t>a</m:t></m:r></m:oMath>' } }] }, path = ['shapes', 0, 'text'];
  const { ops, selection } = editEquation(document, { path, anchor: { row: [0], offset: 9 }, focus: { row: [0], offset: 9 } }, insertText('b'));
  expect(ops).toHaveLength(1);
  expect(selection.focus).toEqual({ row: [0], offset: 2 });
  expect(toLinear(readEquation(applyAll(document, ops).shapes[0]!.text.omml))).toBe('ab');
});
