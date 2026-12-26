// A long document for the tests in browsers: a chapter to a page, and a table in every tenth.
import { createDocument, heading, paragraph, table, type WordDocument } from '../src/word/index.ts';

const TEXT = 'The quick brown fox jumps over the lazy dog, and nobody minds as long as the lines are filled. ';

export const book = (chapters: number): WordDocument => createDocument(Array.from({ length: chapters }, (_, i) => [
  heading(1, `Chapter ${i + 1}`),
  ...Array.from({ length: 11 }, (_, j) => paragraph(`${i + 1}.${j + 1} ${TEXT.repeat(3 + ((i + j) % 3))}`)),
  ...(i % 10 ? [] : [table([['Name', 'Number'], ['Fox', String(i)]])]),
]).flat());
