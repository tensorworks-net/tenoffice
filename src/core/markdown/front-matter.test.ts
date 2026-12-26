import { expect, test } from 'vitest';
import { frontMatter, writeFrontMatter } from './front-matter.ts';

test('lines of YAML before a text say what it is', () => {
  const { properties, rest } = frontMatter('---\ntitle: "A \\"b\\": c"\nauthor: \'O\'\'Neil\' \ndate: 2024-05-06\nlang: en-US # comment\ntags:\n  - one\n  - "two, three"\ndescription: >\n  over\n  lines\nother: [x]\n---\n# Text');
  expect(properties).toEqual({ title: 'A "b": c', author: "O'Neil", created: '2024-05-06T00:00:00Z', language: 'en-US', keywords: 'one, two, three', description: 'over lines' });
  expect(rest).toBe('# Text');
  expect(frontMatter('---\nkeywords: [a, "b"]\n...\n').properties).toEqual({ keywords: 'a, b' });
});

test('a line across the page is none', () => {
  expect(frontMatter('---\n\ntext\n\n---\n').rest).toBe('---\n\ntext\n\n---\n');
  expect(frontMatter('---\n# Title\n---\n').rest).toContain('# Title');
});

test('what is written is read again', () => {
  const properties = { title: 'yes', author: 'A: b #c', subject: "it's", keywords: 'a, b', description: 'two\nlines', created: '2024-05-06T07:08:09Z', language: 'de-DE' };
  expect(frontMatter(`${writeFrontMatter(properties)}text`)).toEqual({ properties, rest: '\ntext' });
  expect(writeFrontMatter({ title: 'Plain words', created: '2024-05-06T00:00:00Z' })).toBe('---\ntitle: Plain words\ndate: 2024-05-06\n---\n\n');
  expect(writeFrontMatter({})).toBe('');
});

test('many lines that could be one thing or another, and no end', () => {
  for (const line of [' '.repeat(50), '- : a', 'a : b']) {
    const text = `---\na: b\n${`${line}\n`.repeat(50)}`;
    expect(frontMatter(text).rest).toBe(text);
  }
});
