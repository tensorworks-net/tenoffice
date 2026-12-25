// Shaping Khmer and Burmese. As in India, some signs are typed after the consonant and stand before it, but there is no
// main consonant to find: it is the first.
import type { SyllableShaper } from './indic.ts';
import type { ShapedGlyph } from './lookups.ts';

const COENG = 0x17d2, KHMER_RO = 0x179a, KHMER_E = 0x17c1;
const KHMER_AROUND = new Set([0x17be, 0x17bf, 0x17c0, 0x17c4, 0x17c5]);
const KHMER_FORMS = new Set(['pref', 'blwf', 'abvf', 'pstf', 'cfar']), KHMER_LATER = new Set(['blwf', 'abvf', 'pstf']);
const isKhmerLetter = (code: number): boolean => (code >= 0x1780 && code <= 0x17b3) || code === 0x25cc || code === 0xa0;

const MEDIAL_RA = 0x103c, MYANMAR_E = new Set([0x1031, 0x1084]), ASAT = 0x103a, VIRAMA = 0x1039,
  KINZI = new Set([0x1004, 0x101b, 0x105a]);
const isMyanmarLetter = (code: number): boolean => (code >= 0x1000 && code <= 0x102a) || code === 0x103f
  || (code >= 0x1040 && code <= 0x1049) || (code >= 0x1050 && code <= 0x1055)
  || (code >= 0x105a && code <= 0x105d) || code === 0x1061 || code === 0x1065 || code === 0x1066
    || (code >= 0x106e && code <= 0x1070) || (code >= 0x1075 && code <= 0x1081) || code === 0x108e
  || (code >= 0xaa60 && code <= 0xaa7f) || (code >= 0xa9e0 && code <= 0xa9ff) || code === 0x25cc || code === 0xa0;

// Vowel signs that stand on both sides of the letter.
export const splitKhmer = (code: number): readonly number[] | undefined => (KHMER_AROUND.has(code) ? [KHMER_E, code] : undefined);

export function shapeKhmer(glyphs: readonly ShapedGlyph[], { apply }: Pick<SyllableShaper, 'apply'>): ShapedGlyph[] {
  return syllables(glyphs, (i) => isKhmerLetter(glyphs[i]!.code) && glyphs[i - 1]?.code !== COENG).flatMap((syllable) => {
    const before: ShapedGlyph[] = [], rest: ShapedGlyph[] = [];
    for (let i = 0; i < syllable.length; i++) {
      const glyph = syllable[i]!, next = syllable[i + 1];
      if (i && glyph.code === COENG && next?.code === KHMER_RO) {
        glyph.features = next.features = KHMER_FORMS;
        before.push(glyph, next);
        i++;
      } else if (i && glyph.code >= KHMER_E && glyph.code <= 0x17c3) before.unshift(glyph);
      else {
        if (i) glyph.features = KHMER_LATER;
        rest.push(glyph);
      }
    }
    return finish([...before, ...rest], KHMER_ONE_BY_ONE, apply);
  });
}

export function shapeMyanmar(glyphs: readonly ShapedGlyph[], { apply }: Pick<SyllableShaper, 'apply'>): ShapedGlyph[] {
  const isKinzi = (i: number): boolean => KINZI.has(glyphs[i]?.code ?? 0) && glyphs[i + 1]?.code === ASAT
    && glyphs[i + 2]?.code === VIRAMA;
  return syllables(glyphs, (i) => isMyanmarLetter(glyphs[i]!.code) && glyphs[i - 1]?.code !== VIRAMA).flatMap((syllable) => {
    const at = glyphs.indexOf(syllable[0]!), kinzi = syllable.length > 3 && isKinzi(at) ? syllable.splice(0, 3) : [];
    for (const glyph of kinzi) glyph.features = new Set(['rphf']);
    for (const glyph of syllable) glyph.features = new Set(['pref', 'blwf', 'pstf']);
    const [base, ...later] = syllable;
    const vowels = later.filter(({ code }) => MYANMAR_E.has(code)), medials = later.filter(({ code }) => code === MEDIAL_RA);
    const rest = later.filter(({ code }) => !MYANMAR_E.has(code) && code !== MEDIAL_RA);
    return finish([...vowels, ...medials, ...(base ? [base] : []), ...kinzi, ...rest], MYANMAR_ONE_BY_ONE, apply);
  });
}

function syllables(glyphs: readonly ShapedGlyph[], starts: (index: number) => boolean): ShapedGlyph[][] {
  const found: ShapedGlyph[][] = [];
  for (const [i, glyph] of glyphs.entries()) {
    if (i && !starts(i)) found.at(-1)!.push(glyph);
    else found.push([glyph]);
  }
  return found;
}

const FINAL = ['pres', 'abvs', 'blws', 'psts'], KHMER_ONE_BY_ONE = [['pref'], ['blwf'], ['abvf'], ['pstf'], ['cfar']], MYANMAR_ONE_BY_ONE = [['rphf'], ['pref'], ['blwf'], ['pstf']];

function finish(glyphs: ShapedGlyph[], forms: readonly (readonly string[])[], apply: SyllableShaper['apply']): ShapedGlyph[] {
  for (const form of forms) apply(form, glyphs);
  apply(FINAL, glyphs);
  return glyphs;
}
