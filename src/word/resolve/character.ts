// What the properties of a run come to: the paragraph's text, with the character style and then the run's own formatting
// over it. How that is painted is in run.ts, which who only edits does not load.
import { themeFace, type Theme, type ThemeFont } from '../../core/drawing/theme.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import type { WordDocument } from '../model.ts';
import { mergeCharacter, toggleCharacter } from './merge.ts';
import type { ResolvedParagraph } from './paragraph.ts';
import { styleSheet, type StyleSheet } from './styles.ts';

export const resolveCharacter = (document: WordDocument, props: CharacterProps, paragraph: ResolvedParagraph): CharacterProps => applyRun(styleSheet(document), paragraph.text.props, props);

export function applyRun(sheet: StyleSheet, base: CharacterProps, props: CharacterProps): CharacterProps {
  const styled = props.style === undefined ? base : toggleCharacter(base, sheet.character(props.style), sheet.document.defaults.character);
  return mergeCharacter(styled, props);
}

// '+mn-ea' is the font the theme has for the document's East Asian language, if the theme does not name one outright. For a
// document without such a language Word takes Times New Roman, not the theme's Latin font: 105 of the 105 RTF files of its own that name one say so.
export function themeFont(role: string, { theme, settings }: { readonly theme: Theme; readonly settings: WordDocument['settings'] }): string | undefined {
  const font: ThemeFont = role.startsWith('+mj') ? theme.major : theme.minor;
  if (role.endsWith('lt')) return font.latin;
  const face = role.endsWith('ea') ? themeFace(font, 'eastAsian', settings.themeLanguages?.eastAsian) : themeFace(font, 'complex', settings.themeLanguages?.complex);
  return face ?? 'Times New Roman';
}
