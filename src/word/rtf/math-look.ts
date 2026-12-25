// How a run in a formula looks beyond what mathematics makes of it: color, size and the like. Our model has it as Word's XML
// has (w:rPr), RTF as the words of any other text. Bold and italic are said by the formula's own words.
import { resolveColor, toHex } from '../../core/color.ts';
import { readLook } from '../../core/math/look.ts';
import { child, xml, type XmlElement } from '../../core/package/xml.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import { writeColor } from '../docx/values.ts';
import { characterOf, writeCharacter, type RawCharacter } from './character.ts';
import type { WriteContext } from './context.ts';
import type { Reader } from './reader.ts';

const FONT = 'Cambria Math', KEYS = ['color', 'size', 'strike', 'underline', 'hidden'] as const;

// What is different from the text around the formula.
export function lookOf(run: RawCharacter, around: RawCharacter, reader: Reader): XmlElement | undefined {
  const [own, outer] = [run, around].map((raw) => characterOf(raw, reader)) as [CharacterProps, CharacterProps], { latin } = own.font ?? {};
  const changed = <K extends typeof KEYS[number]>(key: K): CharacterProps[K] => (JSON.stringify(own[key]) === JSON.stringify(outer[key]) ? undefined : own[key]);
  const color = changed('color'), size = changed('size'), strike = changed('strike'), underline = changed('underline'), hidden = changed('hidden');
  const rgb = (color: NonNullable<CharacterProps['color']>): string => toHex(resolveColor(color, { ...(reader.theme && { theme: reader.theme.colors }) }));
  const look = xml('w:rPr', null,
    latin !== undefined && latin !== FONT && latin !== outer.font?.latin && xml('w:rFonts', { 'w:ascii': latin, 'w:hAnsi': latin }),
    strike && xml(strike === 'double' ? 'w:dstrike' : 'w:strike', strike === 'none' ? { 'w:val': '0' } : null), hidden && xml('w:vanish'), color && writeColor(color, 'w:color', { rgb }),
    size !== undefined && [xml('w:sz', { 'w:val': size * 2 }), xml('w:szCs', { 'w:val': size * 2 })], underline && xml('w:u', { 'w:val': underline }));
  return look.children.length ? look : undefined;
}

export function writeLook(run: XmlElement, context: WriteContext): string {
  const { color, size, strike, underline, hidden, font } = readLook(child(run, 'w:rPr')) ?? {};
  return writeCharacter({
    ...(font?.latin !== undefined && font.latin !== FONT && { font: { latin: font.latin } }), ...(color && { color }), ...(size !== undefined && { size }), ...(strike && { strike }),
    ...(underline && { underline }), ...(hidden && { hidden }),
  }, context);
}
