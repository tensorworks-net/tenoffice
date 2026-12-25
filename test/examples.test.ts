// The documents in examples/word: files that open again as what they were, and stay that from then on.
import { expect, test } from 'vitest';
import { filled, form } from '../examples/word/form.ts';
import { invoice } from '../examples/word/invoice.ts';
import { letter } from '../examples/word/letter.ts';
import { letters } from '../examples/word/mail-merge.ts';
import { newsletter } from '../examples/word/newsletter.ts';
import { report } from '../examples/word/report.ts';
import { read, write, type WordDocument } from '../src/word/index.ts';
import { validate } from '../src/word/edit/index.ts';

// But for the ids of lists, headers and pictures, which are the numbers and names that the file has for them, and what every
// file has to say of the lines above notes.
const NAMES: ReadonlySet<string> = new Set(['id', 'list', 'headers', 'footers', 'code']);
const plain = ({ kept: _, noteSeparators: _separators, lists, listDefinitions, headers, media, ...document }: WordDocument): unknown => [
  Object.values(lists).length, Object.values(media).length,
  JSON.parse(JSON.stringify([document, Object.values(headers), Object.values(listDefinitions)], (key, value: unknown) => (NAMES.has(key) || (key === 'media' && typeof value === 'string') ? undefined : value))),
];

test.each(Object.entries({ letter, invoice, report: report(), newsletter, form, filled, letters }))('%s', async (_, document) => {
  expect(validate(document)).toEqual([]);
  const again = await read(await write(document));
  expect(plain(again)).toEqual(plain(document));
  expect(plain(await read(await write(again)))).toEqual(plain(again));
});
