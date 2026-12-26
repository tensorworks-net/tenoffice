// Formatting of text on slides, for the file: a list style of ours becomes a style for each level of an outline, or one
// for all of a shape's text. What cannot be said there, paragraphs say themselves.
import type { ListStyle, TextLevel } from '../../core/drawing/model.ts';
import { cascadeCharacter, cascadeParagraph } from '../../core/drawing/paint/paragraphs.ts';
import { entryOf, setEntry } from '../../core/entries.ts';
import { equal } from '../../core/equal.ts';
import { roomOf, writeLevels, type LevelLook } from '../../core/odf/bullets.ts';
import { writeCharacter } from '../../core/odf/character.ts';
import type { OdfTarget } from '../../core/odf/context.ts';
import type { Ink } from '../../core/odf/ink.ts';
import type { LookOf } from '../../core/odf/look.ts';
import { writeGraphicStyle } from '../../core/odf/look.ts';
import type { OdfOutput } from '../../core/odf/output.ts';
import { withHyphens, writeParagraph } from '../../core/odf/paragraph.ts';
import { beyond, PLAIN, PLAIN_SHAPE_PARAGRAPH } from '../../core/odf/plain.ts';
import { round } from '../../core/odf/values.ts';
import { xml, type XmlElement } from '../../core/package/xml.ts';
import type { CharacterProps, FontNames, ParagraphProps } from '../../core/text/properties.ts';
import { LEVELS } from './texts.ts';

export type Look = Required<TextLevel>;

// What holds where nothing is said: here as in OpenDocument, but for the size, the fonts and how high lines are.
const { outlineLevel: _, widowControl: __, suppressLineNumbers: ___, contextualSpacing: ____, ...PLAIN_LINES } = PLAIN_SHAPE_PARAGRAPH;
const LINES: ParagraphProps = { ...PLAIN_LINES, lineHeight: 'size', bullet: { type: 'none' } };
const FONT: FontNames = { latin: '+mn-lt', eastAsian: '+mn-ea', complex: '+mn-cs' };

export class TextWriter {
  readonly base: ListStyle;                // what everything is based on
  readonly #automatic: boolean;

  // `automatic`: that black or white text is so because LibreOffice chose it. In its own files the colors of the theme are not
  // called that otherwise.
  constructor(automatic: boolean) {
    this.#automatic = automatic;
    this.base = { base: { character: { size: 18, color: { theme: 'tx1' }, ...(!automatic && { font: FONT }) }, paragraph: LINES }, levels: [] };
  }

  // Everything that text is like at a level.
  look(styles: readonly (ListStyle | undefined)[], level: number): Look {
    const all = [this.base, ...styles], character = this.finish({ ...PLAIN, ...cascadeCharacter(all, level) }), paragraph = cascadeParagraph(all, level, {}), { spaceBefore, spaceAfter } = paragraph, line = (character.size ?? 18) * 1.2;
    const points = (space: ParagraphProps['spaceBefore']): number | undefined => (typeof space === 'object' ? round(space.lines * line, 2) : typeof space === 'number' ? space : undefined);
    return { character, paragraph: { ...paragraph, spaceBefore: points(spaceBefore) ?? 0, spaceAfter: points(spaceAfter) ?? 0 } };
  }

  // `ink`: which of the two LibreOffice would choose, where that is known. The other one is a color like all others.
  finish = (props: CharacterProps, ink?: Ink): CharacterProps => {
    const color = this.#automatic && props.color && 'theme' in props.color && !props.color.changes ? props.color.theme : undefined;
    return color === (ink ?? 'tx1') || (!ink && color === 'bg1') ? { ...props, color: { auto: true } } : props;
  };
}

// ---- styles with names ----

// A common style of the file for text, and all that it says of it at each level.
export interface NamedStyle {
  readonly name: string;
  readonly said: (level: number) => Look;  // of an outline, the indents beside the room for bullets
  readonly look: LookOf;                    // of shapes that have it
}

const writersOf = (out: OdfOutput) => ({ font: (family: string): string => out.font(family), rgb: out.rgb.bind(out), map: out.colors.map });

