// Shaping scripts whose syllables need no more than two things: features that make forms of the letters below and beside
// each other, and vowels that are typed after the letter and stand before it. Tibetan, Javanese and their relatives.
import { entryOf } from '../entries.ts';
import type { SyllableShaper } from './indic.ts';
import type { ShapedGlyph } from './lookups.ts';
import { SYLLABLE_FORMS } from './scripts.ts';

interface Rules { readonly starts: readonly (readonly [first: number, last: number])[]; readonly joiner?: number; readonly before: ReadonlySet<number> }

// The letters that begin a syllable, unless a sign that joins letters comes before them; the vowels that go to its start.
const RULES: Readonly<Record<string, Rules>> = {
  tibt: { starts: [[0xf00, 0xf17], [0xf1a, 0xf34], [0xf40, 0xf6c], [0xf88, 0xf8c]], before: new Set() },
  java: { starts: [[0xa984, 0xa9b2], [0xa9c1, 0xa9df]], joiner: 0xa9c0, before: new Set([0xa9ba, 0xa9bb]) },
  bali: { starts: [[0x1b05, 0x1b33], [0x1b45, 0x1b7c]], joiner: 0x1b44, before: new Set([0x1b3e, 0x1b3f]) },
  sund: { starts: [[0x1b83, 0x1ba0], [0x1bae, 0x1bbf]], joiner: 0x1bab, before: new Set([0x1ba6]) },
  cham: { starts: [[0xaa00, 0xaa28], [0xaa40, 0xaa5f]], before: new Set([0xaa2f, 0xaa30, 0xaa34]) },
  bugi: { starts: [[0x1a00, 0x1a16]], before: new Set([0x1a19]) },
};

// Vowels that stand on both sides.
const AROUND: Readonly<Record<number, readonly number[]>> = { 0x1b40: [0x1b3e, 0x1b35], 0x1b41: [0x1b3f, 0x1b35] };
export const splitVowel = (code: number): readonly number[] | undefined => AROUND[code];

const BASIC = ['nukt', 'akhn', 'rphf', 'pref', 'rkrf', 'abvf', 'blwf', 'half', 'pstf', 'vatu', 'cjct'], FINAL = ['abvs', 'blws', 'haln', 'pres', 'psts'];

export function shapeUniversal(glyphs: readonly ShapedGlyph[], { apply }: Pick<SyllableShaper, 'apply'>, script: string): ShapedGlyph[] {
  const { starts, joiner, before } = entryOf(RULES, script)!, syllables: ShapedGlyph[][] = [];
  for (const [i, glyph] of glyphs.entries()) {
    const isStart = !i || (starts.some(([first, last]) => glyph.code >= first && glyph.code <= last) && glyphs[i - 1]!.code !== joiner);
    if (isStart) syllables.push([glyph]);
    else syllables.at(-1)!.push(glyph);
  }
  return syllables.flatMap((syllable) => {
    for (const glyph of syllable) glyph.features = SYLLABLE_FORMS;
    apply(BASIC, syllable);
    // A letter that has not gone below the one before it stays in the line, and the vowel stands before that one alone.
    for (let i = 1, to = 0; i < syllable.length; i++) {
      const glyph = syllable[i]!;
      if (glyph.code === joiner && !glyph.ligature) to = i + 1;
      else if (before.has(glyph.code) && to < i) { syllable.splice(i, 1); syllable.splice(to, 0, glyph); }
    }
    apply(FINAL, syllable);
    return syllable;
  });
}
