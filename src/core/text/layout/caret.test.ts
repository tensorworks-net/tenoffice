import { describe, expect, test } from 'vitest';
import { fixedFonts } from '../../fonts/fixed-fonts.ts';
import { solid } from '../../paint/scene.ts';
import { caretAt, contentWidth, layoutParagraph, lineAt, moveVisually, offsetAt, selectionRects, type LayoutInline,
  type LayoutParagraph, type ParagraphLayout, type TextPoint, type TextStyle } from '../layout.ts';
import { nextLetter, nextWord, previousLetter, previousWord, wordAt } from './words.ts';

// At size 10 every letter is 5 wide, and a line 10 high.
const fonts = fixedFonts();
const style: TextStyle = { font: { latin: 'Test' }, size: 10, fill: solid([0, 0, 0, 1]) };
const layout = (content: string | readonly LayoutInline[], width = 100, rest: Partial<LayoutParagraph> = {}): ParagraphLayout =>
  layoutParagraph({ inlines: typeof content === 'string' ? [{ text: content, style }] : content, mark: style, ...rest },
    { fonts, width });
const xs = (result: ParagraphLayout, offsets: readonly number[], side: -1 | 1 = 1) =>
  offsets.map((offset) => caretAt(result, offset, fonts, side).x);

describe('the caret', () => {
  test('stands between letters', () => {
    const result = layout('one two');
    expect(xs(result, [0, 1, 3, 4, 7])).toEqual([0, 5, 15, 20, 35]);
    expect(caretAt(result, 2, fonts)).toMatchObject({ y: 0, height: 10, line: 0, rtl: false });
  });
  test('where a line is broken it belongs to the end of one or the start of the next', () => {
    const result = layout('one two', 20);
    expect(caretAt(result, 4, fonts, 1)).toMatchObject({ x: 0, y: 10, line: 1 });
    expect(caretAt(result, 4, fonts, -1)).toMatchObject({ line: 0 });
    expect(lineAt(result, 4)).toBe(1);
  });
  test('after a line break there is only the next line',
    () => expect(caretAt(layout('ab\vcd'), 3, fonts, -1)).toMatchObject({ x: 0, line: 1 }));
  test('a hit in lines in either order, on their edges and beyond them', () => {
    const result = layout('a\vb\vc\vd'), ys = [-1, 0, 9, 10, 19, 20, 29, 30, 45];
    const reversed = { ...result, lines: result.lines.map((line) => ({ ...line, top: 30 - line.top })) };
    const read = (paragraph: ParagraphLayout) => ys.map((y) => offsetAt(paragraph, 0, y, fonts).offset);
    expect(read(result)).toEqual([0, 0, 0, 2, 2, 4, 4, 6, 6]);
    expect(read(reversed)).toEqual([6, 6, 6, 4, 4, 2, 2, 0, 0]);
  });
  test.each([[false, 61, 13], [true, 36, 17]])('is in the text behind a picture, not in spaces from before it that reach there (right to left: %s)', (rtl, x, offset) => {
    const mark = style, inlines = [{ text: `abcde${' '.repeat(8)}fghij`, style }], spans = [{ x: 0, width: 40 }, { x: 60, width: 40 }];
    const result = layoutParagraph({ inlines, mark, rtl, align: rtl ? 'right' : 'left' }, { fonts, width: 100, region: () => ({ spans }) });
    expect(offsetAt(result, x, 5, fonts).offset).toBe(offset);
  });
  test('is before or after an object, however many lines that is in', () => {
    const piece = { width: 40, ascent: 8, descent: 2 };
    const result = layout([{ text: 'ab', style }, { embed: { type: 'x' }, style, ...piece, pieces: [piece, piece, piece] }], 60);
    expect(result.lines).toHaveLength(3);
    expect(caretAt(result, 2, fonts)).toMatchObject({ x: 10, line: 0 });
    expect(caretAt(result, 3, fonts, -1)).toMatchObject({ x: 40, line: 2 });
    expect(offsetAt(result, 45, 5, fonts)).toEqual({ offset: 2, side: 1 });
    expect(offsetAt(result, 5, 25, fonts)).toEqual({ offset: 3, side: -1 });
    expect(moveVisually(result, { offset: 2, side: 1 }, 'right', fonts)).toMatchObject({ offset: 3 });
    expect(moveVisually(result, { offset: 3, side: -1 }, 'left', fonts)).toEqual({ offset: 2, side: -1 });
    expect(selectionRects(result, 2, 3, fonts)).toHaveLength(3);
  });
  test('in an empty paragraph it goes where the text will', () => {
    expect(caretAt(layout([], 100, { align: 'center' }), 0, fonts).x).toBe(50);
    expect(caretAt(layout([], 100, { align: 'end' }), 0, fonts).x).toBe(100);
    expect(caretAt(layout([], 100, { indentStart: 12 }), 0, fonts)).toMatchObject({ x: 12, height: 10 });
  });
  test('is found between punctuation that moved closer', () => {
    const result = layout('日「中」、', 45, { compressPunctuation: true }), { x } = caretAt(result, 4, fonts, 1);
    expect(result.lines).toHaveLength(1);
    expect(offsetAt(result, x, 0, fonts)).toEqual({ offset: 4, side: 1 });
  });
  test('in text from right to left it goes the other way', () => {
    const result = layout('אבג');
    expect(xs(result, [0, 1, 2])).toEqual([15, 10, 5]);
    expect(caretAt(result, 3, fonts, -1)).toMatchObject({ x: 0, rtl: true });
  });
  test('between directions its side says which text it is with', () => {
    const result = layout('abאב');                          // seen as a b ב א
    expect(caretAt(result, 2, fonts, -1).x).toBe(10);
    expect(caretAt(result, 2, fonts, 1).x).toBe(20);
  });
  test('follows letter spacing and stretched spaces', () => {
    expect(xs(layout([{ text: 'abc', style: { ...style, spacing: 2 } }]), [0, 1, 2])).toEqual([0, 7, 14]);
    expect(caretAt(layout('a b ccccc', 25, { align: 'justify' }), 2, fonts).x).toBe(20);
  });
});

