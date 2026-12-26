// Who only shows a document loads nothing of what prints it, makes pictures of it or writes a PDF.
import { expect, test } from 'vitest';
import { entrySize } from '../tools/size.ts';

const OUTPUT = /^core\/paint\/(pdf|picture|print|range)|^(printed|print|write-pdf|write-picture)\.ts|core\/image\/jpeg-writer|core\/fonts\/web-subset|layout\/(print\/)?live\.ts/;

test.for(['', 'core/paint', 'word/layout', 'sheets/layout', 'slides/layout', 'word/edit', 'sheets/edit', 'slides/edit'])('%s', { timeout: 60_000 }, async (entry) => {
  expect((await entrySize(entry)).files.filter((file) => OUTPUT.test(file))).toEqual([]);
});
