// Fields that number what is within the text: LISTNUM (§17.16.5.33) goes on with the lists of the document or one of its own,
// and the older AUTONUM, AUTONUMLGL and AUTONUMOUT (part 4 §14.10.4) count paragraphs by the levels of their headings. Word
// saves no result for any of them.
import { entryOf } from '../../core/entries.ts';
import type { Paragraph } from '../../core/text/text.ts';
import { asNumberFormat } from '../fields/pictures.ts';
import { parseInstruction, type Instruction } from '../fields/instruction.ts';
import type { FieldStart, WordDocument, WordEmbed } from '../model.ts';
import { formatNumber } from './number-format.ts';
import { STANDING_LISTS } from './styles.ts';

const NUMBERING = /^\s*(LISTNUM|AUTONUM(LGL|OUT)?)(?![\w.])/i;

export interface NumberField {
  readonly index: number;                  // in the paragraph's content
  readonly field: Instruction;
  readonly after: boolean;                 // whether there is text before it
}

// Those of a paragraph. Word takes no notice of one within another field, and here one that is deleted does not count either.
export function numberFields({ content }: Paragraph): readonly NumberField[] {
  let found: NumberField[] | undefined, depth = 0, after = false;
  for (const [index, { text, embed, props }] of content.entries()) {
    const type = embed?.type;
    if (type === 'fieldEnd') depth--;
    else if (type === 'fieldStart') {
      const { instruction } = embed as FieldStart, counts = depth++ === 0 && NUMBERING.test(instruction) && !props.deleted && !props.hidden;
      if (counts) (found ??= []).push({ index, field: parseInstruction(instruction), after });
      else after = true;
    } else if (depth === 0 && (text !== undefined ? text.trim() !== '' : SEEN.has(type as WordEmbed['type']))) after = true;
  }
  return found ?? NOTHING;
}
const NOTHING: readonly NumberField[] = [];
const SEEN: ReadonlySet<WordEmbed['type']> = new Set(['drawing', 'math', 'footnote', 'endnote', 'ruby']);

export interface Place {
  readonly list: string;
  readonly level: number;                  // from 0
}

// Where a LISTNUM counts. `own`: the paragraph's own number, `before`: the last one in the paragraph, `last`: in the text.
export function placeOf({ field: { arguments: [name = ''], switches }, after }: NumberField, document: WordDocument, own: Place | undefined, before: (Place & { readonly after: boolean }) | undefined, last: Place | undefined): Place {
  const standing = Object.keys(STANDING_LISTS).find((id) => id.toLowerCase() === name.toLowerCase());
  // A document may have a list of its own by a standing name. Any other name only counts where the paragraph has no number.
  const mine = named(document, name), list = (standing && (mine ?? standing)) ?? own?.list ?? mine ?? last?.list ?? 'NumberDefault', given = Number(switches.get('l'));
  // The first fields of a paragraph each go a level deeper, and so does the first after some text, whose level stays.
  const level = before?.list === list ? before.level + (before.after ? 0 : 1) : own?.list === list ? own.level + 1 : standing || last?.list !== list ? 0 : last.level;
  return { list, level: Math.min(given >= 1 ? given - 1 : level, 8) };
}

function named({ lists, listDefinitions }: WordDocument, name: string): string | undefined {
  return name ? Object.keys(lists).find((id) => entryOf(listDefinitions, entryOf(lists, id)!.definition)?.name?.toLowerCase() === name.toLowerCase()) : undefined;
}

// Paragraphs under headings count for themselves, from one on after each heading that has a number.
export class AutoNumbers {
  #headings: number[] = [];
  #others = 0;

  // `heading`: the level of the paragraph if its style is one of headings, from 1.
  next({ name, switches, formats }: Instruction, heading: number | undefined, language: string | undefined): string {
    if (heading) {
      this.#headings = [...Array.from({ length: heading - 1 }, (_, i) => this.#headings[i] ?? 1), (this.#headings[heading - 1] ?? 0) + 1];
      this.#others = 0;
    } else this.#others++;
    const own = heading ? this.#headings.at(-1)! : this.#others, separator = switches.get('s') || '.';
    const written = (value: number): string => formats.map((format) => asNumberFormat(value, format, { language: language ?? 'en-US' })).find((text) => text !== undefined) ?? String(value);
    if (name === 'AUTONUM') return written(own) + separator;
    if (name === 'AUTONUMLGL') return [...this.#headings, ...(heading ? [] : [own])].map(written).join('.') + (switches.has('e') ? '' : separator);
    const level = heading ? STANDING_LISTS['OutlineDefault']!.levels[heading - 1] : undefined;
    return level ? level.text.replace(/%\d/, formatNumber(own, level.format)) : `${own}.`;
  }
}