describe('from a place to an offset', () => {
  test('the nearer edge of a letter', () => {
    const result = layout('one two');
    expect([0, 2, 3, 6, 12, 99].map((x) => offsetAt(result, x, 5, fonts).offset)).toEqual([0, 0, 1, 1, 2, 7]);
  });
  test('above and below the text the first and the last line count', () => {
    const result = layout('one two', 20);
    expect(offsetAt(result, 0, -50, fonts).offset).toBe(0);
    expect(offsetAt(result, 0, 500, fonts).offset).toBe(4);
  });
  test('beyond the end of a broken line it stays in that line', () => {
    const result = layout('one two', 20), point = offsetAt(result, 90, 5, fonts);
    expect(caretAt(result, point.offset, fonts, point.side).line).toBe(0);
  });
  test('letters of several characters are not divided', () => {
    const result = layout('a👍🏽b');
    for (let x = 0; x <= 40; x++) expect([0, 1, 5, 6]).toContain(offsetAt(result, x, 5, fonts).offset);
  });
  test('finds every caret again, in both directions', () => {
    for (const text of ['one two three', 'abc אבג def', 'אבג abc דהו', '12 אב 34 ab']) {
      for (const rtl of [false, true]) {
        const result = layout(text, 45, { rtl });
        for (let offset = 0; offset <= text.length; offset++) {
          for (const side of [-1, 1] as const) {
            const caret = caretAt(result, offset, fonts, side), found = offsetAt(result, caret.x, caret.y + 1, fonts),
              again = caretAt(result, found.offset, fonts, found.side);
            expect([text, rtl, offset, side, again.line, again.x]).toEqual([text, rtl, offset, side, caret.line, caret.x]);
          }
        }
      }
    }
  });
});

