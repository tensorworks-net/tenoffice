// Lists: the table of definitions, and the table of lists that are made from them.
import { entryOf, setEntry } from '../../core/entries.ts';
import { equal } from '../../core/equal.ts';
import type { List, ListDefinition, ListLevel } from '../model.ts';
import { characterOf } from './character.ts';
import type { Mutable } from './codec.ts';
import { paragraphOf } from './paragraph.ts';
import { capture, type Destination } from './destination.ts';
import type { Lookup, Reader } from './reader.ts';
import { formatOfNumber } from './values.ts';

export const BULLET = 'bullet', LEVELS = 9;
const ALIGN = ['start', 'center', 'end'] as const, FOLLOW = ['tab', 'space', 'nothing'] as const;

// ---- levels ----

// `\'06\'00.\'01.\'02.;`: how long it is, and small numbers where the numbers of the levels go.
function levelText(coded: string): string {
  const length = coded.charCodeAt(0) || 0, text = coded.slice(1, 1 + length);
  // Word's own signs for the two hyphens that lines do not end at like others.
  return text.replace(/[\0-\x08\x1e\x1f]/g, (found) => (found === '\x1e' ? '\u2011' : found === '\x1f' ? '\u00ad' : `%${found.charCodeAt(0) + 1}`));
}

function listLevel(reader: Reader, property: Lookup, done: (level: ListLevel) => void): Destination {
  const level: Mutable<ListLevel> = { start: 1, format: 'decimal', text: '' };
  let picture: number | undefined, isOld = false, width = 0, distance = 0;
  reader.setCharacter({});
  reader.setParagraph({});
  return {
    word(word, given) {
      const value = given ?? 0;
      switch (word) {
        case 'levelnfc': case 'levelnfcn': level.format = formatOfNumber(value); break;
        case 'leveljc': case 'leveljcn': if (value) level.align = ALIGN[value] ?? 'start'; else delete level.align; break;
        case 'levelfollow': if (value) level.follow = FOLLOW[value] ?? 'tab'; break;
        case 'levelstartat': level.start = value; break;
        // Word writes these two without a number.
        case 'levelnorestart': if (given !== 0) level.restart = 0; break;
        case 'levellegal': if (given !== 0) level.legal = true; break;
        case 'lvltentative': level.tentative = true; break;
        case 'levelpicture': picture = value; break;
        case 'leveltext': reader.enter(capture((text) => { level.text = levelText(text); }, () => codepageOfLabel(level.format))); break;
        case 'levelnumbers': reader.enter({ word: () => false }); break;
        case 'levelold': isOld = given !== 0; break;
        case 'levelindent': width = value / 20; break;
        case 'levelspace': distance = value / 20; break;
        case 'levelprev': case 'levelprevspace': case 'levelpicturenosize': break;
        default: return property(reader, word, given);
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
      done({ ...level, ...(isOld && { room: { width, distance } }), ...(style !== undefined && { style }), ...shown, ...(Object.keys(paragraph).length && { paragraph }), ...(Object.keys(character).length && { character }) });
    },
  };
}

// Bullets are single bytes, whatever the document's code page.
export const codepageOfLabel = (format: string | undefined): number | undefined => (format === BULLET ? 1252 : undefined);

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
  }
}

export interface RawList { readonly definition: ListDefinition; readonly styled?: number }
export interface RawOverride { readonly list: number; readonly overrides: NonNullable<List['overrides']> }
