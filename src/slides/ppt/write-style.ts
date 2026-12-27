// Formatting as the records have it (see text-style.ts), from our properties: first all of it as the numbers that would be
// written, so that it can be compared with what the text has from its master, and then only what differs.
import type { ColorContext } from '../../core/color.ts';
import type { FontInfo, Media, Warning } from '../../core/document/document.ts';
import type { Theme } from '../../core/drawing/theme.ts';
import { entryOf } from '../../core/entries.ts';
import { packedFont } from '../../core/fonts/eot.ts';
import { writeLook } from '../../core/fonts/look.ts';
import { isSymbolFont } from '../../core/fonts/symbols.ts';
import { bytes, concat, utf16, writeContainer, writeRecord } from '../../core/ole/records.ts';
import type { CharacterProps, ParagraphProps, Spacing, TabStop } from '../../core/text/properties.ts';
import { T, units } from './names.ts';
import { ALIGNMENTS, CF, FACES, FONT_ALIGNS, NUMBERINGS, PF, TAB_ALIGNS, writeIndexedColor } from './text-style.ts';

export type Fields = Readonly<Record<string, number | readonly number[]>>;

// What a level of a style, or a piece of text, says. `nine` is what PowerPoint 2000 added to paragraphs.
export interface LevelFields { readonly paragraph: Fields; readonly nine: Fields; readonly character: Fields }

export class Fonts {
  readonly #numbers = new Map<string, number>();
  readonly #known: Readonly<Record<string, FontInfo>>;
  readonly #media: Readonly<Record<string, Media>>;
  readonly #warn: (warning: Warning) => void;

