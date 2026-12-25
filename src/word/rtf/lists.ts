// Lists: the table of definitions, the table of lists that are made from them, and the way it was before Word 97, when each
// paragraph said all there was to say about its number.
import { entryOf, setEntry } from '../../core/entries.ts';
import { equal } from '../../core/equal.ts';
import type { List, ListDefinition, ListLevel } from '../model.ts';
import { characterOf } from './character.ts';
import type { Mutable } from './codec.ts';
import { paragraphOf } from './paragraph.ts';
import { capture, type Destination, type Group } from './destination.ts';
import type { Lookup, Reader } from './reader.ts';
import { formatOfNumber, NOTE_FORMATS } from './values.ts';

const BULLET = 'bullet', ALIGN = ['start', 'center', 'end'] as const, FOLLOW = ['tab', 'space', 'nothing'] as const;
const LEVELS = 9;

// ---- levels ----

// `\'06\'00.\'01.\'02.;`: how long it is, and small numbers where the numbers of the levels go.
function levelText(coded: string): string {
  const length = coded.charCodeAt(0) || 0, text = coded.slice(1, 1 + length);
  // Word's own signs for the two hyphens that lines do not end at like others.
  return text.replace(/[\0-\x08\x1e\x1f]/g, (found) => (found === '\x1e' ? '\u2011' : found === '\x1f' ? '\u00ad' : `%${found.charCodeAt(0) + 1}`));
}

function listLevel(reader: Reader, property: Lookup, done: (level: ListLevel) => void): Destination {
  const level: Mutable<ListLevel> = { start: 1, format: 'decimal', text: '' };
  let picture: number | undefined;
  reader.setCharacter({});
  reader.setParagraph({});
  return {
    word(word, value = 0) {
      switch (word) {
        case 'levelnfc': case 'levelnfcn': level.format = formatOfNumber(value); break;
        case 'leveljc': case 'leveljcn': if (value) level.align = ALIGN[value] ?? 'start'; else delete level.align; break;
        case 'levelfollow': if (value) level.follow = FOLLOW[value] ?? 'tab'; break;
        case 'levelstartat': level.start = value; break;
        case 'levelnorestart': if (value) level.restart = 0; break;
        case 'levellegal': if (value) level.legal = true; break;
        case 'lvltentative': level.tentative = true; break;
        case 'levelpicture': picture = value; break;
        case 'leveltext': reader.enter(capture((text) => { level.text = levelText(text); }, () => codepageOfLabel(level.format))); break;
        case 'levelnumbers': reader.enter({ word: () => false }); break;
        case 'levelold': case 'levelprev': case 'levelprevspace': case 'levelspace': case 'levelindent': case 'levelpicturenosize': break;
        default: return property(reader, word, value);
      }
      return true;
    },
    close(group) {
      const { style, ...paragraph } = paragraphOf(group.paragraph, reader), { shading, ...said } = characterOf(group.character, reader);
      // Word 2000 says of every level that it is black on black (\chshdng0\chcfpat1\chcbpat1), and shows nothing of it.
      const character = { ...said, ...(shading && !equal(shading.fill, shading.color) && { shading }) };
      const font = group.character.fonts?.latin;
      if (level.format === 'bullet') level.text = level.text.replace(/%[1-9]/g, ''); // some have a place for a number that there is not
      if (level.format === 'bullet' && font !== undefined && reader.symbolFontOf(font) !== undefined) level.text = toSymbols(level.text);
      const shown = picture === undefined ? undefined : reader.listPictures[picture];
      done({ ...level, ...(style !== undefined && { style }), ...shown, ...(Object.keys(paragraph).length && { paragraph }), ...(Object.keys(character).length && { character }) });
    },
  };
}

// Bullets are single bytes, whatever the document's code page.
const codepageOfLabel = (format: string | undefined): number | undefined => (format === BULLET ? 1252 : undefined);

// A bullet from a font of symbols, whose letters have codes of their own.
export const toSymbols = (text: string): string => text.replace(/[\x21-\xff]/g, (letter) => String.fromCharCode(0xf000 + letter.charCodeAt(0)));

// ---- the tables ----

// A list has one level or nine. Those that nothing is known of are written so.
export const NO_LEVEL: ListLevel = { start: 0, format: 'none', text: '', follow: 'nothing' };

