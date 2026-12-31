// Writes the style sheet and the lists: the counterpart of styles.ts and lists.ts ([MS-DOC] 2.9.271 STSH, 2.9.150 LSTF,
// 2.9.131 LFO). What formatting refers to them by is their place in these tables, which is settled first.
import { entryOf } from '../../core/entries.ts';
import type { List, ListDefinition, ListLevel, Style, StyleCondition, TableCondition, WordDocument } from '../model.ts';
import { styleSheet } from '../resolve/styles.ts';
import { Bytes } from './bytes.ts';
import { writeCharacter } from './character.ts';
import type { WriteContext } from './context.ts';
import { onDefaults } from './in-tables.ts';
import { writeLatent } from './latent.ts';
import { writeParagraph } from './paragraph.ts';
import { newRow, ROW, writeWidth } from './row.ts';
import { u16, without, writePrl, writeProps } from './sprm.ts';
import { DEFAULT_FONT, FIXED, NO_LIST, NORMAL, NORMAL_TABLE, STYLE_NUMBERS, USER_STYLE } from './style-names.ts';
import { CONDITIONAL, CONDITIONS, EXTRAS, HIDDEN, LOCKED, NO_STYLE, QUICK, TYPES, UNHIDE } from './styles.ts';
import { NUMBER_FORMATS } from './values.ts';

// ---- styles ----

// The places before are for the styles that have to be there; two of them are left empty.
const FIRST_FREE = 15, MOST_STYLES = 4093, LIST = 0x460b;
const DEFAULTS: readonly (readonly [number: number, type: Style['type'], name: string])[] = [
  [NORMAL, 'paragraph', 'Normal'], [DEFAULT_FONT, 'character', 'Default Paragraph Font'], [NORMAL_TABLE, 'table', 'Normal Table'], [NO_LIST, 'list', 'No List'],
];

export interface PlacedStyle {
  readonly id: string | undefined;
  readonly style: Style;
}

// Text that says no style has Normal here, also in a document that has no style for that.
export function withDefaultStyle(document: WordDocument): WordDocument {
  const { styles } = document, entries = Object.entries(styles);
  if (entries.some(([, { type, default: isDefault }]) => isDefault && type === 'paragraph')) return document;
  const [id, style] = entries.find(([, { type, name, custom }]) => type === 'paragraph' && !custom && name.toLowerCase() === 'normal') ?? ['Normal', { type: 'paragraph', name: 'Normal' } as const];
  return { ...document, styles: { ...styles, [id]: { ...style, default: true } } };
}

export function placeStyles(styles: WordDocument['styles']): readonly (PlacedStyle | undefined)[] {
  const places: (PlacedStyle | undefined)[] = Array.from({ length: FIRST_FREE }, () => undefined), rest: PlacedStyle[] = [];
  for (const [id, style] of Object.entries(styles)) {
    const byDefault = style.default ? DEFAULTS.find(([, type]) => type === style.type)?.[0] : undefined;
    const at = FIXED.indexOf(byDefault ?? (style.custom ? -1 : STYLE_NUMBERS.get(style.name.toLowerCase()) ?? -1));
    if (at >= 0 && !places[at]) places[at] = { id, style };
    else rest.push({ id, style });
  }
  for (const [number, type, name] of DEFAULTS) places[FIXED.indexOf(number)] ??= { id: undefined, style: { type, name, default: true } };
  return [...places, ...rest].slice(0, MOST_STYLES);
}

