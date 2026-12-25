// The signs that UnicodeMath builds structures with (Unicode Technical Note 28), for its writer and its reader.
import type { Phantom } from '../model.ts';

export const OVER = '/', ATOP = '¦', SKEWED = '⁄', LINEAR = '∕';
export const BELOW = '┬', ABOVE = '┴', OF = '▒';
export const BEGIN = '〖', END = '〗';       // brackets that are not seen
export const LEFT = '├', RIGHT = '┤';       // before a bracket that would be read otherwise, or in the place of one
export const SEPARATOR = '│';
export const MATRIX = '■', ARRAY = '█', CASES = 'Ⓒ';
export const APPLY = '\u2061';
export const BOX = '□', BORDER = '▭', OVERBAR = '¯', UNDERBAR = '▁';

// Kinds of fractions by their sign.
export const FRACTIONS = { [OVER]: 'bar', [ATOP]: 'noBar', [SKEWED]: 'skewed', [LINEAR]: 'linear' } as const;

type PhantomFlags = Pick<Phantom, 'show' | 'zeroWidth' | 'zeroAscent' | 'zeroDescent' | 'transparent'>;
export const PHANTOMS: Readonly<Record<string, PhantomFlags>> = {
  '⟡': { show: false }, '⬄': { show: false, zeroAscent: true, zeroDescent: true }, '⇳': { show: false, zeroWidth: true },
  '⬍': { zeroAscent: true, zeroDescent: true }, '⬆': { zeroAscent: true }, '⬇': { zeroDescent: true }, '⬌': { zeroWidth: true },
};

// The number in front of what a frame is around: which of its sides are missing, and which lines go through it.
export const BORDER_FLAGS = ['hideTop', 'hideBottom', 'hideLeft', 'hideRight', 'strikeHorizontal', 'strikeVertical', 'strikeDown', 'strikeUp'] as const;

// Names that are functions, written upright.
export const FUNCTIONS: ReadonlySet<string> = new Set(('sin cos tan cot sec csc sinh cosh tanh coth sech csch arcsin arccos arctan arccot arcsec arccsc asin acos atan '
  + 'arsinh arcosh artanh asinh acosh atanh log ln lg exp arg det dim gcd hom ker deg Pr max min sup inf lim limsup liminf mod sgn tr rank span').split(' '));
// Those that have what is below them under them.
export const WITH_LIMITS: ReadonlySet<string> = new Set('det gcd Pr max min sup inf lim limsup liminf'.split(' '));

// All that is no plain character in UnicodeMath: as itself it has a \ before it.
export const SPECIAL = /[/¦⁄∕^_┬┴▒〖〗├┤│■█Ⓒ□▭¯▁√∛∜⏞⏟⏜⏝⎴⎵⟡⬄⇳⬍⬆⬇⬌"\\\u2061]/u;

// Names for the signs above, as Word has them.
export const SIGN_NAMES: Readonly<Record<string, string>> = {
  over: OVER, atop: ATOP, sdivide: SKEWED, ldivide: LINEAR, below: BELOW, above: ABOVE, of: OF, naryand: OF, begin: BEGIN, end: END, left: LEFT, right: RIGHT, vbar: SEPARATOR,
  matrix: MATRIX, eqarray: ARRAY, cases: CASES, funcapply: APPLY, box: BOX, rect: BORDER, overbar: OVERBAR, underbar: UNDERBAR, sqrt: '√', cbrt: '∛', qdrt: '∜', root: '√',
  overbrace: '⏞', underbrace: '⏟', overparen: '⏜', underparen: '⏝', overbracket: '⎴', underbracket: '⎵', phantom: '⟡', hphantom: '⬄', vphantom: '⇳', smash: '⬍', asmash: '⬆',
  dsmash: '⬇', hsmash: '⬌', pmatrix: '⒨', bmatrix: 'ⓢ', vmatrix: '⒱', Vmatrix: '⒩', Bmatrix: 'Ⓢ',
  quad: '\u2003', emsp: '\u2003', ensp: '\u2002', thicksp: '\u2005', medsp: '\u205f', thinsp: '\u2009', hairsp: '\u200a', vthicksp: '\u2004', zwsp: '\u200b', nbsp: '\u00a0',
};

// Matrices with brackets around them, in one sign.
export const MATRICES: Readonly<Record<string, readonly [open: string, close: string]>> = { '⒨': ['(', ')'], 'ⓢ': ['[', ']'], '⒱': ['|', '|'], '⒩': ['‖', '‖'], 'Ⓢ': ['{', '}'] };

// Signs over and under what follows them.
export const GROUPS: Readonly<Record<string, 'top' | 'bottom'>> = { '⏞': 'top', '⏜': 'top', '⎴': 'top', '⏟': 'bottom', '⏝': 'bottom', '⎵': 'bottom' };
