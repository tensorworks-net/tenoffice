// Against HarfBuzz with real fonts: test/shaping.reference.ts
import { expect, test } from 'vitest';
import type { ShapedGlyph } from './lookups.ts';
import { shapeUniversal } from './universal.ts';

const glyphs = (text: string): ShapedGlyph[] => Array.from(text, (char, i) => ({ glyph: i + 1, code: char.codePointAt(0)!, cluster: i, features: undefined,
  ligature: 0, component: 0, parts: 1, advance: 0, x: 0, y: 0, attached: 0, hangs: 0 }));
const shaped = (text: string, script: string, apply: (names: readonly string[], glyphs: ShapedGlyph[]) => void = () => {}): string =>
  shapeUniversal(glyphs(text), { apply }, script).map(({ code }) => String.fromCodePoint(code)).join('');

test('a vowel of Javanese goes before its letter', () => expect(shaped('ꦤꦥꦺꦴꦤꦺ', 'java')).toBe('ꦤꦺꦥꦴꦺꦤ'));
test('and before a letter with another one below it, but not before one that is only said without a vowel', () => {
  const join = (names: readonly string[], glyphs: ShapedGlyph[]): void => {
    if (names.includes('blwf')) for (const [i, { code }] of glyphs.entries()) if (code === 0xa9c0) glyphs[i]!.ligature = 1;
  };
  expect(shaped('ꦤ꧀ꦠꦺ', 'java', join)).toBe('ꦺꦤ꧀ꦠ');
  expect(shaped('ꦤ꧀ꦠꦺ', 'java')).toBe('ꦤ꧀ꦺꦠ');
});
test('each syllable is given to the font on its own', () => {
  const seen: string[] = [];
  shaped('བོད་སྐ', 'tibt', (names, some) => { if (names.includes('abvs')) seen.push(some.map(({ code }) => String.fromCodePoint(code)).join('')); });
  expect(seen).toEqual(['བོ', 'ད', '་', 'སྐ']);
});
