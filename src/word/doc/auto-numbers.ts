// Before Word 97 there were no lists: each paragraph said itself how it is numbered (ANLD, [MS-DOC] 2.9.6 has the later
// form), and neighbors counted on. Out of these come lists, one for each row of numbered paragraphs.
import { setEntry } from '../../core/entries.ts';
import type { CharacterProps, ParagraphProps } from '../../core/text/properties.ts';
import { decodeBytes } from '../../core/image/charsets.ts';
import type { List, ListDefinition, ListLevel, Style } from '../model.ts';
import type { Font } from './fonts.ts';
import type { Mutable, Prl } from './sprm.ts';
import { NUMBER_FORMATS, paletteColor } from './values.ts';

const DESCRIPTION = 0xc63e, LEVEL = 0x2460;
const SIMPLE = 10, BULLET = 11, SKIPPED = 12; // 1 to 9 are levels of an outline
const HEAD = 20, FONT = 6, INDENTS = 12, INCLUDES_ABOVE = 4, HANGS = 8, SETS_SMALL = 64, SETS_CAPS = 128;

interface Description {
  readonly key: string;
  readonly includesAbove: boolean;
  readonly before: string;
  readonly after: string;
  readonly level: Omit<ListLevel, 'text'>;
}

type ListOf = NonNullable<ParagraphProps['list']>;

// Paragraphs that count together. Those that look different from the first of their level have a list of their own, with the
// same definition, so that the count goes on.
interface Row {
  readonly id: string;
  readonly levels: (Description | undefined)[];
  readonly styles: (string | undefined)[]; // that the levels belong to
  readonly others: Map<string, { readonly id: string; readonly level: number; readonly description: Description }>;
}

type Going = Map<'bullets' | 'numbers' | 'outline', Row>;

export class AutoNumbers {
  readonly #fonts: readonly Font[];
  readonly #ofStyles: ReadonlyMap<string, readonly Prl[]>;
  readonly #lists = new Map<string, ListOf>();
  readonly #rows: Row[] = [];
  readonly #known = new Map<Uint8Array, Description | undefined>();
  #count = 0;
  // Which rows go on. Bullets are no matter to the numbers around them. An outline may have simple numbers above it.
  #going: Going = new Map();
  readonly #columns = new Map<number, Going>();
  // The styles of headings say their numbers, which go on through all of the document.
  #headings: Row | undefined;

  // `ofStyles`: what the styles say, with those that they are based on. An outline and bullets are lists of the style. Simple
  // numbers begin again after other text, so that each paragraph has to say its list.
  constructor(fonts: readonly Font[], ofStyles: ReadonlyMap<string, readonly Prl[]> = new Map()) {
    this.#fonts = fonts;
    this.#ofStyles = ofStyles;
    for (const [style, prls] of ofStyles) {
      const { at, description } = this.#numberOf(prls), level = at === BULLET ? 0 : at - 1;
      if (!description || at === SIMPLE) continue;
      const row = at === BULLET ? this.#rows.find((other) => other !== this.#headings && other.levels[0]!.key === description.key) ?? this.#begin() : this.#headings ??= this.#begin();
      if (!row.levels[level]) row.styles[level] = style;
      this.#lists.set(style, this.#place(row, level, description));
    }
  }

  // The styles with their lists.
  withLists(styles: Readonly<Record<string, Style>>): Record<string, Style> {
    return Object.fromEntries(Object.entries(styles).map(([id, style]) => {
      const list = this.#lists.get(id) ?? null, below = (style.basedOn !== undefined && this.#lists.get(style.basedOn)) || null;
      return [id, list?.id === below?.id && list?.level === below?.level ? style : { ...style, paragraph: { ...style.paragraph, list } }];
    }));
  }

  // What comes next is in this column of a table, where numbers go on from the cell above, or in none.
  column(index?: number): void {
    this.#going = (index !== undefined && this.#columns.get(index)) || new Map();
    if (index === undefined) this.#columns.clear();
    else this.#columns.set(index, this.#going);
  }

