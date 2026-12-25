import { expect, test } from 'vitest';
import { plainText } from '../core/text/text.ts';
import { createDocument, read, write, WORD_FORMATS, type WordFormat } from './index.ts';

const document = createDocument('Hello');
const READ_ONLY: ReadonlySet<WordFormat> = new Set(['xml-word2003', 'html', 'mht']);
const written = WORD_FORMATS.filter((format) => !READ_ONLY.has(format));

test.each(written)('what is written as %s is known by its content', async (format: WordFormat) => {
  expect(plainText((await read(await write(document, format))).body).trimEnd()).toBe('Hello');
});

test('files that hold no text document are refused, and so are formats that are only read', async () => {
  await expect(read(new TextEncoder().encode('%PDF-1.7'))).rejects.toThrow(/no text document/);
  await expect(write(document, 'xml-word2003')).rejects.toThrow(/cannot be written/);
});