describe('selections', () => {
  test('a short selection near the end visits just its lines, including a final empty line', () => {
    const result = layout('abc\v'.repeat(1024));
    let reads = 0;
    const lines = new Proxy(result.lines, { get(target, key) {
      if (typeof key === 'string' && /^\d+$/.test(key)) reads++;
      return Reflect.get(target, key);
    } });
    const selected = selectionRects({ ...result, lines }, 4094, 4097, fonts);
    expect(selected.map(({ y }) => y)).toEqual([10230, 10240]);
    expect(reads).toBeLessThan(50);
  });
  test('one rectangle for each line', () => {
    expect(selectionRects(layout('one two three', 40), 2, 10, fonts)).toEqual([{ x: 10, y: 0, width: 30, height: 10 },
      { x: 0, y: 10, width: 10, height: 10 }]);
  });
  test('two where the directions differ', () => {
    // 'ab אב cd' is seen as a b _ ב א _ c d; the selection from 1 to 5 has b, the space, and א … ב up to the middle.
    expect(selectionRects(layout('ab אבג cd'), 1, 4, fonts)).toEqual([{ x: 5, y: 0, width: 10, height: 10 },
      { x: 25, y: 0, width: 5, height: 10 }]);
  });
  test('over the end of the paragraph', () => {
    const [rect] = selectionRects(layout('ab'), 0, 3, fonts);
    expect(rect!.width).toBeGreaterThan(10);
    expect(selectionRects(layout([]), 0, 1, fonts)).toHaveLength(1);
  });
  test('nothing for nothing', () => expect(selectionRects(layout('abc'), 1, 1, fonts)).toEqual([]));
});

describe('moving', () => {
  const walk = (result: ParagraphLayout, from: TextPoint, direction: 'left' | 'right') => {
    const seen: number[] = [];
    for (let point: TextPoint | undefined = from; point && seen.length < 40; point = moveVisually(result, point, direction, fonts))
      seen.push(caretAt(result, point.offset, fonts, point.side).x);
    return seen;
  };
  test('goes through mixed text as it is seen', () => {
    const result = layout('ab אבג cd');
    expect(walk(result, { offset: 0, side: 1 }, 'right')).toEqual([0, 5, 10, 15, 20, 25, 30, 35, 40, 45]);
    expect(walk(result, { offset: 9, side: -1 }, 'left')).toEqual([45, 40, 35, 30, 25, 20, 15, 10, 5, 0]);
  });
  test('goes on in the next line', () => {
    const result = layout('ab cd', 15), after = moveVisually(result, { offset: 3, side: -1 }, 'right', fonts)!;
    expect(caretAt(result, after.offset, fonts, after.side)).toMatchObject({ line: 1, x: 0 });
  });
  test('ends with the paragraph',
    () => expect(moveVisually(layout('ab'), { offset: 2, side: -1 }, 'right', fonts)).toBeUndefined());
  test('letters', () => {
    const text = 'ae\u0301👨‍👩‍👧b';
    const forward = [0], back = [text.length];
    while (forward.at(-1)! < text.length) forward.push(nextLetter(text, forward.at(-1)!));
    while (back.at(-1)! > 0) back.push(previousLetter(text, back.at(-1)!));
    expect(forward).toEqual([0, 1, 3, 11, 12]);
    expect(back.reverse()).toEqual(forward);
  });
  test('words', () => {
    const text = 'One two, (three)';
    const forward = [0], back = [text.length];
    while (forward.at(-1)! < text.length) forward.push(nextWord(text, forward.at(-1)!));
    while (back.at(-1)! > 0) back.push(previousWord(text, back.at(-1)!));
    expect(forward).toEqual([0, 4, 7, 9, 10, 15, 16]);
    expect(back.reverse()).toEqual(forward);
    expect(wordAt(text, 5)).toEqual([4, 7]);
  });
});

describe('widths of content', () => {
  test('the widest word and the widest line', () => {
    expect(contentWidth({ inlines: [{ text: 'one three\vtwo', style }], mark: style }, fonts)).toEqual({ min: 25, max: 45 });
    expect(contentWidth({ inlines: [{ text: 'one three', style }], mark: style, indentStart: 10, indentEnd: 5 },
      fonts)).toEqual({ min: 40, max: 60 });
  });
  test('at the widest width the text takes as many lines as it has', () => {
    const paragraph: LayoutParagraph = { inlines: [{ text: 'some words\tand 日本語 more', style }], mark: style, indentStart: 7 };
    const { min, max } = contentWidth(paragraph, fonts);
    expect(layoutParagraph(paragraph, { fonts, width: max }).lines).toHaveLength(1);
    expect(layoutParagraph(paragraph, { fonts, width: max - 1 }).lines.length).toBeGreaterThan(1);
    expect(min).toBeLessThan(max);
  });
});