// `standard`: what the document says about all text, for which there is no place but the styles that are based on nothing.
export function writeStyles(places: readonly (PlacedStyle | undefined)[], document: WordDocument, context: WriteContext): Uint8Array {
  const { defaults: { character, paragraph }, settings } = document, sheet = styleSheet(document);
  const { font, ...others } = character, to = new Bytes(), { latentStyles } = settings;
  const latent = latentStyles || places.some((place) => place?.style.priority) ? writeLatent(latentStyles) : { count: 0, data: new Uint8Array() };
  // Word 97 said nothing of the last one, which cannot be left out if more follows.
  const names = [font?.latin, font?.eastAsian, font?.other ?? font?.latin, ...(font?.complex || latent.count ? [font?.complex] : [])];
  const fonts = names.map((name) => context.font(name ?? 'Times New Roman'));
  // Two lists of what everything has, both empty. With as many built-in styles as Word has had since 2010 it does not open a file
  // that leaves them out.
  const usual = new Uint8Array(latent.count ? 8 : 0);
  to.u16(12 + fonts.length * 2 + latent.data.length + usual.length, places.length, 18, 1, latent.count, FIRST_FREE, 0, ...fonts).bytes(latent.data).bytes(usual);
  if (places.length === MOST_STYLES) context.lost(`Styles after the ${MOST_STYLES}rd`);
  // Lines of tables are said of all sides at once, also those that another style has. The first of styles that are based on each
  // other in a circle is based on none.
  const whole = ({ id, style }: PlacedStyle, istd: number): Style => {
    const { table, basedOn, ...rest } = style, chain = id === undefined ? [] : sheet.chain(id), below = table?.borders && basedOn !== undefined ? sheet.table(basedOn)?.table?.borders : undefined;
    if (basedOn !== undefined && chain[0]?.basedOn === id && chain.every((other) => places.findIndex((place) => place?.style === other) >= istd)) return { ...rest, ...(table && { table }) };
    return below ? { ...style, table: { ...table, borders: { ...below, ...table!.borders } } } : style;
  };
  const numbers = new Set<number>();
  places.forEach((place, istd) => {
    const known = place && numberOf(place.style), number = known === undefined || numbers.has(known) ? USER_STYLE : known; // two of one name happen
    numbers.add(number);
    const style = place && writeStyle({ ...place, style: whole(place, istd) }, istd, number, places, context, { character: others, paragraph });
    to.u16(style?.length ?? 0);
    if (style) to.bytes(style).align(2);
  });
  return to.take();
}

// Which of Word's own styles it is.
const numberOf = ({ type, name, default: isDefault, custom }: Style): number | undefined =>
  (isDefault ? DEFAULTS.find(([, kind]) => kind === type)![0] : custom ? undefined : STYLE_NUMBERS.get(name.toLowerCase()));

function writeStyle({ style }: PlacedStyle, istd: number, number: number, places: readonly (PlacedStyle | undefined)[], context: WriteContext, standard: WordDocument['defaults']): Uint8Array {
  const placeOf = (id: string | undefined): number => (id === undefined ? -1 : places.findIndex((place) => place?.id === id)), { type } = style;
  const under = placeOf(style.basedOn), base = places[under]?.style.type === type ? under : -1, next = placeOf(style.next), linked = placeOf(style.linked), isFirst = type === 'paragraph' && base < 0;
  const { character = {}, paragraph = {} } = isFirst ? onDefaults(style, standard) : style;
  // Word has that in a list of its own; what says it in a text would name a style within the style.
  if (character.formatChange || paragraph.formatChange) context.lost('What styles were like before a tracked change');

  const paragraphs = new Bytes().u16(istd), characters = new Bytes(), tables = new Bytes();
  if (type === 'list') {
    // Such a style says nothing but which list it is.
    const list = paragraph.list && context.list(paragraph.list.id);
    if (list !== undefined && list !== null) writePrl(paragraphs, LIST, u16(list));
  } else writeParagraph(paragraphs, without(paragraph, ['formatChange']), context, { isInRtl: base >= 0 && context.isRtl(style.basedOn) });
  writeCharacter(characters, without(character, ['formatChange', 'runIn']), context); // the last only a mark may be
  if (type === 'table') {
    writeTableLook(tables, style, context);
    for (const [condition, look] of Object.entries(style.conditions ?? {}) as [TableCondition, StyleCondition][]) {
      const bit = Number(Object.entries(CONDITIONS).find(([, name]) => name === condition)?.[0] ?? 0), write = (kind: keyof typeof CONDITIONAL, into: Bytes, fill: (inner: Bytes) => void): void => {
        const inner = new Bytes().u16(bit);
        fill(inner);
        if (bit && inner.length > 2 && inner.length < 256) writePrl(into, CONDITIONAL[kind], inner.take());
      };
      write('table', tables, (inner) => writeTableLook(inner, look, context));
      write('paragraph', paragraphs, (inner) => writeParagraph(inner, look.paragraph ?? {}, context, { isInRtl: false }));
      write('character', characters, (inner) => writeCharacter(inner, look.character ?? {}, context));
    }
  }
  const formatting = { paragraph: [paragraphs, characters], character: [characters], table: [tables, paragraphs, characters], list: [paragraphs] }[type];

  const to = new Bytes().u16(number, TYPES.indexOf(type) | ((base < 0 ? NO_STYLE : base) << 4), formatting.length | ((next < 0 ? istd : next) << 4), 0);
  to.u16((style.hidden ? HIDDEN : 0) | (style.locked ? LOCKED : 0) | (style.unhideWhenUsed ? UNHIDE : 0) | (style.quick ? QUICK : 0)
    | EXTRAS.reduce((bits, [bit, element]) => (style.extra?.includes(`<w:${element}/>`) ? bits | bit : bits), 0));
  to.u16(linked < 0 ? 0 : linked).u32(0).u16(Math.min(99, style.priority ?? 0) << 4);
  const named = style.name || `Style ${istd}`, all = style.aliases ? `${named},${style.aliases}` : named;
  const name = all.includes(',') ? all.split(',').filter((part) => part.trim()).join(',') || `Style ${istd}` : all;
  to.u16(name.length).text(name).u16(0);
  for (const part of formatting) to.align(2).u16(part.length).bytes(part.take());
  to.align(2).setU16(6, to.length);
  return to.take();
}