  // The list of the next paragraph of the text, where it is not the one of its style. One that has none ends the row; one whose
  // number is only not shown does not, and has the room for it, in points.
  next(own: readonly Prl[], style?: string): { readonly list?: ListOf | null; readonly room?: number } | undefined {
    const { at, value, description } = this.#numberOf([...(style === undefined ? [] : this.#ofStyles.get(style) ?? []), ...own]);
    const isOwn = own.some(({ code }) => code === LEVEL), isOfHeading = !isOwn && at < SIMPLE, hasList = style !== undefined && this.#lists.has(style), going = this.#going;
    if (at === SKIPPED) return { ...(hasList && { list: null }), ...(value && value.length > HEAD && value[3]! & HANGS && { room: (value[INDENTS]! | (value[INDENTS + 1]! << 8)) / 20 }) };
    if (!description || isOfHeading) going.clear();
    if (!description) return hasList ? { list: null } : undefined;
    if (hasList && !isOwn && !own.some(({ code }) => code === DESCRIPTION)) return undefined;
    const level = at < SIMPLE ? at - 1 : 0;
    if (isOfHeading) return { list: this.#place(this.#headings ??= this.#begin(), level, description) };
    const kind = at === BULLET ? 'bullets' : at === SIMPLE ? 'numbers' : 'outline';
    let row = going.get(kind) ?? (kind === 'outline' && level > 0 ? going.get('numbers') : undefined);
    if (!row || (level === 0 && row.levels[0] && row.levels[0].key !== description.key)) row = this.#begin();
    going.set(kind, row);
    if (kind === 'outline' && going.get('numbers') !== row) going.delete('numbers');
    return { list: this.#place(row, level, description) };
  }

  #begin(): Row {
    const row: Row = { id: String(++this.#count), levels: [], styles: [], others: new Map() };
    this.#rows.push(row);
    return row;
  }

  #place({ id, levels, others }: Row, level: number, description: Description): ListOf {
    const { key } = levels[level] ??= description, name = `${level} ${description.key}`;
    if (key === description.key) return { id, level };
    if (!others.has(name)) others.set(name, { id: String(++this.#count), level, description });
    return { id: others.get(name)!.id, level };
  }

  result(): { readonly listDefinitions: Record<string, ListDefinition>; readonly lists: Record<string, List> } {
    const listDefinitions: Record<string, ListDefinition> = {}, lists: Record<string, List> = {};
    this.#rows.forEach(({ id, levels, styles, others }, i) => {
      const definition = String(i), numbers: { readonly number: string; readonly after: string }[] = [];
      // The number of the level above comes with what is after it, if this one has nothing of its own between them: 1. 1.1 1.1.1
      const levelOf = ({ before, after, includesAbove, level }: Description, index: number): { readonly number: string; readonly level: ListLevel } => {
        const above = includesAbove ? numbers.slice(0, index).findLast(Boolean) : undefined, number = `${above ? above.number + (before ? '' : above.after) : ''}${before}%${index + 1}`;
        return { number, level: { ...level, text: level.format === 'bullet' ? after : number + after } };
      };
      setEntry(listDefinitions, definition, {
        type: levels.length > 1 ? 'multi' : 'single',
        levels: Array.from(levels, (description, index): ListLevel => {
          if (!description) return { format: 'none', text: '' };
          const { number, level } = levelOf(description, index), style = styles[index];
          numbers[index] = { number, after: description.after };
          return style === undefined ? level : { ...level, style };
        }),
      });
      setEntry(lists, id, { definition });
      for (const other of others.values()) setEntry(lists, other.id, { definition, overrides: { [other.level]: { level: levelOf(other.description, other.level).level } } });
    });
    return { listDefinitions, lists };
  }

  // The last that is said, also if it is none.
  #numberOf(prls: readonly Prl[]): { readonly at: number; readonly value: Uint8Array | undefined; readonly description: Description | undefined } {
    const at = prls.findLast(({ code }) => code === LEVEL)?.value[0] ?? 0, value = prls.findLast(({ code }) => code === DESCRIPTION)?.value;
    return { at, value, description: value && at > 0 && at <= BULLET ? this.#describe(value, at === BULLET) : undefined };
  }

  #describe(value: Uint8Array, isBullet: boolean): Description | undefined {
    if (!this.#known.has(value)) this.#known.set(value, value.length > HEAD ? this.#read(value, isBullet) : undefined);
    return this.#known.get(value);
  }

  #read(value: Uint8Array, isBullet: boolean): Description {
    const word = (at: number): number => value[at]! | (value[at + 1]! << 8);
    const [format, before, after, bits, looks, color] = [value[0]!, value[1]!, value[2]!, value[3]!, value[4]!, value[5]!];
    const font = this.#fonts[word(FONT)], size = word(8), charset = font?.charset ?? 0;
    const text = (from: number, length: number): string => decodeBytes(value.subarray(HEAD + from, HEAD + from + length), charset).text;
    const character: Mutable<CharacterProps> = {
      ...(bits & 16 && { bold: (looks & 8) !== 0 }), ...(bits & 32 && { italic: (looks & 16) !== 0 }),
      ...(bits & (SETS_SMALL | SETS_CAPS) && { caps: looks & 64 ? 'all' : looks & 32 ? 'small' : 'none' }), ...(size && { size: size / 2 }), ...(color >> 3 && { color: paletteColor(color >> 3) }),
      ...(font?.name && (isBullet || word(FONT)) && { font: { latin: font.name, other: font.name } }),
    };
    const align = (['start', 'center', 'end'] as const)[bits & 3];
    return {
      // The indents, which the paragraph has as well, make no difference, nor does the number of a font that is not there.
      key: Array.from(value).map((byte, index) => ((index >= INDENTS && index < INDENTS + 4) || (!font && index >= FONT && index < FONT + 2) ? 0 : byte)).join(), includesAbove: (bits & INCLUDES_ABOVE) !== 0, before: isBullet ? '' : text(0, before), after: isBullet ? text(0, Math.max(1, before)) : text(before, after),
      level: {
        start: word(10), format: isBullet ? 'bullet' : NUMBER_FORMATS.read(format) ?? 'decimal', ...(align && align !== 'start' && { align }), room: { width: word(INDENTS) / 20, distance: word(INDENTS + 2) / 20 },
        ...(Object.keys(character).length && { character }),
      },
    };
  }
}
