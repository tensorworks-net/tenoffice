// What the numbers in MTEF stand for: templates by selector and variation, marks on characters, and characters that
// Unicode does not have, or that a font has in a place of its own.
import type { LetterStyle, MathRun } from '../model.ts';

// ---- templates ----

export type Template =
  | { readonly kind: 'fence'; readonly open: string; readonly close: string }
  | { readonly kind: 'root' | 'division' | 'dirac' | 'limit' }
  | { readonly kind: 'fraction'; readonly form?: 'skewed' | 'linear' }
  | { readonly kind: 'script'; readonly before?: boolean }
  | { readonly kind: 'bar'; readonly below?: boolean; readonly double?: boolean }
  | { readonly kind: 'arrow'; readonly sign: string; readonly below?: boolean }                 // below: what is written there comes first
  | { readonly kind: 'operator'; readonly sign?: string; readonly stacked?: boolean } // absent: it is among the parts
  | { readonly kind: 'group'; readonly sign: string; readonly below?: boolean }
  | { readonly kind: 'accent'; readonly mark: string; readonly below?: string }       // below: the sign it is there
  | { readonly kind: 'strike' | 'box'; readonly variation: number };

const FENCES = ['⟨⟩', '()', '{}', '[]', '||', '‖‖', '⌊⌋', '⌈⌉'] as const;
const fence = (pair: string, left: boolean, right: boolean): Template => ({ kind: 'fence', open: left ? pair[0]! : '', close: right ? pair[1]! : '' });
const INTEGRALS = ['∫', '∫', '∬', '∭'], CONTOURS = ['∮', '∮', '∯', '∰'];
const OPERATORS = ['∑', '∏', '∐', '⋃', '⋂'] as const;

// Version 3 has a selector for each form.
function oldTemplate(selector: number, variation: number): Template | undefined {
  if (selector <= 7) return fence(FENCES[selector]!, variation !== 2, variation !== 1);
  const operator = selector >= 29 && selector <= 38 ? OPERATORS[(selector - 29) >> 1] : undefined;
  if (operator) return { kind: 'operator', sign: operator, stacked: selector % 2 === 1 };
  switch (selector) {
    case 8: return fence('[[', true, true);
    case 9: return fence(']]', true, true);
    case 10: return fence('][', true, true);
    case 11: return fence('[)', true, true);
    case 12: return fence('(]', true, true);
    case 13: return { kind: 'root' };
    case 14: return { kind: 'fraction' };
    case 15: return { kind: 'script' };
    case 16: case 17: return { kind: 'bar', below: selector === 16, double: variation === 1 };
    case 18: case 19: case 20: return { kind: 'arrow', sign: '←→↔'[selector - 18]!, below: variation === 1 };
    case 21: return { kind: 'operator', sign: variation >= 3 ? '∮' : '∫' };
    case 22: case 23: return { kind: 'operator', sign: (variation >= 2 ? CONTOURS : INTEGRALS)[selector - 20]! };
    case 24: return { kind: 'operator', sign: variation === 2 ? '∮' : '∫', stacked: true };
    case 25: case 26: return { kind: 'operator', sign: (variation === 0 ? CONTOURS : INTEGRALS)[selector - 23]!, stacked: true };
    case 27: case 28: return { kind: 'group', sign: selector === 27 ? '⏞' : '⏟', below: selector === 28 };
    case 39: return { kind: 'limit' };
    case 40: return { kind: 'division' };
    case 41: return { kind: 'fraction', form: variation === 1 ? 'linear' : 'skewed' };
    case 42: case 43: return { kind: 'operator', stacked: selector === 43 };
    case 44: return { kind: 'script', before: true };
    case 45: return { kind: 'dirac' };
    case 46: case 47: return vector(selector === 46, variation !== 1, variation !== 0, false);
    case 48: return { kind: 'accent', mark: '\u0311' };
    default: return undefined;
  }
}

function newTemplate(selector: number, variation: number): Template | undefined {
  const has = (bit: number): boolean => (variation & bit) !== 0;
  if (selector <= 8) return fence(FENCES[selector] ?? '⟦⟧', has(1), has(2));
  const operator = OPERATORS[selector - 16];
  if (operator) return { kind: 'operator', sign: operator, stacked: has(0x40) };
  switch (selector) {
    case 9: return { kind: 'fence', open: '()[]'[variation & 3]!, close: '()[]'[(variation >> 4) & 3]! };
    case 10: return { kind: 'root' };
    case 11: return { kind: 'fraction', ...(has(2) && { form: has(4) ? 'linear' : 'skewed' }) };
    case 12: case 13: return { kind: 'bar', below: selector === 12, double: has(1) };
    case 14: return { kind: 'arrow', sign: has(1) ? '⇄' : has(2) ? '⇌' : has(0x10) && has(0x20) ? '↔' : has(0x10) ? '←' : '→', below: !has(4) };
    case 15: return { kind: 'operator', sign: (has(0xc) ? CONTOURS : INTEGRALS)[variation & 3]!, stacked: has(0x40) };
    case 21: case 22: return { kind: 'operator', stacked: selector === 22 };
    case 23: return { kind: 'limit' };
    case 24: return { kind: 'group', sign: has(1) ? '⏞' : '⏟', below: !has(1) };
    case 25: return { kind: 'group', sign: has(1) ? '⎴' : '⎵', below: !has(1) };
    case 26: return { kind: 'division' };
    case 27: case 28: case 29: return { kind: 'script', before: has(1) };
    case 30: return { kind: 'dirac' };
    case 31: return vector(has(4), has(1), has(2), has(8));
    case 32: return { kind: 'accent', mark: '\u0303' };
    case 33: return { kind: 'accent', mark: '\u0302' };
    case 34: case 35: return { kind: 'accent', mark: '\u0311' };
    case 36: return { kind: 'strike', variation };
    case 37: return { kind: 'box', variation };
    default: return undefined;
  }
}

