// The fonts of a text as CSS names them.
import type { Font } from '../paint/scene.ts';
import type { Fonts } from './fonts.ts';

// What painting for a browser needs of `Fonts`.
export type FontNames = Pick<Fonts, 'resolve' | 'families' | 'written'>;

// Any other name has to be in quotation marks: 'Source Sans 3', and those that CSS has words for, as 'FangSong'.
const PLAIN = /^(?!(?:serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-.*|math|emoji|fangsong|inherit|initial|unset|revert|default)$)[a-z][\w-]*( [a-z][\w-]*)*$/i;

export const cssName = (family: string): string => (PLAIN.test(family) ? family : `'${family.replace(/['\\]/g, '\\$&')}'`);

export const cssFamilies = (text: string, font: Font, fonts: FontNames | undefined): string =>
  (fonts?.families?.(text, font) ?? [fonts?.resolve(font.family) ?? font.family]).map(cssName).join(', ');
