import { expect, test } from 'vitest';
import { hasBoxes, withBoxes } from './boxes.ts';
import { parseHtml } from './parse.ts';
import { writeHtml } from './write.ts';

const boxed = (source: string): string | undefined => (hasBoxes(source) ? /<body>([^]*)<\/body>/.exec(writeHtml(withBoxes(parseHtml(source))))![1] : undefined);

test('a box of a form is before the text and a blank', () => {
  expect(boxed('<ul><li><label><input type=checkbox checked>a</label></ul>')).toBe('<ul><li><label><input type="checkbox" checked> a</label></li></ul>');
});

test('Google Docs says it for those who do not see the picture', () => {
  expect(boxed('<ul><li role="checkbox" aria-checked="true"><img aria-roledescription="checkbox" src="x"><p>a</p></ul>')).toContain('<input type="checkbox" checked> <p>a</p>');
});

test('Notion writes signs, which only count there', () => {
  expect(boxed('<!-- notionvc: 1 --><ul><li>[ ] a<li>[x] b</ul>')).toMatch(/<input type="checkbox"> a<\/li>.*<input type="checkbox" checked> b<\/li>/);
  expect(boxed('<ul><li>[x] b</ul>')).toBeUndefined();
});

test('items without a box stay as they are', () => {
  expect(boxed('<!-- checkbox --><ul><li>a</ul>')).toBe('<ul><li>a</li></ul>');
});