function writeTableLook(to: Bytes, { table = {}, row = {}, cell = {} }: StyleCondition, context: WriteContext): void {
  const { left: _, ...raw } = newRow();     // where a row begins is not a style's to say
  writeProps(to, { ...raw, table, row, cell }, ROW, context);
  for (const [code, margins] of [[0xd634, table.cellMargins], [0xd63e, cell.margins]] as const) {
    for (const [side, bit] of [['top', 1], ['start', 2], ['bottom', 4], ['end', 8]] as const) {
      const margin = margins?.[side];
      if (margin !== undefined) writePrl(to, code, [0, 1, bit, ...writeWidth(margin)]);
    }
  }
}

// ---- lists ----

const ALIGNS = ['start', 'center', 'end'] as const, FOLLOWS = ['tab', 'space', 'nothing'] as const, NO_LEVEL_STYLE = 0xfff, MOST_LEVELS = 9;

export interface WrittenLists {
  readonly definitions: Uint8Array;
  readonly overrides: Uint8Array;
  readonly names: readonly string[];
}

// `bullet`: the number of a level's picture, or a negative one.
export function writeLists(definitions: Readonly<Record<string, ListDefinition>>, lists: Readonly<Record<string, List>>, context: WriteContext, bullet: (level: ListLevel) => number): WrittenLists {
  const writeLevel = (to: Bytes, level: ListLevel, index: number, start = level.start): void => putLevel(to, start === undefined ? level : { ...level, start }, index, bullet(level), context);
  const entries = Object.entries(definitions), numbers = new Map<string, number>(), used = new Set<number>();
  for (const [id, { code }] of entries) {
    // Word tells lists apart by this number.
    let number = code === undefined ? Number.NaN : Number.parseInt(code, 16);
    for (let next = 0x10000000 + numbers.size; !(number > 0) || number >= 0xffffffff || used.has(number); next++) number = next;
    used.add(number);
    numbers.set(id, number);
  }
  const heads = new Bytes().u16(entries.length), levels = new Bytes();
  for (const [id, { type, levels: own }] of entries) {
    const count = type === 'single' ? 1 : MOST_LEVELS;
    heads.u32(numbers.get(id)!, numbers.get(id)!);
    for (let i = 0; i < MOST_LEVELS; i++) heads.u16((own[i]?.style === undefined ? undefined : context.style(own[i]!.style!, 'paragraph')) ?? NO_LEVEL_STYLE);
    heads.u8(type === 'single' ? 1 : type === 'hybrid' ? 0x10 : 0, 0);
    for (let i = 0; i < count; i++) writeLevel(levels, own[i] ?? { format: 'none', text: '' }, i);
  }

  const overrides = new Bytes().u32(Object.keys(lists).length), more = new Bytes();
  for (const { definition, overrides: changes = {} } of Object.values(lists)) {
    const changed = Object.entries(changes).filter(([index]) => /^[0-8]$/.test(index));
    overrides.u32(numbers.get(definition) ?? 0, 0, 0).u8(changed.length, 0, 0, 0);
    more.u32(0xffffffff);
    for (const [at, { start, level }] of changed) {
      more.u32(firstOf(start ?? level?.start ?? 1)).u32(Number(at) | (start === undefined ? 0 : 16) | (level ? 32 : 0));
      if (level) writeLevel(more, level, Number(at), start);
    }
  }
  return { definitions: heads.bytes(levels.take()).take(), overrides: overrides.bytes(more.take()).take(), names: listNames(entries.map(([, { name = '' }]) => name)) };
}

