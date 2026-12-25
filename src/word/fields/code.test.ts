import { expect, test } from 'vitest';
import type { Inline, RichText } from '../../core/text/text.ts';
import { instructionOf } from './code.ts';

const code = (...content: object[]): RichText => ({ blocks: [{ type: 'paragraph', block: true, props: {}, mark: {}, content: content as Inline[] }] }) as unknown as RichText;
const text = (text: string, props: object = {}): object => ({ text, props });

test('a code that is only text is an instruction', () => {
  expect(instructionOf(code(text(' PAGE '), text(' \\* roman ', { bold: true })))).toEqual({ instruction: 'PAGE  \\* roman' });
});

test('a field in it stands between its marks', () => {
  const inner = [{ embed: { type: 'fieldStart', instruction: 'PAGE' }, props: {} }, text('2'), { embed: { type: 'fieldEnd' }, props: {} }];
  expect(instructionOf(code(text('IF '), ...inner, text(' > 1 "x"')))).toEqual({ instruction: 'IF \x13 PAGE \x142\x15 > 1 "x"' });
});

test('the text of a button keeps its look, for it is what is shown', () => {
  const button = code(text('GOTOBUTTON Here '), text('click', { bold: true }));
  expect(instructionOf(button)).toEqual({ instruction: 'GOTOBUTTON Here click', code: button });
  expect(instructionOf(code(text('GOTOBUTTON Here click', { bold: true })), { bold: true })).toEqual({ instruction: 'GOTOBUTTON Here click' });
  expect(instructionOf(code(text('MACROBUTTON ', { bold: true }), text('Tick click')))).toEqual({ instruction: 'MACROBUTTON Tick click' });
});
