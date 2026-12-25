import { describe, expect, test } from 'vitest';
import { fixedFonts } from '../fonts/fixed-fonts.ts';
import { pathBounds } from '../paint/bounds.ts';
import { solid, type Item, type Scene } from '../paint/scene.ts';
import type { TextStyle } from '../text/layout.ts';
import { caretAt, movePlace, nextPlace, placeAt, selectionRects } from './caret.ts';
import { layoutEquation, type EquationOptions } from './layout.ts';
import { fromLinear } from './linear/read.ts';
import { mathRun as run, type Equation, type MathPlace, type RowPath } from './model.ts';
import { readEquation } from './omml.ts';

// A letter is half as wide as the font is large. There is no font file, so all else is as in Word's own font.
const style = { size: 18, font: { latin: 'Test' }, fill: solid([0, 0, 0, 1]) } as unknown as TextStyle;
const linear = (text: string): Equation => ({ lines: [fromLinear(text)] });
const lay = (equation: Equation | string, options: Partial<EquationOptions> = {}) =>
  layoutEquation(typeof equation === 'string' ? linear(equation) : equation, { fonts: fixedFonts(), style, ...options });
const rowOf = (laid: ReturnType<typeof lay>, ...path: RowPath) => laid.rows.find((row) => row.path.join() === path.join())!;
const flat = (scene: Scene): Item[] => scene.flatMap((item) => (item.type === 'group' ? flat(item.items) : [item]));

describe('room between', () => {
  test.each([
    ['a+b', 27 + 4 + 4],                   // four eighteenths of an em on either side
    ['a=b', 27 + 5 + 5],
    ['−a', 18],                            // a sign
    ['a=−b', 36 + 5 + 5],
    ['a+−b', 36 + 4 + 4],
    ['(a)', 27],
  ])('%s', (text, width) => expect(lay(text).width).toBeCloseTo(width, 1));
  test('there is none in scripts', () => {
    const laid = lay('x^(a+b)'), { size, width } = rowOf(laid, 0, 0, 1);
    expect(size).toBeLessThan(14);
    expect(width).toBeCloseTo(size * 1.5, 1);
  });
});

describe('structures', () => {
  test('a fraction has its parts in the middle, above and below', () => {
    const laid = lay('(a+b)/c', { display: true, width: 200 }), top = rowOf(laid, 0, 0, 0), bottom = rowOf(laid, 0, 0, 1);
    expect(top.x + top.width / 2).toBeCloseTo(bottom.x + bottom.width / 2, 1);
    expect(top.y).toBeLessThan(laid.ascent - 5);
    expect(bottom.y).toBeGreaterThan(laid.ascent + 5);
  });
  test('in a line of text it is smaller', () => {
    expect(rowOf(lay('a/b'), 0, 0, 0).size).toBeLessThan(14);
    expect(rowOf(lay('a/b', { display: true, width: 200 }), 0, 0, 0).size).toBe(18);
  });
  test('the limits of a sum are beside it in a line of text', () => {
    const aside = (display: boolean): number => {
      const laid = lay('∑_i^n▒x', { display, width: 200 }), [below, of] = [rowOf(laid, 0, 0, 0), rowOf(laid, 0, 0, 2)];
      return of.x - below.x - below.width;
    };
    expect(aside(false)).toBeLessThan(6);
    expect(aside(true)).toBeGreaterThan(3);
    expect(lay('∑_i^n▒x', { display: true }).ascent).toBeGreaterThan(lay('∑_i^n▒x').ascent + 5);
  });
  test('brackets grow with what is in them', () => {
    const plain = lay('(a)', { display: true }), high = lay('(a/b)', { display: true });
    expect(high.ascent + high.descent).toBeGreaterThan((plain.ascent + plain.descent) * 1.4);
  });
  test('empty parts are squares, if they are to be seen', () => {
    expect(flat(lay('√()').scene).length).toBe(flat(lay('√()', { placeholders: false }).scene).length + 1);
  });
  test('nothing at all is still a line', () => {
    const { ascent, descent, rows } = lay({ lines: [[]] });
    expect(ascent + descent).toBeCloseTo(18);
    expect(rows).toHaveLength(1);
  });
});

