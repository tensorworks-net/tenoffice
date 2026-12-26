import { expect, test } from 'vitest';
import { shape, textBox } from '../../core/drawing/edit/index.ts';
import type { Drawing, Shape } from '../../core/drawing/model.ts';
import { painters } from '../../core/drawing/paint/testing.ts';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import * as inEquations from '../../core/math/in-text.ts';
import { toLinear } from '../../core/math/linear/write.ts';
import { equationIn } from '../../core/math/omml.ts';
import { caret, type TextSelection } from '../../core/text/edit/index.ts';
import { plainText, richText } from '../../core/text/text.ts';
import { createPresentation } from '../create.ts';
import { read, write } from '../files.ts';
import type { SlideEnvironment } from '../layout/index.ts';
import type { Presentation } from '../model.ts';
import { caretOf, selectedRects } from './moving.ts';
import { isText, onText } from './selection.ts';
import { Person } from './testing.ts';
import { toggleText } from '../edit/text.ts';

const environment: SlideEnvironment = { fonts: fixedFonts(), ...painters, equations: inEquations.setEquations, inEquations };
const TEXT = ['slides', 0, 'shapes', 0, 'text'], BOX = { x: 100, y: 100, width: 400, height: 80 };

async function begin(...shapes: readonly object[]): Promise<Person & { readonly said: () => string }> {
  const empty = createPresentation(), document = { ...empty, slides: [{ ...empty.slides[0]!, shapes: shapes.map((shape, i) => ({ id: `${i + 1}`, ...shape }) as Drawing) }] };
  const me = new Person(document, environment);
  await Promise.all([me.desk.equations.load(), me.desk.loadClipboard()]);
  return Object.assign(me, { said: () => textOf(me.document) });
}
const textOf = ({ slides: [slide] }: Presentation, at = 0): string => plainText((slide!.shapes[at] as Shape).text!, (embed) => `[${toLinear(equationIn(embed as unknown as { omml: string }))}]`);
const caretIn = (me: Person) => caretOf(me.desk.view(me.document)!, me.selection as TextSelection);

test('Alt and = begins an equation where one writes, which is typed, left and gone into again', async () => {
  const me = await begin({ ...textBox(BOX), text: richText('So ') });
  me.editor.selection = caret(TEXT, 3);
  expect(me.key('=', { altKey: true })).toBe(true);
  expect(caretIn(me)).toBeDefined();
  me.type('x=(a+b)/2 ');
  expect(me.said()).toBe('So [x=(a+b)/2]');
  me.press({ does: 'move', to: 'right', extend: false });
  me.type('!');
  expect([me.said(), isText(me.selection) && me.selection.focus.offset]).toEqual(['So [x=(a+b)/2]!', 5]);
  me.press({ does: 'move', to: 'left', extend: false }, );
  me.press({ does: 'move', to: 'left', extend: false });
  me.type('c');
  expect(me.said()).toBe('So [x=(a+b)/2 c]!');
});

test('with nothing selected it gets a text box in the middle of the slide, and with a shape that', async () => {
  const me = await begin(shape('ellipse', BOX));
  me.editor.selection = { drawings: [{ path: TEXT.slice(0, -1) }] };
  me.key('=', { altKey: true });
  me.type('E=mc^2 ');
  expect(me.said()).toBe('[E=mc^2]');
  me.press({ does: 'escape' });
  me.press({ does: 'escape' });
  me.press({ does: 'escape' });
  expect(me.selection).toEqual({ drawings: [] });
  me.done(me.commands.newEquation(me.document, me.selection));
  me.type('1/2 ');
  const { shapes } = me.document.slides[0]!, { frame, text } = shapes[1] as Shape;
  expect([shapes.length, textOf(me.document, 1), text!.blocks[0]]).toMatchObject([2, '[1/2]', { content: [{ embed: { display: true } }] }]);
  expect([frame!.x, frame!.width > 5 && frame!.width < 60, frame!.height > 15 && frame!.height < 60]).toEqual([432, true, true]); // no larger than what is in it
});

test('a click goes into it, and a drag selects a part, which is copied and typed over', async () => {
  const me = await begin({ ...textBox(BOX), text: richText('') });
  me.editor.selection = caret(TEXT, 0);
  me.key('=', { altKey: true });
  me.type('abcd');
  const { from: [right, top], to: [, bottom] } = caretIn(me)!, y = (top + bottom) / 2;
  me.press({ does: 'move', to: 'home', extend: false });
  const [left] = caretIn(me)!.from;
  me.press({ does: 'escape' });
  expect(selectedRects(me.desk.view(me.document)!, me.selection as TextSelection)).toHaveLength(1);
  me.click([left + (right - left) / 4 + 1, y]);
  expect((me.selection as TextSelection).equation?.focus).toEqual({ row: [0], offset: 1 });
  me.drag([[left + (right - left) / 4, y], [left + (right - left) / 2, y], [left + (right - left) * 0.75, y]]);
  expect(await me.copy()).toEqual({ 'text/plain': 'bc' });
  me.type('x');
  expect(me.said()).toBe('[axd]');
  await me.paste({ 'text/plain': '√2' });
  expect(me.said()).toBe('[ax√2 d]');
  while (me.editor.canUndo) me.editor.undo();
  expect(me.said()).toBe('');
});

test('a button for text is for all of the equation; what somebody else does to it leaves the caret there', async () => {
  const me = await begin({ ...textBox(BOX), text: richText('ab') });
  me.editor.selection = caret(TEXT, 1);
  me.key('=', { altKey: true });
  me.type('xy');
  me.done(onText((document, selection, context) => toggleText(document, selection, { bold: true }, context))(me.document, me.selection));
  me.other(() => ({ ops: [{ path: TEXT, delta: [{ insert: 'more ' }] }] }));
  me.type('z');
  expect([me.said(), (me.selection as TextSelection).equation?.focus.offset]).toEqual(['more a[xyz]b', 3]);
  me.other(() => ({ ops: [{ path: TEXT, delta: [{ delete: 8 }] }] }));
  me.type('!');
  expect(me.said()).toBe('!');
});

test.each(['pptx', 'odp', 'ppt'])('it is in the files: %s', async (format) => {
  const me = await begin({ ...textBox(BOX), text: richText('') });
  me.editor.selection = caret(TEXT, 0);
  me.key('=', { altKey: true });
  me.type('x=1/2 ');
  const back = await read(await write(me.document, format as Parameters<typeof write>[1]));
  expect(textOf(back)).toBe('[x=1/2]');
});
