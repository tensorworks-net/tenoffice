// The style sheet ([MS-DOC] 2.9.271): every style's name and relations, and its formatting as lists of modifications like
// those of the text itself.
import { entryOf, setEntry } from '../../core/entries.ts';
import { Reader } from '../../core/image/reader.ts';
import { decodeText } from '../../core/package/codepage.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import type { RowProps, Style, StyleCondition, TableCondition, WordDocument } from '../model.ts';
import { readCharacter, characterProps, type StyleSwitch } from './character.ts';
import type { Dialect } from './characters.ts';
import type { ReadContext } from './context.ts';
import { readLatent } from './latent.ts';
import { numbersOf, readParagraph, type Below } from './paragraph.ts';
import { readRow } from './row.ts';
import type { Mutable, Prl } from './sprm.ts';
import { DEFAULT_FONT, FIXED, NO_LIST, NORMAL, NORMAL_TABLE, STYLE_NAMES, USER_STYLE } from './style-names.ts';

export interface Head {
  readonly id: string;
  readonly number: number;                 // sti
  readonly base: number;                   // istd, of this and of the next
  readonly next: number;
  readonly link: number;
  readonly formatting: readonly Uint8Array[];
  readonly style: Mutable<Style>;
}

export interface StyleHeads {
  readonly heads: readonly (Head | undefined)[];
  readonly fonts: readonly number[];       // of the document's defaults, by number: latin, East Asian, other, complex
  readonly latent?: string;
}

export interface StyleSheet extends Pick<WordDocument, 'styles' | 'defaults'> {
  readonly below: (id: string | undefined) => Below;
  readonly isOn: (paragraph: string | undefined) => StyleSwitch; // what a paragraph's style and one of characters come to
  readonly font: (paragraph: string | undefined, character: string | undefined) => string | undefined;
}

export const TYPES = [undefined, 'paragraph', 'character', 'table', 'list'] as const, NO_STYLE = 0xfff;
const DEFAULTS: readonly number[] = [NORMAL, DEFAULT_FONT, NORMAL_TABLE, NO_LIST];
// Bits of GRFSTD (2.9.111) that the model has no place for.
export const EXTRAS = [[1, 'autoRedefine'], [2, 'hidden'], [0x40, 'personal'], [0x10, 'personalCompose'], [0x20, 'personalReply']] as const;
export const HIDDEN = 0x100, LOCKED = 0x200, UNHIDE = 0x800, QUICK = 0x1000;

// ---- names and relations ----

// 'heading 1' → 'Heading1', as Word makes them.
export function styleId(name: string, used: { has(id: string): boolean }): string {
  const base = name.replace(/(?:^|[^\p{L}\p{N}]+)([\p{L}\p{N}]?)/gu, (_, next: string) => next.toUpperCase()) || 'Style';
  let id = base;
  for (let i = 1; used.has(id); i++) id = `${base}${i}`;
  return id;
}

// `codepage`: that of the names, before they were Unicode.
export function readStyleHeads(data: Uint8Array | undefined, codepage?: number): StyleHeads {
  const heads: (Head | undefined)[] = [];
  if (!data || data.length < 2) return { heads, fonts: [] };
  const reader = new Reader(data), size = reader.u16();
  if (size < 4 || size > reader.left) return { heads, fonts: [] };
  const info = reader.sub(size);
  const count = info.u16(), baseSize = info.u16(), used = new Set<string>();
  info.skip(Math.min(2, info.left));
  const known = info.left >= 6 ? info.u16() : 0;
  info.skip(Math.min(4, info.left));
  const fonts: number[] = [];
  while (fonts.length < 4 && info.left > 1) fonts.push(info.u16());
  const latent = info.left > 4 ? readLatent(info, known) : undefined;
  for (let i = 0; i < count && reader.left > 1; i++) {
    const size = reader.u16();
    heads.push(size ? readHead(reader.bytes(Math.min(size, reader.left)), baseSize, codepage, latent !== undefined, i, used) : undefined);
    if (size & 1 && reader.left) reader.skip(1);
  }
  return { heads, fonts, ...(latent !== undefined && { latent }) };
}

