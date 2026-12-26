// The way it was before Word 97: each paragraph says all there is to say about its number, and those that go together count on.
import { entryOf, setEntry } from '../../core/entries.ts';
import type { List, ListDefinition, ListLevel } from '../model.ts';
import { formatNumber } from '../resolve/number-format.ts';
import { characterOf } from './character.ts';
import type { Mutable } from './codec.ts';
import { capture, type Destination, type Group } from './destination.ts';
import { BULLET, codepageOfLabel, LEVELS, toSymbols } from './lists.ts';
import type { Lookup, Reader } from './reader.ts';
import { NOTE_FORMATS } from './values.ts';

// What {\*\pn says of the number of a paragraph.
export interface OldNumber {
  readonly level: number;                  // 1–9 in an outline, 10 for a plain numbered paragraph, 11 for a bullet
  readonly isBullet?: boolean;
  readonly format: string;
  readonly before: string;
  readonly after: string;
  readonly start: number;
  readonly room: { readonly width: number; readonly distance: number };
  readonly align?: 'center' | 'end';
  readonly includes?: boolean;             // the numbers of the levels above
  readonly restarts?: boolean;             // only the section does
  readonly character: Group['character'];
}
const OLD_FORMATS: Readonly<Record<string, string>> = {
  pncard: 'cardinalText', pndec: 'decimal', pnucltr: 'upperLetter', pnucrm: 'upperRoman', pnlcltr: 'lowerLetter', pnlcrm: 'lowerRoman', pnord: 'ordinal', pnordt: 'ordinalText',
  pnaiu: 'aiueoFullWidth', pnaiud: 'aiueo', pnaiueo: 'aiueoFullWidth', pnaiueod: 'aiueo', pniroha: 'irohaFullWidth', pnirohad: 'iroha', pnbidia: 'hebrew1', pnbidib: 'hebrew2',
  ...Object.fromEntries(Object.entries(NOTE_FORMATS).filter(([ending]) => ending.length > 3).map(([ending, format]) => [`pn${ending}`, format])),
};
const OLD_LOOK = /^pn(f|fs|cf|b|i|caps|scaps|strike|ul\w*)$/; // of the number, under the names of the words for text
const SIMPLE = 10, BULLETS = 11, OUTLINE_ROOM = 36;

// `done` is told null for a paragraph that shows no number while its list goes on.
export function oldNumber(reader: Reader, done: (number: OldNumber | null) => void, property: Lookup): Destination {
  const number: Mutable<Omit<OldNumber, 'room'>> = { level: SIMPLE, format: '', before: '', after: '', start: 1, character: {} };
  let isNone = false, width: number | undefined, distance = 0;
  const setLevel = (level: number): void => {
    number.level = Math.min(BULLETS, Math.max(1, level));
    if (number.level === BULLETS) [number.isBullet, number.format] = [true, BULLET];
  };
  reader.setCharacter({});
  return {
    word(word, value) {
      switch (word) {
        case 'pnlvlblt': setLevel(BULLETS); break;
        case 'pnlvlbody': setLevel(SIMPLE); break;
        case 'pnlvlcont': isNone = true; break;
        case 'pnlvl': setLevel(value ?? 1); break;
        case 'pntxtb': reader.enter(capture((text) => { number.before = text; }, () => codepageOfLabel(number.format))); break;
        case 'pntxta': reader.enter(capture((text) => { number.after = text; }, () => codepageOfLabel(number.format))); break;
        case 'pnstart': number.start = value ?? 1; break;
        case 'pnindent': width = (value ?? 0) / 20; break;
        case 'pnsp': distance = (value ?? 0) / 20; break;
        case 'pnqc': number.align = 'center'; break;
        case 'pnqr': number.align = 'end'; break;
        case 'pnprev': number.includes = true; break;
        case 'pnrestart': number.restarts = true; break;
        default: {
          const look = OLD_LOOK.exec(word)?.[1];
          if (look) return property(reader, look, value);
          if (!entryOf(OLD_FORMATS, word)) return false;
          number.format = entryOf(OLD_FORMATS, word)!;
        }
      }
      return true;
    },
    // Some leave the kind of number out where the bullet is said as if it were what is after one.
    close: (group) => done(isNone ? null : { ...number, room: { width: width ?? (number.level > LEVELS ? 0 : OUTLINE_ROOM), distance }, format: number.format || (/[^\s\w().,:;\-]/.test(number.before + number.after) ? 'none' : 'decimal'), character: group.character }),
  };
}

// ---- the lists that come of them ----

type ListOf = { readonly id: string; readonly level: number };

// What counts together is one definition. Where the count starts anew, or a level looks different from before, there is
// another list of it.
interface Row {
  readonly definition: string;
  readonly levels: ListLevel[];
  readonly looks: string[];                // that the levels of the definition have
  readonly places: (Place | undefined)[];  // where each level is
}
interface Place {
  readonly list: string;
  readonly look: string;
  readonly said: number;                   // the start as the paragraph has it
  readonly start: number;                  // as the list has it, for each time that a level above has gone on
  readonly count: number | undefined;
  readonly shown: string;                  // the number, with those above it if it shows them
  readonly pattern: string;                // the same as a list says it: %1.%2
  readonly after: string;
}

// Makes lists of them, as the paragraphs come.
export class OldLists {
  // What the section says of the numbers of an outline: that is so, whatever their paragraphs say.
  readonly outline = new Map<number, OldNumber>();
  readonly #reader: Reader;
  readonly #bullets = new Map<string, string>();
  #numbers: Row | undefined;               // ends at the first paragraph that is in no list
  #outline: Row | undefined;               // does not
  #count = 0;

