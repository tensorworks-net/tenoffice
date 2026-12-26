import { describe, expect, test } from 'vitest';
import { fixedFonts } from '../fonts/fixed-fonts.ts';
import { solid } from '../paint/scene.ts';
import { layoutParagraph, type LayoutInline, type TextStyle } from '../text/layout.ts';
import { equationCaret, equationMove, equationPlaceAt, equationSelection, setEquations } from './in-text.ts';

const fonts = fixedFonts(), style = { size: 10, font: { latin: 'Test' }, fill: solid([0, 0, 0, 1]) } as unknown as TextStyle;
const text = (value: string): LayoutInline => ({ text: value, style }) as LayoutInline;
const math = (letters: string, display?: string | boolean): LayoutInline =>
  ({ embed: { type: 'math', omml: `<m:oMath><m:r><m:t>${letters}</m:t></m:r></m:oMath>`, ...(display !== undefined && { display }) }, shows: letters, style }) as unknown as LayoutInline;
const set = (...inlines: LayoutInline[]) => setEquations(inlines, { fonts, width: 100 });
const widths = (inlines: readonly LayoutInline[]): (number | undefined)[] => inlines.map((inline) => ('width' in inline ? Math.round(inline.width) : undefined));

describe('equations of a paragraph', () => {
  test('among text they are in its line, even if they say they are displayed', () => {
    const { inlines, placed, alone } = set(text('so '), math('ab', 'center'), text('.'));
    expect(widths(inlines)).toEqual([undefined, 10, undefined]);
    expect([placed, alone]).toEqual([undefined, undefined]);
  });
  test('alone they are as wide as the column', () => {
    expect(set(math('ab', 'center'))).toMatchObject({ inlines: [{ width: 100 }], placed: true, alone: true });
    expect(widths(set(text('so\v'), math('ab', 'center')).inlines)).toEqual([undefined, 100]);
    expect(set(text('so\v'), math('ab', 'center')).alone).toBeUndefined();
  });
  test('neighbors are one formula', () => {
    const [first, second] = [math('a'), math('=b')], { inlines } = set(first, second);
    expect(widths(inlines)).toEqual([21, undefined]);
    expect(inlines[1]).toEqual({ embed: (second as { embed: object }).embed, style });
    expect('shows' in inlines[1]!).toBe(false);
  });
  test('what is no equation stays as it is', () => {
    const word = text('a');
    expect(set(word).inlines).toEqual([word]);
  });
});

describe('the caret in them', () => {
  const formula = math('a+b+c+d', false);
  const laid = (width: number) => layoutParagraph({ inlines: set(text('xx '), formula).inlines, mark: style }, { width, fonts });
  const at = (offset: number) => ({ offset: 3, place: { row: [0], offset } });

  test('is where the letters are, and a click finds it', () => {
    const paragraph = laid(200), carets = Array.from({ length: 8 }, (_, offset) => equationCaret(paragraph, at(offset))!);
    expect(carets[0]!.x).toBeCloseTo(15, 1);
    expect(carets.every(({ x }, i) => !i || x > carets[i - 1]!.x)).toBe(true);
    for (const [offset, { x, y, height }] of carets.entries()) expect(equationPlaceAt(paragraph, x, y + height / 2)).toEqual(at(offset));
    expect(equationPlaceAt(paragraph, 5, 5)).toBeUndefined();
  });
  test('what is selected in a line is one rectangle, though the line could break in it', () => {
    const paragraph = laid(200), [from, to] = [0, 7].map((offset) => equationCaret(paragraph, at(offset))!.x), rects = equationSelection(paragraph, 3, { anchor: at(0).place, focus: at(7).place });
    expect(rects.length).toBe(1);
    expect([rects[0]!.x, rects[0]!.x + rects[0]!.width]).toEqual([from, to]);
  });
  test('goes on in the next line with a broken formula', () => {
    const paragraph = laid(45), [first, last] = [equationCaret(paragraph, at(1))!, equationCaret(paragraph, at(7))!];
    expect(paragraph.lines.length).toBeGreaterThan(1);
    expect(last.y).toBeGreaterThan(first.y + 5);
    expect(equationPlaceAt(paragraph, last.x, last.y + last.height / 2)).toEqual(at(7));
    const rects = equationSelection(paragraph, 3, { anchor: { row: [0], offset: 0 }, focus: { row: [0], offset: 7 } });
    expect(new Set(rects.map(({ y }) => Math.round(y))).size).toBe(paragraph.lines.length);
  });
  test('knows which of two neighbors it is in', () => {
    const [one, two] = [math('ab'), math('cd')], paragraph = layoutParagraph({ inlines: set(one, two).inlines, mark: style }, { width: 200, fonts });
    const second = { offset: 1, place: { row: [0], offset: 1 } }, caret = equationCaret(paragraph, second)!;
    expect(caret.x).toBeCloseTo(15, 0);
    expect(equationPlaceAt(paragraph, caret.x, caret.y + 3)).toEqual(second);
  });
  test('leads with the arrow keys through one, into its neighbor, and out at the end', () => {
    const paragraph = layoutParagraph({ inlines: set(math('a'), math('b')).inlines, mark: style }, { width: 200, fonts });
    const next = (offset: number, at: number) => equationMove(paragraph, { offset, place: { row: [0], offset: at } }, 'right');
    expect([next(0, 0), next(0, 1), next(1, 1)]).toEqual([{ offset: 0, place: { row: [0], offset: 1 } }, { offset: 1, place: { row: [0], offset: 0 } }, undefined]);
  });
});

test('room kept free beside an equation moves it and what follows, and the caret finds it there', () => {
  const at = (letters: string, margin?: object): readonly number[] => {
    const formula = math(letters) as LayoutInline & { embed: object }, own = margin ? { ...formula, embed: { ...formula.embed, margin } } : formula;
    const paragraph = layoutParagraph({ inlines: set(text('x'), own as LayoutInline, text('y')).inlines, mark: style }, { width: 200, fonts }), carets = [0, 1].map((offset) => equationCaret(paragraph, { offset: 1, place: { row: [0], offset } })!);
    expect(equationPlaceAt(paragraph, carets[1]!.x, carets[1]!.y + 2)).toEqual({ offset: 1, place: { row: [0], offset: 1 } });
    return [carets[0]!.x, paragraph.lines[0]!.fragments.at(-1)!.x];
  };
  for (const letters of ['ab', 'a+b=c']) {
    const [caret, next] = at(letters) as [number, number];
    expect(at(letters, { left: 5, right: 8 }).map(Math.round)).toEqual([caret + 5, next + 13].map(Math.round));
  }
});
