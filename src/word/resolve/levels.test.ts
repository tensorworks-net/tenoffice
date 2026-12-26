import { expect, it } from 'vitest';
import { createDocument } from '../create.ts';
import type { ListLevel, WordDocument } from '../model.ts';
import { withPlainLevels } from './levels.ts';

const document: WordDocument = { ...createDocument(), styles: { ...createDocument().styles, Bullets: { type: 'character', name: 'Bullets', character: { size: 9, font: { latin: 'StarSymbol', other: 'StarSymbol' } } } } };
const level: ListLevel = { format: 'bullet', text: '•', character: { style: 'Bullets', font: { latin: 'Tahoma' } } };

it('has levels say themselves what their character style says', () => {
  const { listDefinitions, lists } = withPlainLevels({ ...document, listDefinitions: { 1: { levels: [level] } }, lists: { 1: { definition: '1', overrides: { 0: { start: 3, level } } } } });
  const character = { size: 9, font: { latin: 'Tahoma', other: 'StarSymbol' } };
  expect(listDefinitions[1]!.levels[0]).toEqual({ ...level, character });
  expect(lists[1]!.overrides![0]).toEqual({ start: 3, level: { ...level, character } });
});
it('leaves a document alone whose levels have no style', () => {
  const plain = { ...document, listDefinitions: { 1: { levels: [{ format: 'bullet', text: '•' }] } }, lists: { 1: { definition: '1' } } };
  expect(withPlainLevels(plain)).toBe(plain);
});
