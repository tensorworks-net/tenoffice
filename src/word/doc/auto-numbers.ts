// Before Word 97 there were no lists: each paragraph said itself how it is numbered (ANLD, [MS-DOC] 2.9.6 has the later
// form), and neighbors counted on. Out of these come lists, one for each row of numbered paragraphs.
import { setEntry } from '../../core/entries.ts';
import type { CharacterProps, ParagraphProps } from '../../core/text/properties.ts';
import { decodeBytes } from '../../core/image/charsets.ts';
import type { List, ListDefinition, ListLevel } from '../model.ts';
import type { Font } from './fonts.ts';
import type { Mutable, Prl } from './sprm.ts';
import { NUMBER_FORMATS, paletteColor } from './values.ts';

const DESCRIPTION = 0xc63e, LEVEL = 0x2460;
const BULLET = 11, SKIPPED = 12, MOST = 9; // 1 to 9 are levels of an outline, 10 is a number
const HEAD = 20, FONT = 6, INDENTS = 12, INCLUDES_ABOVE = 4, HANGS = 8, SETS_SMALL = 64, SETS_CAPS = 128;

interface Description {
  readonly key: string;
  readonly includesAbove: boolean;
  readonly before: string;
  readonly after: string;
  readonly level: Omit<ListLevel, 'text'>;
}

// Paragraphs that count together. Those that look different from the first of their level have a list of their own, with the
// same definition, so that the count goes on.
interface Row {
  readonly id: string;
  readonly levels: (Description | undefined)[];
  readonly others: Map<string, { readonly id: string; readonly level: number; readonly description: Description }>;
}

type Going = Map<'bullets' | 'numbers' | 'outline' | 'headings', Row>;

export class AutoNumbers {
  readonly #fonts: readonly Font[];
  readonly #ofStyles: ReadonlyMap<string, readonly Prl[]>;
  readonly #rows: Row[] = [];
  readonly #known = new Map<Uint8Array, Description | undefined>();
  #count = 0;
  // Which rows go on. Bullets are no matter to the numbers around them. An outline may have simple numbers above it. The
  // headings, whose styles say their numbers, go on through all of the document.
  #going: Going = new Map();
  readonly #columns = new Map<number, Going>();

  // `ofStyles`: what the styles say, with those that they are based on.
  constructor(fonts: readonly Font[], ofStyles: ReadonlyMap<string, readonly Prl[]> = new Map()) {
    this.#fonts = fonts;
    this.#ofStyles = ofStyles;
  }

  // What comes next is in this column of a table, where numbers go on from the cell above, or in none.
  column(index?: number): void {
    const headings = this.#going.get('headings'), going: Going = (index !== undefined && this.#columns.get(index)) || new Map();
    if (index === undefined) this.#columns.clear();
    else this.#columns.set(index, going);
    if (headings) going.set('headings', headings);
    this.#going = going;
  }

  // The list of the next paragraph of the text. One that has none ends the row; one whose number is only not shown does
  // not, and has the room for it, in points.
  next(own: readonly Prl[], style?: string): { readonly list?: ParagraphProps['list']; readonly room?: number } | undefined {
    const prls = [...(style === undefined ? [] : this.#ofStyles.get(style) ?? []), ...own];
    const at = prls.findLast(({ code }) => code === LEVEL)?.value[0] ?? 0, value = prls.findLast(({ code }) => code === DESCRIPTION)?.value;
    if (at === SKIPPED) return value && value.length > HEAD && value[3]! & HANGS ? { room: (value[INDENTS]! | (value[INDENTS + 1]! << 8)) / 20 } : undefined;
    const description = value && at > 0 && at <= BULLET ? this.#describe(value, at === BULLET) : undefined;
    const going = this.#going, kind = at === BULLET ? 'bullets' : at > MOST ? 'numbers' : own.some(({ code }) => code === LEVEL) ? 'outline' : 'headings';
    if (!description || kind === 'headings') for (const ended of ['bullets', 'numbers', 'outline'] as const) going.delete(ended);
    if (!description) return undefined;
    const level = at > MOST ? 0 : at - 1, { key } = description;
    let row = going.get(kind) ?? (kind === 'outline' && level > 0 ? going.get('numbers') : undefined);
    if (!row || (level === 0 && kind !== 'headings' && row.levels[0] && row.levels[0].key !== key)) {
      this.#rows.push((row = { id: String(++this.#count), levels: [], others: new Map() }));
    }
    going.set(kind, row);
    if (kind === 'outline' && going.get('numbers') !== row) going.delete('numbers');
    const { id, levels, others } = row;
    if ((levels[level] ??= description).key === key) return { list: { id, level } };
    const name = `${level} ${key}`;
    if (!others.has(name)) others.set(name, { id: String(++this.#count), level, description });
    return { list: { id: others.get(name)!.id, level } };
  }

  result(): { readonly listDefinitions: Record<string, ListDefinition>; readonly lists: Record<string, List> } {
    const listDefinitions: Record<string, ListDefinition> = {}, lists: Record<string, List> = {};
    this.#rows.forEach(({ id, levels, others }, i) => {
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
          const { number, level } = levelOf(description, index);
          numbers[index] = { number, after: description.after };
          return level;
        }),
      });
      setEntry(lists, id, { definition });
      for (const other of others.values()) setEntry(lists, other.id, { definition, overrides: { [other.level]: { level: levelOf(other.description, other.level).level } } });
    });
    return { listDefinitions, lists };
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
        start: word(10), format: isBullet ? 'bullet' : NUMBER_FORMATS.read(format) ?? 'decimal', ...(align && align !== 'start' && { align }), follow: bits & HANGS ? 'tab' : 'space',
        ...(Object.keys(character).length && { character }),
      },
    };
  }
}