export function listEntry(reader: Reader, property: Lookup): Destination {
  const levels: ListLevel[] = [], definition: Mutable<Partial<ListDefinition>> = {};
  let id = 0, styled: number | undefined, isSimple = false;
  return {
    word(word, value = 0) {
      switch (word) {
        case 'listid': id = value; break;
        case 'listtemplateid': break;
        case 'listsimple': isSimple = value !== 0; break;
        case 'listhybrid': definition.type = 'hybrid'; break;
        case 'listrestarthdn': if (value) definition.restartAfterBreak = true; break;
        case 'liststyleid': styled = value; break;
        case 'listname': reader.enter(capture((text) => { const name = text.replace(/;$/, '').trim(); if (name) definition.name = name; })); break;
        case 'liststylename': reader.enter(capture((text) => { const name = text.replace(/;$/, '').trim(); if (name) definition.styleLink = name; })); break;
        case 'listlevel': reader.enter(listLevel(reader, property, (level) => { if (levels.length < LEVELS) levels.push(level); })); break;
        default: return false;
      }
      return true;
    },
    close() {
      while (levels.length > 1 && equal(levels.at(-1), NO_LEVEL)) levels.pop();
      // By the names of its styles, for now; settle.ts knows their ids.
      reader.rawLists.set(id, { definition: { type: isSimple ? 'single' : 'multi', ...definition, code: hex(id), levels: styled === undefined ? levels : [] }, ...(styled !== undefined && { styled }) });
    },
  };
}
const hex = (id: number): string => (id >>> 0).toString(16).toUpperCase().padStart(8, '0');

// The lists that paragraphs name by a number.
export function overrideEntry(reader: Reader, property: Lookup): Destination {
  const overrides: Record<number, { readonly start?: number; readonly level?: ListLevel }> = {};
  let id = 0, number = 0, next = 0;
  return {
    word(word, value = 0) {
      switch (word) {
        case 'listid': id = value; break;
        case 'ls': number = value; break;
        case 'listoverridecount': break;
        case 'lfolevel': reader.enter(override(reader, property, next++, overrides)); break;
        default: return false;
      }
      return true;
    },
    close() {
      reader.listNumbers.add(number);
      reader.overrides.set(number, { list: id, overrides });
    },
  };
}

function override(reader: Reader, property: Lookup, index: number, overrides: Record<number, { readonly start?: number; readonly level?: ListLevel }>): Destination {
  let start: number | undefined, starts = false, formats = false, level: ListLevel | undefined;
  return {
    word(word, value) {
      switch (word) {
        case 'listoverridestartat': starts = value !== 0; break;
        case 'listoverrideformat': formats = value !== 0; break;
        case 'levelstartat': start = value; break;
        case 'listlevel': reader.enter(listLevel(reader, property, (read) => { level = read; })); break;
        default: return false;
      }
      return true;
    },
    close() {
      const from = start ?? level?.start;
      if (index < LEVELS && (starts || formats)) overrides[index] = { ...(starts && from !== undefined && { start: from }), ...(formats && level && { level }) };
    },
  };
}

// ---- before Word 97 ----