function readHead(data: Uint8Array, baseSize: number, codepage: number | undefined, hasPriorities: boolean, index: number, used: Set<string>): Head | undefined {
  const reader = new Reader(data);
  try {
    const first = reader.u16(), second = reader.u16(), third = reader.u16(), bits = baseSize >= 10 ? reader.skip(2).u16() : 0;
    const type = TYPES[second & 15], said = first & 0xfff, number = said === USER_STYLE ? FIXED[index] ?? said : said;
    if (!type) return undefined;
    const link = baseSize >= 18 ? reader.u16() & 0xfff : 0, priority = baseSize >= 18 && hasPriorities ? reader.skip(4).u16() >> 4 : 0;
    reader.seek(baseSize);
    const written = codepage === undefined ? decodeText(reader.bytes(reader.u16() * 2), 1200) : decodeText(reader.bytes(reader.u8()), codepage);
    reader.skip(codepage === undefined ? 2 : 1);
    const formatting: Uint8Array[] = [];
    for (let i = third & 15; i > 0 && reader.left > 1; i--) {
      if (reader.at & 1) reader.skip(1);
      formatting.push(reader.bytes(Math.min(reader.u16(), reader.left)));
    }
    const [own = '', ...aliases] = written.split(','), name = STYLE_NAMES[number] ?? own, id = styleId(name, used);
    used.add(id);
    return {
      id, number, base: second >> 4, next: third >> 4, link, formatting,
      style: {
        type, name, ...(DEFAULTS.includes(number) && { default: true }), ...(number >= STYLE_NAMES.length && { custom: true }),
        ...(aliases.length && { aliases: aliases.join(',') }), ...(priority && { priority }), ...(bits & HIDDEN && { hidden: true }),
        ...(bits & UNHIDE && { unhideWhenUsed: true }), ...(bits & QUICK && { quick: true }), ...(bits & LOCKED && { locked: true }),
        ...(bits & 0x73 && { extra: EXTRAS.filter(([bit]) => bits & bit).map(([, element]) => `<w:${element}/>`).join('') }),
      },
    };
  } catch (error) {
    if (error instanceof RangeError) return undefined;
    throw error;
  }
}

// What formatting refers to styles by. Default ones are not mentioned, as nowhere in the model.
export const styleIds = ({ heads }: StyleHeads): (string | undefined)[] => heads.map((head) => (head?.style.default ? undefined : head?.id));

// ---- formatting ----

export const CONDITIONS: Readonly<Record<number, TableCondition>> = {
  0x1: 'firstRow', 0x2: 'lastRow', 0x4: 'firstColumn', 0x8: 'lastColumn', 0x10: 'oddColumns', 0x20: 'evenColumns', 0x40: 'oddRows', 0x80: 'evenRows',
  0x100: 'northEast', 0x200: 'northWest', 0x400: 'southEast', 0x800: 'southWest',
};
export const CONDITIONAL = { character: 0xca85, paragraph: 0xc666, table: 0xd66a } as const;

const some = <K extends string, T extends object>(key: K, props: T): { readonly [Key in K]?: T } =>
  (Object.keys(props).length ? { [key]: props } : {}) as { readonly [Key in K]?: T };