function vector(below: boolean, left: boolean, right: boolean, harpoon: boolean): Template {
  const [mark, sign] = left && right ? ['\u20e1', '↔'] : left ? (harpoon ? ['\u20d0', '↼'] : ['\u20d6', '←']) : harpoon ? ['\u20d1', '⇀'] : ['\u20d7', '→'];
  return { kind: 'accent', mark: mark!, ...(below && { below: sign! }) };
}

export const templateOf = (version: number, selector: number, variation: number): Template | undefined =>
  (version < 5 ? oldTemplate : newTemplate)(selector, variation);

// ---- marks ----

export type Mark =
  | { readonly kind: 'accent'; readonly mark: string }
  | { readonly kind: 'prime'; readonly sign: string; readonly before?: boolean }
  | { readonly kind: 'bar'; readonly below?: boolean }
  | { readonly kind: 'strike'; readonly variation: number } // as that of templates
  | { readonly kind: 'not' }
  | { readonly kind: 'under'; readonly sign: string };

const accent = (mark: string): Mark => ({ kind: 'accent', mark }), under = (sign: string): Mark => ({ kind: 'under', sign });
export const MARKS: Readonly<Record<number, Mark>> = {
  2: accent('\u0307'), 3: accent('\u0308'), 4: accent('\u20db'), 5: { kind: 'prime', sign: '′' }, 6: { kind: 'prime', sign: '″' },
  7: { kind: 'prime', sign: '‵', before: true }, 8: accent('\u0303'), 9: accent('\u0302'), 10: { kind: 'not' }, 11: accent('\u20d7'), 12: accent('\u20d6'),
  13: accent('\u20e1'), 14: accent('\u20d1'), 15: accent('\u20d0'), 16: { kind: 'strike', variation: 1 }, 17: { kind: 'bar' }, 18: { kind: 'prime', sign: '‴' },
  19: accent('\u0311'), 20: accent('\u0306'), 21: { kind: 'strike', variation: 6 }, 22: { kind: 'strike', variation: 2 }, 23: { kind: 'strike', variation: 4 },
  24: accent('\u20dc'), 25: under('.'), 26: under('..'), 27: under('...'), 28: under('....'), 29: { kind: 'bar', below: true }, 30: under('~'), 31: under('⌢'), 32: under('⌣'),
  33: under('→'), 34: under('←'), 35: under('↔'), 36: under('⇀'), 37: under('↼'),
};

// ---- characters ----

type Look = Pick<MathRun, 'style' | 'normal'>;

// How the styles look, unless the user has changed them. Letters of mathematics are italic if nothing is said.
export const FACES: Readonly<Record<number, Look>> = { 1: { normal: true }, 2: { style: 'plain' }, 5: { style: 'plain' }, 6: { style: 'plain' }, 7: { style: 'bold' }, 8: { style: 'plain' }, 12: { normal: true } };
export const FUNCTION_FACE = 2, EXPANDING_FACE = 22;

export const lookOfFont = (bold: boolean, italic: boolean): LetterStyle => (bold ? (italic ? 'boldItalic' : 'bold') : italic ? 'italic' : 'plain');

// Characters of its own that it has for spaces, from U+EB00 on, or from U+EF00 on in version 5.
const SPACES = ['', '', '\u2009', '\u2005', '\u2004', '\u2003', '\u2003\u2003', '', '\u200a'];
const isPrivate = (code: number): boolean => code >= 0xe000 && code <= 0xf8ff;
const ANGLES: Readonly<Record<number, string>> = { 0x2329: '⟨', 0x232a: '⟩' };

// What a code stands for; nothing if only the place in the font can tell.
export function characterOf(code: number): string | undefined {
  if ((code & 0xfb00) === 0xeb00) return SPACES[code & 0xff] ?? '';
  return isPrivate(code) ? undefined : code === 9 ? '\u2003' : code < 32 ? '' : ANGLES[code] ?? String.fromCharCode(code);
}