  constructor(reader: Reader) {
    this.#reader = reader;
  }

  // The list of the next paragraph, which may have none. `saved` is the number that the file shows for programs that cannot
  // count. It tells what no word does: where the count starts anew, and whether the numbers of the levels above are shown.
  next(said: OldNumber | null | undefined, saved: string): ListOf | undefined {
    if (!said) {
      if (said === undefined) this.#numbers = undefined;
      return undefined;
    }
    const number = { ...said, ...this.outline.get(said.level), level: said.level };
    if (number.isBullet) return { id: this.#bullet(number), level: 0 };
    const isSimple = number.level > LEVELS, level = isSimple ? 0 : number.level - 1;
    let row = isSimple ? this.#numbers : this.#outline;
    if (!row || (level === 0 && row.looks[0] !== undefined && row.looks[0] !== lookOf(number, false))) row = this.#begin(isSimple ? 'single' : 'multi');
    if (isSimple) this.#numbers = row;
    else this.#outline = row;
    return { id: this.#place(row, number, level, saved), level };
  }

  #bullet(number: OldNumber): string {
    const look = lookOf(number, false);
    let id = this.#bullets.get(look);
    if (id === undefined) this.#bullets.set(look, (id = this.#define([this.#level(number, '', 0)], 'hybrid')));
    return id;
  }

  #begin(type: ListDefinition['type']): Row {
    const levels: ListLevel[] = [];
    return { definition: this.#define(levels, type), levels, looks: [], places: [] };
  }

  #place({ definition, levels, looks, places }: Row, number: OldNumber, at: number, saved: string): string {
    const last = places[at], above = places.slice(0, at).findLast((place) => place?.count !== undefined), { before, after, format } = number;
    // The number above comes with what is after it, if this one has nothing of its own between them: 1. 1.1 1.1.1
    const joint = before || !above ? before : above.after, own = countIn(saved, before, number), under = above && countIn(saved, above.shown + joint, number);
    // If only one of the two fits what was saved it is that one, or else as the words have it.
    const isUnder = above !== undefined && ((own === undefined) !== (under === undefined) ? under !== undefined : number.includes === true);
    const next = last && (last.count === undefined ? last.start : last.count + 1), startsAnew = !last || (number.level <= LEVELS && last.said !== number.start);
    const count = (isUnder ? under : own) ?? (startsAnew ? number.start : next!), look = lookOf(number, isUnder), front = isUnder ? above.pattern + joint : before;
    let list = last?.list ?? definition, start = last?.start ?? count;
    if (!last || last.look !== look || next !== count) {
      const level = this.#level(number, front, at, count), isFirst = looks[at] === undefined;
      while (levels.length < at) levels.push({ format: 'decimal', text: `%${levels.length + 1}.` });
      if (isFirst) [levels[at], looks[at]] = [level, look];
      if (last) list = this.#add({ definition, overrides: { [at]: { start: count, ...(looks[at] !== look && { level }) } } });
      start = count;
    }
    // Levels above that have not been there yet show where they would begin, and those below begin again.
    for (let i = 0; i < at; i++) places[i] ??= { list: definition, look: '', said: 1, start: 1, count: 0, shown: '1', pattern: `%${i + 1}`, after: '.' };
    for (let i = at + 1; i < places.length; i++) places[i] &&= { ...places[i]!, count: undefined };
    places[at] = { list, look, said: number.start, start, count, shown: `${isUnder ? above.shown + joint : before}${formatNumber(count, format)}`, pattern: `${front}%${at + 1}`, after };
    return list;
  }

  #level({ format, before, after, room, align, character }: OldNumber, front: string, index: number, start?: number): ListLevel {
    const props = characterOf(character, this.#reader), isBullet = format === BULLET, isSymbol = character.fonts?.latin !== undefined && this.#reader.symbolFontOf(character.fonts.latin) !== undefined;
    return {
      format, room, text: isBullet ? (isSymbol ? toSymbols(before) : before) || '•' : `${front}%${index + 1}${after}`, ...(start !== undefined && { start }), ...(align && { align }),
      ...(Object.keys(props).length && { character: props }),
    };
  }

  #define(levels: ListLevel[], type: ListDefinition['type']): string {
    const id = `pn${this.#count + 1}`;
    setEntry(this.#reader.listDefinitions, id, { ...(type && { type }), levels });
    return this.#add({ definition: id });
  }
  #add(list: List): string {
    const id = `pn${++this.#count}`;
    setEntry(this.#reader.lists, id, list);
    return id;
  }
}

const lookOf = ({ start: _, restarts: _1, level: _2, includes: _3, ...look }: OldNumber, isUnder: boolean): string => `${isUnder} ${JSON.stringify(look)}`;

// The number in what the file shows, if that is all there is besides `front` and what comes after it.
function countIn(saved: string, front: string, { after, format }: OldNumber): number | undefined {
  const [head, tail] = [front.trimStart(), after.trimEnd()], text = saved.slice(head.length, saved.length - tail.length);
  if (!text || saved.length <= head.length + tail.length || !saved.startsWith(head) || !saved.endsWith(tail)) return undefined;
  return format === 'decimal' ? (/^\d{1,6}$/.test(text) ? Number(text) : undefined) : numbersOf(format).get(text);
}

const MANY = 1000, known = new Map<string, ReadonlyMap<string, number>>();
function numbersOf(format: string): ReadonlyMap<string, number> {
  let numbers = known.get(format);
  if (!numbers) known.set(format, (numbers = new Map(Array.from({ length: MANY }, (_, i): [string, number] => [formatNumber(MANY - i, format), MANY - i]))));
  return numbers;
}