// What is worth saying of a look: all but what holds anyway. The size is always said, for LibreOffice has another one.
const saidOf = ({ character, paragraph }: Look, said: (key: string) => boolean): Look => ({
  character: Object.fromEntries(Object.entries(character).filter(([key, value]) => key === 'size' || said(key) || !equal(value, entryOf(PLAIN as Record<string, unknown>, key)))),
  paragraph: Object.fromEntries(Object.entries(paragraph).filter(([key, value]) => key !== 'bullet' && (key === 'lineHeight' || said(key) || !equal(value, entryOf(PLAIN_SHAPE_PARAGRAPH as Record<string, unknown>, key))))),
});
const keysOf = (styles: readonly (ListStyle | undefined)[], level: number): ((key: string) => boolean) => {
  const character = cascadeCharacter(styles, level), paragraph = cascadeParagraph(styles, level, {});
  return (key) => Object.hasOwn(character, key) || Object.hasOwn(paragraph, key);
};

const propertiesOf = ({ character, paragraph }: TextLevel, out: OdfOutput): (XmlElement | undefined)[] => {
  const writer = writersOf(out);
  return [writeParagraph(paragraph, writer), withHyphens(writeCharacter(character, { ...writer, ...(character?.size && { size: character.size }) }), paragraph ?? {})];
};
// An element for a style must be there even if it says nothing.
const styleElement = (name: string, display: string, family: string, parent: string | undefined, content: readonly (XmlElement | undefined)[]): XmlElement =>
  xml('style:style', { 'style:name': name, 'style:display-name': display === name ? undefined : display, 'style:family': family, 'style:parent-style-name': parent }, content);

export interface StyleName { readonly name: string; readonly display: string }

// One style for the text of a shape at all levels: that of the first.
export function plainStyle({ name, display }: StyleName, styles: readonly (ListStyle | undefined)[], look: LookOf, texts: TextWriter, out: OdfOutput, family = 'presentation'): { readonly style: NamedStyle; readonly elements: XmlElement[] } {
  const said = texts.look(styles, 0), { graphic, paragraph } = writeGraphicStyle(look, out), [lines, letters] = propertiesOf(saidOf(said, keysOf(styles, 0)), out);
  return { style: { name, said: () => said, look }, elements: [styleElement(name, display, family, undefined, [graphic, joined(lines, paragraph), letters])] };
}

const joined = (a: XmlElement | undefined, b: XmlElement | undefined): XmlElement | undefined => (a && b ? { ...a, attributes: { ...a.attributes, ...b.attributes }, children: [...a.children, ...b.children] } : a ?? b);

// A style for each level of an outline. Each is based on the one before, as LibreOffice has it whatever the file says, and the
// first one has the bullets of all.
export function outlineStyles({ name, display }: StyleName, styles: readonly (ListStyle | undefined)[], look: LookOf, texts: TextWriter, target: OdfTarget): { readonly style: NamedStyle; readonly elements: XmlElement[] } {
  const { out } = target, levels: LevelLook[] = [], looks = Array.from({ length: LEVELS }, (_item, level): Look => {
    const { character, paragraph } = texts.look(styles, level), { bullet, indentStart = 0, indentFirst = 0 } = paragraph, has = bullet?.type && bullet.type !== 'none', room = has ? roomOf(paragraph) : { space: 0, width: 0 };
    levels.push({ bullet: has ? bullet : undefined, ...room, textSize: character.size });
    return { character, paragraph: { ...paragraph, indentStart: round(indentStart - room.space - room.width), indentFirst: round(indentFirst + room.width) } };
  });
  const first = `${name}1`, elements = looks.map((level, i) => {
    const said = saidOf(level, keysOf(styles, i)), before = i ? looks[i - 1]! : undefined;
    const own: TextLevel = before ? { character: over<CharacterProps>(level.character, before.character, said.character), paragraph: over<ParagraphProps>(level.paragraph, before.paragraph, said.paragraph) } : said, [lines, letters] = propertiesOf(own, out);
    if (i) return styleElement(`${name}${i + 1}`, `${display}${i + 1}`, 'presentation', `${name}${i}`, [lines, letters]);
    const { graphic, paragraph } = writeGraphicStyle(look, out), list = writeLevels(first, levels, target);
    return styleElement(first, `${display}1`, 'presentation', undefined, [{ ...(graphic ?? xml('style:graphic-properties')), children: [...(graphic?.children ?? []), list] }, joined(lines, paragraph), letters]);
  });
  return { style: { name: first, said: (level) => looks[Math.min(level, LEVELS - 1)]!, look }, elements };
}
// What a level says that is not as at the one before.
const over = <T extends object>(all: T, before: T, said: T): T => {
  const differs = beyond(all, before);
  return Object.fromEntries(Object.entries(differs).filter(([key]) => key !== 'bullet').concat(Object.entries(said).filter(([key]) => key === 'size'))) as T;
};
