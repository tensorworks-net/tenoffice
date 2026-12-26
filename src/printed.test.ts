import { expect, test } from 'vitest';
import { fixedFonts } from './core/fonts/fixed-fonts.ts';
import type { WebFonts } from './core/fonts/web.ts';
import { pagesToPrint, printed } from './printed.ts';
import { createDocument } from './word/index.ts';

test('fonts of a server are loaded until nothing more is needed, also what somebody else has waited for', async () => {
  const turns = [fixedFonts(), fixedFonts(), fixedFonts()], hyphenate = (): readonly number[] => [], seen: unknown[] = [];
  let at = 0;
  // The first time something has come, the second time only for another one, and then nothing.
  const web = { get fonts() { return turns[at]!; }, hyphenate, load: async () => { const turn = at; at = Math.min(2, at + 1); return turn === 0; } } as unknown as WebFonts;
  const document = createDocument('Hello'), { pages, fonts } = await printed(document, { fonts: web }, async (options) => { seen.push(options.fonts, options.hyphenate); return pagesToPrint(document, options); });
  expect(seen).toEqual([turns[0], hyphenate, turns[1], hyphenate, turns[2], hyphenate]);
  expect([pages.length, fonts === turns[2]]).toEqual([1, true]);
});
