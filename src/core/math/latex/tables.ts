// What commands of LaTeX (with amsmath) stand for, for its writer and its reader. Those that are the name of a character are
// in linear/symbols.ts.
import type { LetterScript, LetterStyle } from '../model.ts';

export const LETTERS: Readonly<Record<string, { readonly style?: LetterStyle; readonly script?: LetterScript }>> = {
  mathrm: { style: 'plain' }, mathbf: { style: 'bold' }, mathit: { style: 'italic' }, boldsymbol: { style: 'boldItalic' }, bm: { style: 'boldItalic' }, mathbb: { style: 'plain', script: 'doubleStruck' },
  mathcal: { style: 'plain', script: 'script' }, mathscr: { style: 'plain', script: 'script' }, mathfrak: { style: 'plain', script: 'fraktur' }, mathsf: { style: 'plain', script: 'sansSerif' },
  mathtt: { style: 'plain', script: 'monospace' }, mathnormal: { style: 'italic' }, mathbfit: { style: 'boldItalic' }, mathbfcal: { style: 'bold', script: 'script' },
  mathbffrak: { style: 'bold', script: 'fraktur' }, mathbfsf: { style: 'bold', script: 'sansSerif' }, mathsfit: { style: 'italic', script: 'sansSerif' }, mathbfsfit: { style: 'boldItalic', script: 'sansSerif' },
};

// Spaces, the first of each width being the one that is written.
export const SPACE_COMMANDS: readonly (readonly [command: string, character: string])[] = [
  [',', '\u2009'], [':', '\u205f'], [';', '\u2005'], ['quad', '\u2003'], ['qquad', '\u2003\u2003'], [' ', '\u00a0'], ['enspace', '\u2002'], ['thinspace', '\u2009'], ['medspace', '\u205f'],
  ['thickspace', '\u2005'], ['>', '\u205f'], ['!', ''], ['negthinspace', ''], ['negmedspace', ''], ['negthickspace', ''], ['hfill', ''], ['allowbreak', ''], ['nobreakspace', '\u00a0'],
];

export const ENVIRONMENTS: Readonly<Record<string, { readonly open?: string; readonly close?: string }>> = {
  matrix: {}, smallmatrix: {}, array: {}, pmatrix: { open: '(', close: ')' }, bmatrix: { open: '[', close: ']' }, Bmatrix: { open: '{', close: '}' }, vmatrix: { open: '|', close: '|' },
  Vmatrix: { open: '‖', close: '‖' }, cases: { open: '{', close: '' }, dcases: { open: '{', close: '' }, rcases: { open: '', close: '}' },
};
// Equations under each other: `&` in them line up.
export const ALIGNED = /^(aligned|align|alignedat|alignat|split|gathered|gather|eqnarray|multline|flalign)\*?$/;

// Functions that take a name of their own; others are \operatorname.
export const FUNCTION_COMMANDS: ReadonlySet<string> = new Set(('arccos arcsin arctan arg cos cosh cot coth csc deg det dim exp gcd hom inf ker lg lim liminf limsup ln log max min Pr sec '
  + 'sin sinh sup tan tanh').split(' '));

// Over and under all of what they are of.
export const OVER_AND_UNDER: Readonly<Record<string, { readonly mark: string; readonly position: 'top' | 'bottom' }>> = {
  overbrace: { mark: '⏞', position: 'top' }, underbrace: { mark: '⏟', position: 'bottom' }, overparen: { mark: '⏜', position: 'top' }, underparen: { mark: '⏝', position: 'bottom' },
  overbracket: { mark: '⎴', position: 'top' }, underbracket: { mark: '⎵', position: 'bottom' },
};
export const ARROWS: Readonly<Record<string, string>> = { xrightarrow: '→', xleftarrow: '←', xRightarrow: '⇒', xLeftarrow: '⇐', xleftrightarrow: '↔', xLeftrightarrow: '⇔', xmapsto: '↦',
  xhookrightarrow: '↪', xhookleftarrow: '↩', xrightleftharpoons: '⇌' };

// What a \not before it makes of a sign.
export const NEGATED: Readonly<Record<string, string>> = { '=': '≠', '<': '≮', '>': '≯', '≤': '≰', '≥': '≱', '∈': '∉', '∋': '∌', '∃': '∄', '⊂': '⊄', '⊃': '⊅', '⊆': '⊈', '⊇': '⊉', '≡': '≢', '∼': '≁',
  '≃': '≄', '≅': '≇', '≈': '≉', '∣': '∤', '|': '∤', '∥': '∦', '→': '↛', '←': '↚', '⇒': '⇏', '⇐': '⇍', '⇔': '⇎', '↔': '↮', '⊢': '⊬', '⊨': '⊭' };
