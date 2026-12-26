import { expect, test } from 'vitest';
import { applyAll, type Op, type Path } from '../../document/op.ts';
import { fixedFonts } from '../../fonts/fixed-fonts.ts';
import { IDENTITY, solid } from '../../paint/scene.ts';
import { caret, isCaret, select, type TextEdit, type TextSelection } from '../../text/edit/selection.ts';
import type { Input, Press } from '../../text/edit/input/index.ts';
import { layoutParagraph, type LayoutInline, type TextStyle } from '../../text/layout.ts';
import { embedded, paragraph, plainText, richText, run, type Embed, type RichText } from '../../text/text.ts';
import { equationSelection, setEquations, writtenIn, type PlacedText } from '../in-text.ts';
import { toLinear } from '../linear/write.ts';
import { fromLinear } from '../linear/read.ts';
import { equationIn, equationText } from '../omml.ts';
import { insertEquation } from './insert.ts';
import * as writing from './writing.ts';

const fonts = fixedFonts(), style = { size: 20, font: { latin: 'Test' }, fill: solid([0, 0, 0, 1]) } as unknown as TextStyle;
const math = (text: string) => ({ type: 'math', omml: equationText({ lines: [fromLinear(text)] }) });

// A text of one paragraph with somebody in it, as an application has it.
function sit(content: RichText, start: TextSelection) {
  let document = { text: content }, selection = start;
  const done = (edit: TextEdit | undefined): boolean => {
    if (!edit) return false;
    document = applyAll(document, edit.ops as Op[]);
    ({ selection } = edit);
    return true;
  };
  const placing = (): PlacedText => {
    const [block] = document.text.blocks, inlines = (block as { content: readonly { text?: string; embed?: Embed }[] }).content.map(({ text, embed }): LayoutInline => (embed ? { embed, shows: 'x', style } as unknown as LayoutInline : { text: text!, style }));
    return { start: 0, matrix: IDENTITY, layout: layoutParagraph({ inlines: setEquations(inlines, { fonts }).inlines, mark: style }, { width: 1000, fonts }) };
  };
  return {
    placing, done,
    type: (text: string) => { for (const letter of text) done(writing.type(document, selection, { from: 0, to: 0, text: letter, select: [0, 0] })); },
    typing: (from: number, to: number, text: string) => done(writing.type(document, selection, { from, to, text, select: [0, 0] })),
    input: (input: Input) => done(writing.input(document, selection, input)),
    press: (...presses: readonly Press[]) => presses.map((press) => done(writing.press(document, selection, press, placing))).at(-1)!,
    go: (...keys: readonly ('left' | 'right' | 'up' | 'down' | 'home' | 'end')[]) => keys.map((to) => done(writing.press(document, selection, { does: 'move', to, extend: false }, placing))).at(-1)!,
    said: () => plainText(document.text, (embed) => `[${toLinear(equationIn(embed as unknown as { omml: string }))}]`),
    at: () => (selection.equation ? `${selection.equation.focus.row.join('.')}:${selection.equation.focus.offset}` : `${selection.anchor.offset}-${selection.focus.offset}`),
    get document() { return document; }, get selection() { return selection; }, set selection(next) { selection = next; },
  };
}
const PATH: Path = ['text'];
const within = (text: string, before = 'ab') => { const start = richText([paragraph([run(before), embedded(math(text)), run('cd')])]), desk = sit(start, caret(PATH, 0)); desk.selection = writing.enter(desk.document, [...PATH, before.length])!; return desk; };

test('a new equation is written in as one types it, and left with the arrow', () => {
  const desk = sit(richText('ab'), caret(PATH, 1));
  desk.done(insertEquation(desk.document, desk.selection));
  desk.type('x^2 +1/2 ');
  expect(desk.said()).toBe('a[x^2+1/2]b');
  expect([desk.go('right'), desk.selection]).toEqual([true, caret(PATH, 2)]);
  const other = sit(richText('so a+b.'), select(PATH, 3, 6));
  other.done(insertEquation(other.document, other.selection));
  other.type('+c');
  expect(other.said()).toBe('so [a+b+c].');
});

test('the arrows lead in, through the parts and out, and on with the text up and down', () => {
  const desk = within('a/b');
  expect(writing.entered(desk.document, caret(PATH, 2), caret(PATH, 3))).toEqual(desk.selection);
  expect(writing.entered(desk.document, caret(PATH, 3), caret(PATH, 2))?.equation?.focus).toEqual({ row: [0], offset: 1 });
  expect(writing.entered(desk.document, caret(PATH, 0), caret(PATH, 1))).toBeUndefined();
  desk.go('right');
  expect(desk.at()).toBe('0.0.0:0');
  desk.go('down');
  expect(desk.at()).toBe('0.0.1:0');
  expect(desk.go('down')).toBe(false);
  desk.go('end');
  expect(desk.at()).toBe('0:1');
  expect(desk.go('end')).toBe(false);
  desk.press({ does: 'move', to: 'home', extend: false }, { does: 'tab', back: false }, { does: 'tab', back: false });
  expect(desk.at()).toBe('0.0.1:0');
  desk.press({ does: 'tab', back: false }, { does: 'tab', back: false });
  expect(desk.selection).toEqual(caret(PATH, 3));
});

