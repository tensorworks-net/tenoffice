import { expect, test } from 'vitest';
import { IN_DEPTH } from '../animate/depth.ts';
import { createPresentation } from '../create.ts';
import { loadPainters, needsPainters } from './painters.ts';

const deck = (type: string) => createPresentation({ slides: [{ title: 'One' }, { title: 'Two', transition: { type } }] });

test('transitions in depth are loaded for decks that have some', async () => {
  const plain = await loadPainters(deck('push'));
  expect(plain.passages).toBeUndefined();
  expect(needsPainters(deck('push'), plain)).toBe(false);
  expect(needsPainters(deck('prism'), plain)).toBe(true);
  for (const type of Object.keys(IN_DEPTH)) expect((await loadPainters(deck(type))).passages, type).toBe(IN_DEPTH);
  expect(needsPainters(deck('prism'), await loadPainters(deck('prism')))).toBe(false);
});
