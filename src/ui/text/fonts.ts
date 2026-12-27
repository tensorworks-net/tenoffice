// The fonts to choose from. A document may name any, and is seen in the nearest that there is; these are those that people look for.
import type { Fonts } from '../../core/fonts/fonts.ts';
import { cssFamilies } from '../../core/fonts/css.ts';
import type { Option } from '../kit/control.ts';

export const FONT_NAMES: readonly string[] = [
  'Aptos', 'Arial', 'Arial Narrow', 'Book Antiqua', 'Bookman Old Style', 'Calibri', 'Calibri Light', 'Cambria', 'Century Gothic', 'Century Schoolbook', 'Comic Sans MS', 'Consolas', 'Courier New', 'Franklin Gothic Book',
  'Garamond', 'Georgia', 'Lato', 'Montserrat', 'Open Sans', 'Palatino Linotype', 'Roboto', 'Segoe UI', 'Source Sans 3', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana',
];

export interface FontChoice {
  readonly names: readonly string[];
  readonly used?: Iterable<string>;        // in the document, which come first
  readonly theme?: { readonly major: string; readonly minor: string } | undefined;
  readonly fonts: Fonts;
}

// Each is written in itself, as far as it has been loaded.
export function fontOptions({ names, used = [], theme, fonts }: FontChoice): Option[] {
  const option = (value: string, under: string, name = value, label = value): Option => ({ value, label, under, style: { 'font-family': cssFamilies(name, { family: name, size: 13 }, fonts), 'font-size': '14px' } });
  const [first, others] = [[...new Set(used)].filter((name) => !name.startsWith('+')).sort((a, b) => a.localeCompare(b)), names];
  return [
    ...(theme ? [option('+mj-lt', 'Theme', theme.major, `${theme.major} (headings)`), option('+mn-lt', 'Theme', theme.minor, `${theme.minor} (body)`)] : []),
    ...first.map((name) => option(name, 'In this document')), ...others.map((name) => option(name, 'All fonts')),
  ];
}