test('with Shift part of it is selected, and beyond its end all', () => {
  const desk = within('abc'), right: Press = { does: 'move', to: 'right', extend: true };
  desk.press(right, right);
  expect(writing.copy(desk.document, desk.selection)).toEqual({ 'text/plain': 'ab' });
  expect(writtenIn(desk.selection, desk.placing())?.rects).toHaveLength(1);
  desk.press(right, right);
  expect(desk.selection).toEqual(select(PATH, 2, 3));
  const back = within('abc');
  back.press({ does: 'move', to: 'left', extend: true });
  expect(back.selection).toEqual(select(PATH, 3, 2));
  back.selection = writing.enter(back.document, [...PATH, 2])!;
  back.press(right, { does: 'move', to: 'right', extend: false });
  expect(back.at()).toBe('0:1');
});

test('what is deleted: letters, a part first as a whole, and at last the equation', () => {
  const desk = within('a/b+c'), back: Input = { does: 'delete', unit: 'letter', direction: -1 };
  desk.go('end');
  desk.input(back);
  desk.input(back);
  desk.input(back);
  expect([desk.said(), desk.at()]).toEqual(['ab[a/b]cd', '0:0']);
  desk.input(back);
  expect(desk.said()).toBe('ab[]cd');
  desk.input(back);
  expect([desk.said(), desk.selection]).toEqual(['abcd', caret(PATH, 2)]);
  const start = within('x+y');
  start.input(back);
  expect(start.selection).toEqual(select(PATH, 2, 3));
  const line = within('x+y');
  line.input({ does: 'delete', unit: 'line', direction: 1 });
  expect(line.said()).toBe('ab[]cd');
});

test('a keyboard that corrects itself sees the letters around the caret', () => {
  const desk = within('xyz+1/2');
  desk.press({ does: 'move', to: 'right', extend: false }, { does: 'move', to: 'right', extend: false }, { does: 'move', to: 'right', extend: false });
  expect(writing.field(desk.document, desk.selection)).toEqual({ text: 'xyz+\ufffc', from: 3, to: 3 });
  desk.typing(-2, 0, 'ec');
  expect(desk.said()).toBe('ab[xec+1/2]cd');
});

test('bold and italic are those of letters in formulas', () => {
  const desk = within('xy'), styleOf = () => /<m:sty m:val="(\w+)"/.exec((desk.document.text.blocks[0] as unknown as { content: { embed?: { omml: string } }[] }).content[1]!.embed!.omml)?.[1];
  desk.press({ does: 'all' });
  desk.input({ does: 'toggle', what: 'bold' });
  expect(styleOf()).toBe('bi');
  desk.input({ does: 'toggle', what: 'italic' });
  expect(styleOf()).toBe('b');
  desk.input({ does: 'toggle', what: 'bold' });
  expect(styleOf()).toBe('p');
  desk.input({ does: 'toggle', what: 'italic' });
  expect(styleOf()).toBeUndefined();
  expect(desk.input({ does: 'align', to: 'center' })).toBe(false);
});

test('a click goes to a place in it, a second takes the part, a third all; dragged out of it, all of it is selected', () => {
  const desk = within('a/b+c'), all = equationSelection(desk.placing().layout, 2, { anchor: { row: [0], offset: 0 }, focus: { row: [0], offset: 3 } })[0]!;
  const click = (x: number, y: number, clicks = 1, from?: TextSelection, offset = 2) => writing.point(desk.document, { path: PATH, offset }, [x, y], clicks, desk.placing, from);
  const inside = click(all.x + 3, all.y + 2)!;
  expect(inside.equation?.focus.row).toEqual([0, 0, 0]);
  expect(click(all.x + 3, all.y + 2, 2)?.equation).toEqual({ anchor: { row: [0, 0, 0], offset: 0 }, focus: { row: [0, 0, 0], offset: 1 } });
  expect(click(all.x + 3, all.y + 2, 3)?.equation?.focus).toEqual({ row: [0], offset: 3 });
  expect(click(1, all.y + 2, 1, undefined, 0)).toBeUndefined();
  expect(click(all.x + all.width - 1, all.y + all.height / 2, 1, inside)?.equation).toMatchObject({ anchor: inside.equation!.anchor, focus: { row: [0], offset: 3 } });
  expect(click(all.x + all.width + 15, all.y + 5, 1, inside, 4)).toEqual(select(PATH, 2, 4));
  expect(click(1, all.y + 5, 1, inside, 0)).toEqual(select(PATH, 3, 0));
});

test('what others have changed meanwhile, or taken away', () => {
  const desk = within('a/b');
  desk.go('right', 'right');
  desk.done({ ops: [{ path: [...PATH, 2, 'omml'], set: math('a').omml }], selection: desk.selection });
  desk.type('x');
  expect(desk.said()).toBe('ab[ax]cd');
  const collapsed = { ...caret(PATH, 2), equation: desk.selection.equation! };
  expect([writing.within(desk.document, collapsed), writtenIn(collapsed, desk.placing()), isCaret(collapsed)]).toEqual([undefined, undefined, true]);
  expect(writing.within(desk.document, { ...select(PATH, 0, 1), equation: desk.selection.equation! })).toBeUndefined();
});

test('text is pasted as what it says', () => {
  const desk = within('a+b');
  desk.go('end');
  desk.done(writing.paste(desk.document, desk.selection, ' +√x\n'));
  expect(desk.said()).toBe('ab[a+b+√x]cd');
});
