// Numbers that HTML has no way to say, such as 1.1 and (a), in the way of Word: an item says which level of which list it is,
// `mso-list: l0 level2 lfo1`, and the style sheet has the levels. Others show the lists that the items stand in.
import { toHex, resolveColor } from '../../core/color.ts';
import { entryOf } from '../../core/entries.ts';
import { cssString } from '../../core/html/write.ts';
import type { ListLevel, WordDocument } from '../model.ts';
import { styleSheet, type Label } from '../resolve/index.ts';
import { WORD_FORMATS } from './word-numbers.ts';
import { points } from './write-look.ts';

const NAMES = new Map(Object.entries(WORD_FORMATS).filter(([name]) => name !== 'image').map(([name, format]) => [format, name]));
const SUFFIXES = { tab: undefined, space: 'space', nothing: 'none' } as const, SIDES = { start: undefined, center: 'center', end: 'right' } as const;

export class WordLists {
  readonly #document: WordDocument;
  readonly #definitions = new Map<string, { readonly name: string; readonly levels: readonly ListLevel[] }>();
  readonly #uses = new Map<string, string>(); // by the list of the document

  constructor(document: WordDocument) { this.#document = document; }

  // What an item says of itself.
  of({ list: id }: Label, level: number): string | undefined {
    const { lists, listDefinitions } = this.#document, { definition = '', overrides = {} } = entryOf(lists, id) ?? {}, levels = entryOf(listDefinitions, definition)?.levels;
    if (!levels?.[level]) return undefined;
    // Lists with a common definition count together, unless one of them has a look of its own.
    const isOwn = Object.values(overrides).some((own) => own.level), key = isOwn ? `${definition} ${id}` : definition;
    let made = this.#definitions.get(key), use = this.#uses.get(id);
    if (!made) this.#definitions.set(key, (made = { name: `l${this.#definitions.size}`, levels: levels.map((own, i) => overrides[i]?.level ?? own) }));
    if (!use) this.#uses.set(id, (use = `lfo${this.#uses.size + 1}`));
    return `${made.name} level${level + 1} ${use}`;
  }

  // The rules for the lists that something was said of.
  css(): string {
    return [...this.#definitions.values()].flatMap(({ name, levels }, i) => [`@list ${name}{mso-list-id:${i + 1};mso-list-type:hybrid}`, ...levels.map((level, at) => `@list ${name}:level${at + 1}{${this.#level(level)}}`)]).join('\n');
  }

  #level({ start = 1, format, text, legal, follow = 'tab', align = 'start', paragraph: { indentStart, indentFirst } = {}, character: { font, bold, italic, size, color } = {} }: ListLevel): string {
    const family = font?.symbol ?? font?.latin, said: Readonly<Record<string, string | undefined>> = {
      'mso-level-start-at': start === 1 ? undefined : String(start), 'mso-level-number-format': NAMES.get(format), 'mso-level-text': cssString(text), 'mso-level-legal-format': legal ? 'yes' : undefined,
      'mso-level-suffix': SUFFIXES[follow], 'mso-level-number-position': SIDES[align], 'margin-left': indentStart === undefined ? undefined : points(indentStart), 'text-indent': indentFirst === undefined ? undefined : points(indentFirst),
      'font-family': family === undefined ? undefined : cssString(family), 'font-size': size === undefined ? undefined : points(size), 'font-weight': bold ? 'bold' : undefined, 'font-style': italic ? 'italic' : undefined,
      color: color && !('auto' in color) ? `#${toHex(resolveColor(color, styleSheet(this.#document).colors))}` : undefined,
    };
    return Object.entries(said).flatMap(([name, value]) => (value === undefined ? [] : [`${name}:${value}`])).join(';');
  }
}
