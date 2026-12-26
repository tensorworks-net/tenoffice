// Whoever edits alone loads nothing that is only for several, also if the page has that as well, for when somebody shares a document.
import { expect, test } from 'vitest';
import { entrySize } from '../tools/size.ts';

const EDITORS: Readonly<Record<string, readonly [alone: string, shared: string]>> = {
  'core/edit': ['editAlone', 'Editor'], 'word/edit': ['editDocumentAlone', 'editDocument'],
  'sheets/edit': ['editWorkbookAlone', 'editWorkbook'], 'slides/edit': ['editPresentationAlone', 'editPresentation'],
};

test.for(Object.entries(EDITORS))('%s', { timeout: 60_000 }, async ([entry, [alone, shared]]) => {
  const { files, later } = await entrySize(entry, alone, shared);
  expect(files.filter((file) => /core\/edit\/(replica|history|sequence|check|editor|shapes\/)|(word|sheets|slides)\/edit\/(fits|shared|canonical|editor)/.test(file))).toEqual([]);
  expect(later).toBeGreaterThan(15_000);
});
