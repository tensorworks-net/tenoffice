import { expect, test } from 'vitest';
import type { RichText } from '../../core/text/text.ts';
import { readRuby } from './ruby.ts';

const code = (text: string): RichText => ({ blocks: [{ type: 'paragraph', props: {}, content: [{ text, props: {} }] }] });

test('a phonetic guide is a field that draws one text over another', () => {
  expect(readRuby(code(' EQ \\* jc2 \\* "Font:MS Mincho" \\* hps10 \\o\\ad(\\s\\up 9(small),base)'))).toMatchObject({
    type: 'ruby', size: 5, raise: 9, text: { blocks: [{ content: [{ text: 'small' }] }] }, base: { blocks: [{ content: [{ text: 'base' }] }] },
  });
});

test('thousands of options that no guide comes after', () => {
  for (const option of ['\\*a', '\\* "a" ', '\\*']) expect(readRuby(code(` EQ ${option.repeat(5000)}`))).toBeUndefined();
});