describe('lines', () => {
  const long = Array.from('abcdefghij').join('+');
  test('in a line of its own the equation stands in the middle of the column, or where it says', () => {
    expect(rowOf(lay('a+b', { display: true, width: 100 }), 0).x).toBeCloseTo(32.5, 1);
    expect(rowOf(lay('a+b', { display: true, width: 100, justify: 'right' }), 0).x).toBeCloseTo(65, 1);
    expect(rowOf(lay('a+b', { display: true, width: 100, justify: 'left' }), 0).x).toBeCloseTo(0, 1);
  });
  test('one that is too long goes on in the next line with an operator', () => {
    const laid = lay(long, { display: true, width: 120, justify: 'left' });
    expect(laid.pieces!.length).toBeGreaterThan(2);
    expect(laid.pieces!.map(({ breaks = false }) => breaks)).toEqual([...laid.pieces!.slice(1).map(() => true), false]);
    for (const { stops } of laid.rows.slice(1)) expect(long[stops[0]!.offset]).toBe('+');
    expect(laid.descent).toBeCloseTo(laid.pieces!.reduce((sum, { ascent, descent }) => sum + ascent + descent, 0) - laid.ascent, 3);
  });
  test('in a line of text it may be broken after operators', () => {
    const { pieces, width } = lay(long);
    expect(pieces).toHaveLength(10);
    expect(pieces!.some(({ breaks }) => breaks)).toBe(false);
    expect(pieces!.reduce((sum, piece) => sum + piece.gap + piece.width, 0)).toBeCloseTo(width, 3);
    expect(lay('(a+b)').pieces).toBeUndefined();
  });
  test('equations under each other line up where they say', () => {
    const line = (text: string, align: string) => [run(text), run(align, { align: true })];
    const laid = lay({ lines: [line('a', '=b\v'), line('aaa', '=c')] }, { display: true, width: 200 });
    const at = (index: number, offset: number): number => caretAt(laid, { row: [index], offset })!.x;
    expect(at(0, 1)).toBeCloseTo(at(1, 3), 0);
    expect(at(0, 0)).toBeGreaterThan(at(1, 0) + 10);
  });
});

test('from right to left it is all turned over', () => {
  const laid = lay({ lines: [[run('س+1')]] }), caret = (offset: number): number => caretAt(laid, { row: [0], offset })!.x;
  expect(caret(0)).toBeGreaterThan(caret(3));
  expect(rowOf(laid, 0).rtl).toBe(true);
});