// SttbListNames (§2.9.292). Preserve the first list addressed by LISTNUM and keep distinct names already in the file.
function listNames(names: string[]): string[] {
  const reserved = new Set(names), used = new Set<string>(), next = new Map<string, number>();
  return names.map((name) => {
    if (!name) return name;
    const base = limited(name);
    let candidate = base;
    while (used.has(candidate) || (candidate !== name && reserved.has(candidate))) {
      const n = next.get(base) ?? 2, suffix = ` ${n}`;
      next.set(base, n + 1);
      candidate = limited(base, 255 - suffix.length) + suffix;
    }
    used.add(candidate);
    return candidate;
  });
}

const limited = (text: string, count = 255): string => text.slice(0, count).replace(/[\ud800-\udbff]$/, '');

const firstOf = (start: number): number => Math.max(0, Math.min(0x7fff, start)); // no list begins with more
// What numbers of lists cannot be, though those of pages and notes can.
const NEAREST: Readonly<Record<string, string>> = { decimalHalfWidth: 'decimal', decimalFullWidth2: 'decimalFullWidth', hex: 'decimal', chicago: 'decimal' }, LOST = ['custom', 'hex', 'chicago'];
function putLevel(to: Bytes, { start = 1, format, text, align = 'start', follow = 'tab', room, restart, legal, tentative, paragraph = {}, character = {} }: ListLevel, index: number, bullet: number, context: WriteContext): void {
  // '%1.' is the number of the first level and a point; the places of the numbers are listed as well. None is of a level below.
  const places: number[] = [];
  let letters = '';
  for (const [piece, level] of limited(text).matchAll(/%([1-9])|[^]/g)) {
    if (level === undefined || format === 'bullet') letters += piece;
    else if (Number(level) <= index + 1 && places.length <= index) places.push((letters += String.fromCharCode(Number(level) - 1)).length);
  }
  const paragraphs = new Bytes(), characters = new Bytes();
  writeParagraph(paragraphs, paragraph, context, { isOfLevel: true, isInRtl: false });
  writeCharacter(characters, { ...character, ...(bullet >= 0 && { bullet, bulletFlags: 1 }) }, context);
  const [papx, chpx] = [paragraphs, characters].map((part) => (part.length > 255 ? new Uint8Array() : part.take())) as [Uint8Array, Uint8Array];
  if (LOST.includes(format)) context.lost('Numbers in a format of their own');
  // A bullet is one letter. More of them are a number that does not count.
  const written = format === 'bullet' && letters.length > 1 ? 'none' : entryOf(NEAREST, format) ?? format;
  to.u32(firstOf(start)).u8(NUMBER_FORMATS.write(written) ?? 0, ALIGNS.indexOf(align) | (legal ? 4 : 0) | (restart !== undefined ? 8 : 0) | (room ? 0x40 : 0) | (tentative ? 0x80 : 0));
  to.u8(...Array.from({ length: MOST_LEVELS }, (_, i) => places[i] ?? 0)).u8(FOLLOWS.indexOf(follow));
  to.u32(...[room?.distance ?? 0, room?.width ?? 0].map((points) => Math.max(0, Math.round(points * 20)))).u8(chpx.length, papx.length, restart ?? 0, 0);
  to.bytes(papx).bytes(chpx).u16(letters.length).text(letters);
}