// What {\*\pn says of the number of a paragraph.
export interface OldNumber {
  readonly level: number;                  // 1–9 in an outline, 10 for a plain numbered paragraph
  readonly isBullet?: boolean;
  readonly format: string;
  readonly before: string;
  readonly after: string;
  readonly start: number;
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
const SIMPLE = 10, OUTLINE = 11;

// `done` is told null for a paragraph that shows no number while its list goes on.
export function oldNumber(reader: Reader, done: (number: OldNumber | null) => void, property: Lookup): Destination {
  const number: Mutable<OldNumber> = { level: SIMPLE, format: '', before: '', after: '', start: 1, character: {} };
  let isNone = false;
  reader.setCharacter({});
  return {
    word(word, value) {
      switch (word) {
        case 'pnlvlblt': number.isBullet = true; number.format = BULLET; number.level = OUTLINE; break;
        case 'pnlvlbody': number.level = SIMPLE; break;
        case 'pnlvlcont': isNone = true; break;
        case 'pnlvl': number.level = Math.min(LEVELS, Math.max(1, value ?? 1)); break;
        case 'pntxtb': reader.enter(capture((text) => { number.before = text; }, () => codepageOfLabel(number.format))); break;
        case 'pntxta': reader.enter(capture((text) => { number.after = text; }, () => codepageOfLabel(number.format))); break;
        case 'pnstart': number.start = value ?? 1; break;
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
    close: (group) => done(isNone ? null : { ...number, format: number.format || (/[^\s\w().,:;\-]/.test(number.before + number.after) ? 'none' : 'decimal'), character: group.character }),
  };
}
// Makes lists of them, as the paragraphs come: the same number in a row is the same list.
export class OldLists {
  readonly #reader: Reader;
  readonly #bullets = new Map<string, string>();
  #last: { readonly key: string; readonly id: string } | undefined;
  #outline: { readonly id: string; readonly levels: ListLevel[] } | undefined;
  #count = 0;

  constructor(reader: Reader) {
    this.#reader = reader;
  }

  // The list of the next paragraph, which may have none.
  list(number: OldNumber | null | undefined): { readonly id: string; readonly level: number } | undefined {
    if (!number) {
      if (number === undefined) this.#last = undefined;
      return undefined;
    }
    if (number.level <= LEVELS) return this.#outlined(number);
    const { start: _, restarts: _1, ...rest } = number, key = JSON.stringify(rest);
    if (number.isBullet) {
      let id = this.#bullets.get(key);
      if (id === undefined) this.#bullets.set(key, (id = this.#add([this.#level(number, 0)], 'hybrid')));
      return { id, level: 0 };
    }
    if (this.#last?.key !== key) this.#last = { key, id: this.#add([this.#level(number, 0)], 'single') };
    return { id: this.#last.id, level: 0 };
  }

  #outlined(number: OldNumber): { readonly id: string; readonly level: number } {
    const index = number.level - 1;
    if (!this.#outline) {
      const levels: ListLevel[] = [];
      this.#outline = { id: this.#add(levels, 'multi'), levels };
    }
    const { levels, id } = this.#outline;
    while (levels.length <= index) levels.push({ format: 'decimal', text: `%${levels.length + 1}.` });
    levels[index] = this.#level(number, index);
    return { id, level: index };
  }

  #level({ format, before, after, start, align, includes, character }: OldNumber, index: number): ListLevel {
    const above = includes ? Array.from({ length: index }, (_, i) => `%${i + 1}.`).join('') : '';
    const props = characterOf(character, this.#reader), isBullet = format === BULLET, isSymbol = character.fonts?.latin !== undefined && this.#reader.symbolFontOf(character.fonts.latin) !== undefined;
    return {
      format, text: isBullet ? (isSymbol ? toSymbols(before) : before) || '•' : `${before}${above}%${index + 1}${after}`, ...(!isBullet && { start }), ...(align && { align }),
      ...(Object.keys(props).length && { character: props }),
    };
  }

  #add(levels: ListLevel[], type: ListDefinition['type']): string {
    const { listDefinitions, lists } = this.#reader, id = `pn${++this.#count}`;
    setEntry(listDefinitions, id, { ...(type && { type }), levels });
    setEntry(lists, id, { definition: id });
    return id;
  }
}

// ---- what comes of the tables ----

export function buildLists(reader: Reader): void {
  const { rawLists, overrides, lists, listDefinitions } = reader, ids = new Map([...rawLists.keys()].map((id, i) => [id, String(i)]));
  for (const [id, { definition, styled }] of rawLists) {
    const style = styled === undefined ? undefined : rawLists.get(styled)?.definition.styleLink;
    setEntry(listDefinitions, ids.get(id)!, { ...definition, ...(style !== undefined && { numberingStyle: style }) });
  }
  for (const [number, { list, overrides: own }] of overrides) {
    const definition = ids.get(list);
    if (definition !== undefined) setEntry(lists, String(number), { definition, ...(Object.keys(own).length && { overrides: own }) } satisfies List);
    else reader.listNumbers.delete(number); // of a definition that is not there
  }
}

export interface RawList { readonly definition: ListDefinition; readonly styled?: number }
export interface RawOverride { readonly list: number; readonly overrides: NonNullable<List['overrides']> }
