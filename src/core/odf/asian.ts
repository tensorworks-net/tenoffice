// Western and East Asian text in one run may differ in size and weight, which this library's runs cannot. So where a style
// has other attributes for East Asian text ('style:font-size-asian'), text in it is split by script, and gets its own.
import type { CharacterProps } from '../text/properties.ts';
import { isBold, isItalic } from './character.ts';
import { length, percent, type Attributes, type Mutable } from './values.ts';

const EAST_ASIAN = /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}\p{scx=Bopomofo}\u3000-\u303f\uff00-\uffef]/u;

export const hasEastAsian = (text: string): boolean => /[\u1100-\u11ff\u2e80-\ud7af\uf900-\ufaff\uff00-\uffef\ud840-\ud8ff]/.test(text) && EAST_ASIAN.test(text);

// Spaces and punctuation stay with what is before them.
export function splitByScript(text: string): { readonly text: string; readonly eastAsian: boolean }[] {
  const parts: { text: string; eastAsian: boolean }[] = [];
  for (const character of text) {
    const last = parts.at(-1), eastAsian = EAST_ASIAN.test(character) || (last?.eastAsian === true && !/[\p{L}\p{N}]/u.test(character));
    if (last && last.eastAsian === eastAsian) last.text += character;
    else parts.push({ text: character, eastAsian });
  }
  return parts;
}

// What East Asian text has of its own, from all attributes that hold for it. Undefined if it looks like the rest.
export function eastAsianProps(attributes: Attributes): CharacterProps | undefined {
  const props: Mutable<CharacterProps> = {}, size = length(attributes['style:font-size-asian']);
  if (size && percent(attributes['style:font-size-asian']) === undefined && size !== length(attributes['fo:font-size'])) props.size = size;
  // What is said of the rest does not hold for it.
  const bold = isBold(attributes['style:font-weight-asian']) ?? false, italic = isItalic(attributes['style:font-style-asian']) ?? false;
  if (bold !== (isBold(attributes['fo:font-weight']) ?? false)) props.bold = bold;
  if (italic !== (isItalic(attributes['fo:font-style']) ?? false)) props.italic = italic;
  for (const _ in props) return props;
  return undefined;
}