  constructor(known: Readonly<Record<string, FontInfo>> = {}, media: Readonly<Record<string, Media>> = {}, warn: (warning: Warning) => void = () => {}) {
    [this.#known, this.#media, this.#warn] = [known, media, warn];
  }

  number(name: string): number {
    let number = this.#numbers.get(name);
    if (number === undefined) this.#numbers.set(name, number = this.#numbers.size);
    return number;
  }

  record(): Uint8Array {
    const LENGTH = 32, TRUETYPE = 4, MOST = 128, SYMBOLS: FontInfo = { charset: '02', pitch: 'variable' };
    for (const [name, { embedded }] of Object.entries(this.#known)) if (embedded || this.#numbers.size < MOST) this.number(name); // used or not
    return writeContainer(T.FontCollection, [...this.#numbers].flatMap(([name, number]) => {
      const face = new Uint8Array(LENGTH * 2);
      face.set(utf16(name.slice(0, LENGTH - 1)));
      const known = entryOf(this.#known, name), { charset, pitchFamily } = writeLook(known ?? (isSymbolFont(name) ? SYMBOLS : {}));
      const faces = FACES.flatMap((slot, instance) => {
        const file = entryOf(this.#media, known?.embedded?.[slot] ?? ''), data = file && packedFont(file);
        if (file && !data) this.#warn({ message: `The font ${name} could not be put into the file` });
        return data ? [writeRecord(T.FontData, data, { instance })] : [];
      });
      return [writeRecord(T.FontEntity, concat([face, bytes('u1', charset, 0, TRUETYPE, pitchFamily)]), { instance: number }), ...faces];
    }));
  }
}

// What names in formatting mean for the page that the text is on.
export interface StyleLook {
  readonly theme: Theme;
  readonly colors: ColorContext;
  readonly fonts: Fonts;
  bullet(media: string): number | undefined;                   // the number of a picture for bullets
}

// ---- fields ----

interface Field { readonly name: string; readonly bit: number; readonly size: 'u2' | 'i2' | 'u4' }
interface Flags { readonly flags: readonly (readonly [name: string, mask: number, shift: number])[] }
const field = (name: string, bit: number, size: Field['size'] = 'u2'): Field => ({ name, bit, size });

// In the order in which they are written.
const PARAGRAPH: readonly (Field | Flags)[] = [
  { flags: [['hasBullet', PF.hasBullet, 0], ['bulletHasFont', PF.bulletHasFont, 1], ['bulletHasColor', PF.bulletHasColor, 2], ['bulletHasSize', PF.bulletHasSize, 3]] },
  field('bulletChar', PF.bulletChar), field('bulletFont', PF.bulletFont), field('bulletSize', PF.bulletSize, 'i2'), field('bulletColor', PF.bulletColor, 'u4'),
  field('align', PF.align), field('lineSpacing', PF.lineSpacing, 'i2'), field('spaceBefore', PF.spaceBefore, 'i2'), field('spaceAfter', PF.spaceAfter, 'i2'),
  field('leftMargin', PF.leftMargin, 'i2'), field('indent', PF.indent, 'i2'), field('defaultTabSize', PF.defaultTabSize, 'i2'), field('tabStops', PF.tabStops),
  field('fontAlign', PF.fontAlign), { flags: [['charWrap', PF.charWrap, 0], ['wordWrap', PF.wordWrap, 1], ['overflow', PF.overflow, 2]] }, field('direction', PF.direction),
];
const NINE: readonly Field[] = [field('picture', PF.bulletPicture), field('numbered', PF.bulletHasScheme), field('scheme', PF.bulletScheme)];
const CHARACTER: readonly (Field | Flags)[] = [
  { flags: [['bold', CF.bold, 0], ['italic', CF.italic, 1], ['underline', CF.underline, 2], ['shadow', CF.shadow, 4], ['emboss', CF.emboss, 9], ['run9', CF.run9, 10]] },
  field('font', CF.font), field('eastAsianFont', CF.eastAsianFont), field('ansiFont', CF.ansiFont), field('symbolFont', CF.symbolFont),
  field('size', CF.size, 'i2'), field('color', CF.color, 'u4'), field('position', CF.position, 'i2'),
];

function write(fields: Fields, order: readonly (Field | Flags)[]): Uint8Array {
  const parts: Uint8Array[] = [];
  let mask = 0;
  for (const entry of order) {
    if ('flags' in entry) {
      const said = entry.flags.filter(([name]) => entryOf(fields, name) !== undefined);
      if (!said.length) continue;
      for (const [, bits] of said) mask |= bits;
      parts.push(bytes('u2', said.reduce((word, [name, , shift]) => word | (Number(entryOf(fields, name)) << shift), 0)));
      continue;
    }
    const value = entryOf(fields, entry.name);
    if (value === undefined) continue;
    mask |= entry.bit;
    parts.push(typeof value === 'number' ? bytes(entry.size, value) : bytes('i2', ...value));
  }
  return concat([bytes('u4', mask >>> 0), ...parts]);
}

export const writeParagraphFields = (fields: Fields): Uint8Array => write(fields, PARAGRAPH);
export const writeNineFields = (fields: Fields): Uint8Array => write(fields, NINE);
export const writeCharacterFields = (fields: Fields): Uint8Array => write(fields, CHARACTER);

// What one says otherwise than the other.
export const differing = (fields: Fields, from: Fields): Fields => Object.fromEntries(Object.entries(fields).filter(([name, value]) => String(value) !== String(entryOf(from, name))));

// The fields in which properties are that the text says itself: they are written though its master says the same. Not so bold and
// italic: PowerPoint 2021 takes either for the opposite of what the master says as soon as it is there, whatever its value (measured
// with each flag on and off, under styles with it and without; the others go by their value).
const SAID_BY: Readonly<Record<string, readonly string[]>> = {
  underline: ['underline'], emboss: ['emboss'], shadow: ['shadow'], effects: ['shadow'], size: ['size'], color: ['color'], fill: ['color'],
  baseline: ['position'], script: ['position'], latin: ['font'], eastAsian: ['eastAsianFont'], symbol: ['symbolFont'],
  align: ['align'], lineSpacing: ['lineSpacing'], spaceBefore: ['spaceBefore'], spaceAfter: ['spaceAfter'], verticalAlign: ['fontAlign'], rtl: ['direction'],
  eastAsianLineBreak: ['charWrap'], wordWrap: ['wordWrap'], hangingPunctuation: ['overflow'],
  indentStart: ['leftMargin', 'indent'], indentFirst: ['leftMargin', 'indent'], defaultTabSize: ['defaultTabSize'], tabs: ['tabStops'],
};
const SAID_BY_BULLET: Readonly<Record<string, readonly string[]>> = {
  type: ['hasBullet'], text: ['bulletChar'], font: ['bulletHasFont', 'bulletFont'], color: ['bulletHasColor', 'bulletColor'], size: ['bulletHasSize', 'bulletSize'],
};
const said = (props: object | undefined, by: Readonly<Record<string, readonly string[]>>): readonly string[] =>
  Object.entries(props ?? {}).flatMap(([name, value]) => (value === undefined ? [] : entryOf(by, name) ?? []));

export const ownFields = (props: CharacterProps & ParagraphProps): ReadonlySet<string> => new Set([...said(props, SAID_BY), ...said(props.font, SAID_BY), ...said(props.bullet, SAID_BY_BULLET)]);

// Those that differ, and those that are said anyway.
export const needed = (fields: Fields, from: Fields, own: ReadonlySet<string>): Fields =>
  Object.fromEntries(Object.entries(fields).filter(([name, value]) => own.has(name) || String(value) !== String(entryOf(from, name))));

// ---- from our properties ----

const clamped = (value: number, least: number, most: number): number => Math.min(most, Math.max(least, Math.round(value)));
const WIDEST = 13824, LARGEST = 4000, NO_PICTURE = 0xffff, BULLET = 0x2022;

const colorNumber = (color: Parameters<typeof writeIndexedColor>[0], { colors }: StyleLook): number =>
  new DataView(writeIndexedColor(color, colors).buffer as ArrayBuffer).getUint32(0, true);

const spacing = (value: Spacing | undefined): number => (typeof value === 'number' ? -clamped(units(value), 0, WIDEST) || 0 : typeof value === 'object' ? clamped(value.lines * 100, 0, WIDEST) : 0);

function alignment({ align, rtl }: ParagraphProps): number {
  if (align === 'start' || align === 'end') return (align === 'start') === !rtl ? 0 : 2;
  const known = ALIGNMENTS.findIndex((one) => one === align);
  return known >= 0 ? known : align === undefined ? 0 : ALIGNMENTS.indexOf('justify');
}

const tabNumbers = (tabs: readonly TabStop[]): number[] => {
  const kept = tabs.filter(({ align }) => align !== 'clear' && align !== 'bar');
  return [kept.length, ...kept.flatMap(({ at, align }) => [clamped(units(at), 0, WIDEST), Math.max(0, TAB_ALIGNS.findIndex((one) => one === align))])];
};

// `props` is all that holds for the paragraph, inherited or its own.
export function paragraphFields(props: ParagraphProps, look: StyleLook): Pick<LevelFields, 'paragraph' | 'nine'> {
  const { indentStart = 0, indentFirst = 0, lineSpacing, defaultTabSize = 72, tabs = [], verticalAlign, bullet = {} } = props, { type = 'none' } = bullet;
  const picture = type === 'picture' && bullet.picture !== undefined ? look.bullet(bullet.picture) : undefined, number = type === 'number';
  const color = bullet.color !== undefined && bullet.color !== 'text' ? bullet.color : undefined, font = bullet.font ? fontName(bullet.font, look.theme) : undefined, { size } = bullet;
  return {
    paragraph: {
      hasBullet: type === 'none' ? 0 : 1, ...((type !== 'none' || bullet.text) && { bulletChar: ((type === 'character' || type === 'none') && bullet.text ? bullet.text.charCodeAt(0) : BULLET) }),
      bulletHasFont: font ? 1 : 0, bulletHasColor: color ? 1 : 0, bulletHasSize: size ? 1 : 0, ...(font && { bulletFont: look.fonts.number(font) }), ...(color && { bulletColor: colorNumber(color, look) }),
      ...(size && { bulletSize: 'points' in size ? -clamped(size.points, 1, LARGEST) : clamped(size.relative * 100, 25, 400) }),
      align: alignment(props),
      lineSpacing: !lineSpacing ? 100 : 'multiple' in lineSpacing ? clamped(lineSpacing.multiple * 100, 0, WIDEST) : -clamped(units('exactly' in lineSpacing ? lineSpacing.exactly : lineSpacing.atLeast), 1, WIDEST),
      spaceBefore: spacing(props.spaceBefore), spaceAfter: spacing(props.spaceAfter),
      leftMargin: clamped(units(indentStart), 0, WIDEST), indent: clamped(units(indentStart + indentFirst), -WIDEST, WIDEST),
      defaultTabSize: clamped(units(defaultTabSize), 1, WIDEST), tabStops: tabNumbers(tabs), fontAlign: Math.max(0, FONT_ALIGNS.findIndex((one) => one === verticalAlign)),
      charWrap: props.eastAsianLineBreak === false ? 0 : 1, wordWrap: props.wordWrap === false ? 0 : 1, overflow: props.hangingPunctuation ? 1 : 0, direction: props.rtl ? 1 : 0,
    },
    nine: {
      picture: picture ?? NO_PICTURE, numbered: number ? 1 : 0,
      ...(number && { scheme: [Math.max(0, NUMBERINGS.findIndex((one) => one === bullet.scheme)), clamped(bullet.start ?? 1, 1, 32767)] }),
    },
  };
}

// The font that a name such as '+mj-lt' stands for: the theme's for headings or for text, of a script.
export function fontName(name: string | undefined, { major, minor }: Theme): string | undefined {
  const [, of, script] = /^\+(mj|mn)-(lt|ea|cs)$/.exec(name ?? '') ?? [];
  if (!of) return name || undefined;
  const font = of === 'mj' ? major : minor;
  return (script === 'lt' ? font.latin : script === 'ea' ? font.eastAsian : font.complex) || undefined;
}

const RAISED = { super: 0.3, sub: -0.25, normal: 0 } as const, SMALLEST = 1, DEFAULT_SIZE = 18;

export function characterFields(props: CharacterProps, look: StyleLook): Fields {
  const { theme, fonts } = look, { font = {}, size = DEFAULT_SIZE, fill, effects, script = 'normal' } = props;
  const latin = fontName(font.latin ?? '+mn-lt', theme) ?? 'Arial', eastAsian = fontName(font.eastAsian, theme), symbol = fontName(font.symbol, theme);
  const outline = typeof props.outline === 'object' && props.outline.fill?.type === 'solid' ? props.outline.fill.color : undefined; // all that is seen of letters without a fill
  const filled = fill?.type === 'solid' ? fill.color : fill?.type === 'gradient' ? fill.stops[0]?.color : fill?.type === 'pattern' ? fill.foreground : fill?.type === 'none' ? outline : undefined;
  return {
    bold: props.bold ? 1 : 0, italic: props.italic ? 1 : 0, underline: (props.underline ?? 'none') === 'none' ? 0 : 1, shadow: props.shadow || effects?.outerShadow ? 1 : 0, emboss: props.emboss ? 1 : 0,
    font: fonts.number(latin), ...(eastAsian && { eastAsianFont: fonts.number(eastAsian) }), ...(symbol && { symbolFont: fonts.number(symbol) }),
    size: clamped(size, SMALLEST, LARGEST), color: colorNumber(filled ?? props.color ?? { theme: 'tx1' }, look), position: clamped((props.baseline ?? RAISED[script]) * 100, -100, 100),
  };
}