export function readStyles({ heads, fonts }: StyleHeads, context: ReadContext, { prls: prlsOf, characterPrls }: Pick<Dialect, 'prls' | 'characterPrls'>): StyleSheet {
  const styles: Record<string, Style> = {}, byId = new Map(heads.flatMap((head) => (head ? [[head.id, head] as const] : [])));
  const belows = new Map<Head, Below>(), resolved = new Map<string, CharacterProps>();

  // All a style has with what it is based on. Styles that are based on each other in a circle end where it closes.
  const characterOf = (id: string | undefined, depth = 0): CharacterProps => {
    const head = id === undefined ? undefined : byId.get(id), base = head && heads[head.base];
    if (!head || depth > 50) return {};
    let props = resolved.get(head.id);
    if (!props) resolved.set(head.id, (props = { ...characterOf(base?.id, depth + 1), ...entryOf(styles, head.id)?.character }));
    return props;
  };
  const switches = (paragraph: string | undefined): StyleSwitch => (character, key, on) =>
    (characterOf(paragraph)[key] === on) !== (character !== undefined && characterOf(character)[key] === on);
  const belowOf = (head: Head | undefined): Below => (head && belows.get(head)) ?? {};

  const read = (head: Head): void => {
    if (entryOf(styles, head.id)) return;
    const base = head.base === NO_STYLE ? undefined : heads[head.base], next = heads[head.next], linked = head.link ? heads[head.link] : undefined;
    const own = setEntry(styles, head.id, {
      ...head.style, ...(base && base !== head && base.style.type === head.style.type && { basedOn: base.id }), ...(next && next !== head && head.style.type !== 'character' && { next: next.id }),
      ...(linked && linked !== head && { linked: linked.id }),
    } as Mutable<Style>);
    if (base) read(base);
    const { type } = head.style, isOn = switches(base?.id);
    const [table, paragraph, character] = type === 'paragraph' ? [undefined, ...head.formatting] : type === 'character' ? [undefined, undefined, ...head.formatting]
      : type === 'table' ? head.formatting : [undefined, head.formatting[0], undefined];
    const looks = (prls: { readonly character: readonly Prl[]; readonly paragraph: readonly Prl[]; readonly table: readonly Prl[] }): StyleCondition => {
      const { props, raw } = readParagraph(prls.paragraph, context, belowOf(base)), row = readRow(prls.table, context);
      if (type === 'paragraph') {
        const { rtl } = props, below = belowOf(base);
        belows.set(head, { ...below, ...(rtl !== undefined && { rtl }), raw: { ...below.raw, ...numbersOf(raw) } });
      }
      return {
        ...some('paragraph', props), ...some('character', characterProps(readCharacter(prls.character, context, isOn))),
        ...some('table', row.table), ...some('row', row.row as RowProps), ...some('cell', row.cell),
      };
    };
    const prls = {
      character: character ? characterPrls(character) : [], paragraph: paragraph && paragraph.length > 2 ? prlsOf(paragraph.subarray(2)) : [], table: table ? prlsOf(table) : [],
    };
    Object.assign(own, looks(prls));
    if (type !== 'table') return;

    const conditional = new Map<TableCondition, Record<keyof typeof CONDITIONAL, readonly Prl[]>>();
    for (const kind of ['table', 'paragraph', 'character'] as const) {
      for (const { code, value } of prls[kind]) {
        const condition = code === CONDITIONAL[kind] && value.length >= 2 ? CONDITIONS[value[0]! | (value[1]! << 8)] : undefined;
        if (!condition) continue;
        if (!conditional.has(condition)) conditional.set(condition, { character: [], paragraph: [], table: [] });
        const parts = conditional.get(condition)!;
        parts[kind] = [...parts[kind], ...prlsOf(value.subarray(2))];
      }
    }
    if (conditional.size) own.conditions = Object.fromEntries([...conditional].map(([condition, parts]) => [condition, looks(parts)]));
  };
  for (const head of heads) if (head) read(head);
  if (!Object.values(styles).some((style) => style.type === 'paragraph' && style.default)) styles['Normal'] ??= { type: 'paragraph', name: 'Normal', default: true };

  const normal = heads.find((head) => head?.number === NORMAL);
  const names = { latin: fonts[0], eastAsian: fonts[1], other: fonts[2], complex: fonts[3] };
  const font = Object.fromEntries(Object.entries(names).flatMap(([slot, number]) => { const name = number === undefined ? undefined : context.fonts[number]; return name ? [[slot, name]] : []; }));
  return {
    styles, defaults: { character: Object.keys(font).length ? { font } : {}, paragraph: {} },
    below: (id) => belowOf(id === undefined ? normal : byId.get(id)), isOn: (paragraph) => switches(paragraph ?? normal?.id),
    font: (paragraph, character) => characterOf(character).font?.latin ?? characterOf(paragraph ?? normal?.id).font?.latin ?? font['latin'],
  };
}

// What paragraph styles say about paragraphs, after what those say that they are based on.
export function paragraphPrls({ heads }: StyleHeads, prlsOf: (grpprl: Uint8Array) => readonly Prl[]): ReadonlyMap<string, readonly Prl[]> {
  const known = new Map<string, readonly Prl[]>();
  const of = (head: Head | undefined, depth: number): readonly Prl[] => {
    if (!head || depth > 50) return [];
    let prls = known.get(head.id);
    if (!prls) known.set(head.id, (prls = [...of(heads[head.base], depth + 1), ...prlsOf((head.formatting[0] ?? new Uint8Array()).subarray(2))]));
    return prls;
  };
  for (const head of heads) if (head?.style.type === 'paragraph') of(head, 0);
  return known;
}
