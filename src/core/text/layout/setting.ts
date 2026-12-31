// The font that a style asks for, at the size it is shown in, and the text as that font has it: with capitals, and with
// other characters for the pictures of symbol fonts that are missing.
import type { Fonts, TextOptions } from '../../fonts/fonts.ts';
import { isItself } from '../../fonts/substitutes.ts';
import { isSymbolFont, symbolFor } from '../../fonts/symbols.ts';
import type { Font } from '../../paint/scene.ts';
import type { TextStyle } from '../layout.ts';
import { capitals, familyFor, type FontRole, SMALL_CAPITALS } from './characters.ts';

interface Setting {
  readonly font: Font;
  readonly options: TextOptions;
  readonly share: number;                  // of the size of the style: less for small capitals, super- and subscript
}
const settings = new WeakMap<TextStyle, (Setting | undefined)[]>();
const ROLES: readonly FontRole[] = ['latin', 'other', 'eastAsian', 'complex', 'symbol'];

// The font of a style for one of its roles, at the size it is shown in, and the features to measure and draw it with:
// kerning unless the style says no, ligatures only if it asks for them. The same objects for the same style, which is
// what makes looking them up in `Fonts` quick.
export function settingOf(style: TextStyle, role: FontRole = 'latin', small = false, rtl = false): Setting {
  let known = settings.get(style);
  if (!known) settings.set(style, (known = []));
  return (known[ROLES.indexOf(role) * 4 + Number(small) * 2 + Number(rtl)] ??= makeSetting(style, role, small, rtl));
}

function makeSetting(style: TextStyle, role: FontRole, small: boolean, rtl: boolean): Setting {
  const complex = role === 'complex';
  const share = (style.shift?.scale ?? 1) * (small ? style.smallCapitals ?? SMALL_CAPITALS : 1), size = ((complex && style.sizeComplex) || style.size) * share;
  const bold = (complex ? style.boldComplex : undefined) ?? style.bold,
    italic = (complex ? style.italicComplex : undefined) ?? style.italic;
  const language = (role === 'eastAsian' ? style.languageEastAsian : undefined) ?? style.language;
  const features = [...(style.kerning === false ? ['-kern'] : []), ...(style.features?.includes('liga') ? [] : ['-liga', '-clig']),
    ...(style.features ?? [])];
  return {
    font: { family: familyFor(style, role), size, ...(bold && { bold }), ...(italic && { italic }) },
    options: { ...(rtl && { rtl }), features, ...(language && { language }), ...(style.advanceStep && { advanceSteps: size / style.advanceStep }) }, share,
  };
}

// The text of a style as it is shown: with capitals, and with characters for the pictures of a symbol font that is
// missing. For letters that become longer than one unit, `longer` is told instead.
export function asShown(text: string, style: TextStyle, fonts: Fonts, longer: (index: number, text: string) => void): string {
  const letters = symbolFamily(style, fonts), signs = symbolFamily(style, fonts, true);
  if (!letters && !signs) return style.caps ? capitals(text, style.language) : text;
  let shown = '';
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!, family = isSign(char.charCodeAt(0)) ? signs : letters;
    const symbol = !family || char < ' ' ? char : symbolFor(family, char);
    if (symbol.length === 1) shown += symbol;
    else { longer(i, symbol); shown += char; }
  }
  return shown;
}

export const isSign = (code: number): boolean => code >= 0xf000 && code <= 0xf0ff;

// The symbol font that a style's letters are in, or its `signs` (U+F000 to U+F0FF), if it has to be replaced. A symbol font
// beside others is for the signs only: PowerPoint gives it to the words after an arrow, too.
export function symbolFamily({ font }: TextStyle, fonts: Fonts, signs = false): string | undefined {
  const family = signs ? font.symbol ?? font.latin : font.latin;
  return isSymbolFont(family) && !isItself(family, fonts.resolve(family)) ? family : undefined;
}