describe('looks', () => {
  const omml = (inner: string) => readEquation(`<m:oMath><m:r><m:t>a</m:t></m:r>${inner}</m:oMath>`);
  const changed = omml('<m:r><w:del w:author="A"><m:t>bc</m:t></w:del></m:r><w:ins w:author="A"><m:r><m:t>d</m:t></m:r></w:ins>');
  test('what is not to be seen takes no room', () => {
    const laid = lay(changed, { styleOf: ({ deleted }) => (deleted ? undefined : style) });
    expect(laid.width).toBeCloseTo(18, 1);
    expect(lay(omml('<m:r><w:rPr><w:vanish/></w:rPr><m:t>b</m:t></m:r>')).width).toBeCloseTo(9, 1);
  });
  test('a line is under what was inserted, and through what was deleted', () => {
    const red = solid([255, 0, 0, 1]);
    const blue = solid([0, 0, 255, 1]), [gone, added] = [{ ...style, fill: red, strike: 'single' }, { ...style, fill: blue, underline: { style: 'single' } }] as unknown as TextStyle[];
    const laid = lay(changed, { styleOf: ({ deleted }) => (deleted ? gone! : added!) });
    const lines = flat(laid.scene).flatMap((item) => (item.type === 'path' && (item.fill === red || item.fill === blue) ? [pathBounds(item.path)] : []));
    expect(laid.width).toBeCloseTo(36, 1);
    // Once each, over all of its letters.
    expect(lines.map(({ x, width }) => [Math.round(x), Math.round(width)])).toEqual([[9, 18], [27, 9]]);
    expect(lines[0]!.y).toBeLessThan(laid.ascent);
    expect(lines[1]!.y).toBeGreaterThan(laid.ascent);
  });
  test('a bar has the color of its fraction, and the parts have their own', () => {
    const red = solid([255, 0, 0, 1]), half = '<m:num><m:r><m:t>a</m:t></m:r></m:num><m:den><m:r><m:t>b</m:t></m:r></m:den>';
    const laid = lay(omml(`<m:f><m:fPr><m:ctrlPr><w:rPr><w:color w:val="FF0000"/></w:rPr></m:ctrlPr></m:fPr>${half}</m:f>`), { styleOf: ({ color }) => (color ? { ...style, fill: red } : style) });
    expect(flat(laid.scene).filter((item) => item.type === 'path' && item.fill === red)).toHaveLength(1);
  });
  test('a part of another size', () => {
    expect(lay(omml('<m:r><w:rPr><w:sz w:val="72"/></w:rPr><m:t>b</m:t></m:r>'), { styleOf: ({ size = 18 }) => ({ ...style, size }) }).width).toBeCloseTo(27, 1);
  });
});

describe('the caret', () => {
  const rich = 'a+(b+c)/d−√(3&x_1^2 )+(■(p&q@r&s))+∑_(i=0)^n▒k^i';
  const equation = linear(rich), places: MathPlace[] = [];
  for (let place: MathPlace | undefined = { row: [0], offset: 0 }; place; place = nextPlace(equation, place, true)) places.push(place);

  test('goes through all places forward, and back again', () => {
    const back: MathPlace[] = [];
    for (let place: MathPlace | undefined = places.at(-1); place; place = nextPlace(equation, place, false)) back.push(place);
    expect(places.length).toBeGreaterThan(40);
    expect(back.toReversed()).toEqual(places);
  });
  test.each([false, true])('a click on a place gives a place that looks the same (display: %s)', (display) => {
    const laid = lay(equation, { display, width: 400 });
    for (const place of places) {
      const { x, y, height } = caretAt(laid, place)!, found = caretAt(laid, placeAt(laid, x, y + height / 2)!)!;
      expect(Math.abs(found.x - x), JSON.stringify(place)).toBeLessThan(2.5);
    }
  });
  test('up and down in a fraction', () => {
    const fraction = linear('ab/cd'), laid = lay(fraction, { display: true, width: 100 });
    const down = movePlace(fraction, laid, { row: [0, 0, 0], offset: 2 }, 'down')!;
    expect(down).toEqual({ row: [0, 0, 1], offset: 2 });
    expect(movePlace(fraction, laid, down, 'up')).toEqual({ row: [0, 0, 0], offset: 2 });
    expect(movePlace(fraction, laid, down, 'down')).toBeUndefined();
  });
  test('a selection from inside a structure to outside of it is all of that', () => {
    const laid = lay('a+b/c', { display: true, width: 100 }), [rect, ...others] = selectionRects(laid, { anchor: { row: [0], offset: 1 }, focus: { row: [0, 2, 1], offset: 1 } });
    expect(others).toEqual([]);
    expect(rect!.x).toBeCloseTo(caretAt(laid, { row: [0], offset: 1 })!.x, 3);
    expect(rect!.x + rect!.width).toBeCloseTo(caretAt(laid, { row: [0], offset: 3 })!.x, 3);
  });
});

test('what it says to those who do not see it', () => {
  expect(lay('a/b').scene).toMatchObject([{ tag: { role: 'Formula', alt: 'a/b' } }]);
  expect(lay('a/b', { alt: 'a over b' }).scene).toMatchObject([{ tag: { alt: 'a over b' } }]);
});
