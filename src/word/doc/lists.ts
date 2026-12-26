// Lists: definitions with up to nine levels, and the lists that use them ([MS-DOC] 2.9.131–2.9.133, 2.9.147–2.9.150).
import { setEntry } from '../../core/entries.ts';
import { Reader } from '../../core/image/reader.ts';
import type { List, ListDefinition, ListLevel, WordDocument } from '../model.ts';
import { characterProps, readCharacter } from './character.ts';
import type { ReadContext } from './context.ts';
import { readParagraph } from './paragraph.ts';
import type { Mutable } from './sprm.ts';
import { readPrls } from './sprm.ts';
import { NUMBER_FORMATS } from './values.ts';

type Numbering = Mutable<Pick<WordDocument, 'listDefinitions' | 'lists'>>;
export interface ReadLists extends Numbering {
  // Picture bullets, by where they stand in a piece of the text.
  readonly pictures: readonly { readonly position: number; readonly level: Mutable<ListLevel> }[];
}

const ALIGNS = ['start', 'center', 'end'] as const, FOLLOWS = ['tab', 'space', 'nothing'] as const;
const NO_STYLE = 0xfff;

// The ids that readLists will give: formatting refers to lists before they are read. None for a list without a definition.
export function listIds(data: Uint8Array | undefined, overrides: Uint8Array | undefined): (string | undefined)[] {
  const numbers = (table: Uint8Array | undefined, head: 2 | 4, size: number): number[] => {
    if (!table || table.length < head) return [];
    const reader = new Reader(table), count = head === 2 ? reader.u16() : reader.u32();
    return Array.from({ length: Math.min(count, Math.floor((table.length - head) / size)) }, (_, i) => new Reader(table).skip(head + i * size).u32());
  };
  const known = new Set(numbers(data, 2, 28));
  return [undefined, ...numbers(overrides, 4, 16).map((lsid, i) => (known.has(lsid) ? String(i + 1) : undefined))];
}

export function readLists(data: Uint8Array | undefined, overrides: Uint8Array | undefined, names: readonly string[], context: ReadContext): ReadLists {
  const pictures: { position: number; level: Mutable<ListLevel> }[] = [], listDefinitions: Record<string, ListDefinition> = {}, lists: Record<string, List> = {};
  const readLevel = (reader: Reader, index: number, style?: string): ListLevel => {
    const start = reader.i32(), format = NUMBER_FORMATS.read(reader.u8()) ?? 'decimal', bits = reader.u8(), places = reader.bytes(9);
    const follow = reader.u8(), distance = reader.u32() / 20, width = reader.u32() / 20, characterSize = reader.u8(), paragraphSize = reader.u8(), restart = reader.u8();
    reader.skip(1);
    const { props } = readParagraph(readPrls(reader.bytes(paragraphSize)), context);
    const raw = readCharacter(readPrls(reader.bytes(characterSize)), context, () => false), character = characterProps(raw);
    const text = String.fromCharCode(...reader.list(Math.min(reader.u16(), 255), 2, (inner) => inner.u16()));
    const level: Mutable<ListLevel> = {
      start, format, text: [...text].map((char, i) => (places.includes(i + 1) && char.charCodeAt(0) < 9 ? `%${char.charCodeAt(0) + 1}` : char)).join(''),
      align: ALIGNS[bits & 3] ?? 'start', ...(FOLLOWS[follow] && follow && { follow: FOLLOWS[follow] }), ...(bits & 4 && { legal: true }),
      ...(bits & 0x40 && { room: { width, distance } }),
      ...(bits & 8 && restart !== index && { restart }), ...(bits & 0x80 && { tentative: true }), ...(style !== undefined && { style }),
      ...(Object.keys(props).length && { paragraph: props }), ...(Object.keys(character).length && { character }),
    };
    if (raw.bullet !== undefined && (raw.bulletFlags ?? 1) & 1) pictures.push({ position: raw.bullet, level });
    return level;
  };

  const definitions = new Map<number, string>();
  if (data && data.length > 2) {
    const heads = new Reader(data), count = Math.min(heads.u16(), Math.floor((data.length - 2) / 28)), levels = new Reader(data).skip(2 + count * 28);
    for (let i = 0; i < count; i++) {
      const lsid = heads.u32(), styles = heads.skip(4).list(9, 2, (reader) => reader.u16()), bits = heads.u8(), id = String(i);
      heads.skip(1);
      const own: ListLevel[] = [];
      try {
        for (let level = 0; level < (bits & 1 ? 1 : 9); level++) own.push(readLevel(levels, level, styles[level] === NO_STYLE ? undefined : context.styles[styles[level]!]));
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        context.warn('A list is damaged');
        levels.at = data.length;
      }
      definitions.set(lsid, id);
      setEntry(listDefinitions, id, {
        type: bits & 1 ? 'single' : bits & 0x10 ? 'hybrid' : 'multi', levels: own, ...(names[i] && { name: names[i] }),
        code: lsid.toString(16).toUpperCase().padStart(8, '0'),
      });
    }
  }
  if (overrides && overrides.length > 4) {
    const heads = new Reader(overrides), count = Math.min(heads.u32(), Math.floor((overrides.length - 4) / 16)), rest = new Reader(overrides).skip(4 + count * 16);
    for (let i = 0; i < count; i++) {
      const lsid = heads.u32(), changed = heads.skip(8).u8(), levels: Record<number, { start?: number; level?: ListLevel }> = {};
      heads.skip(3);
      try {
        rest.skip(4);
        for (let k = 0; k < changed; k++) {
          const start = rest.i32(), bits = rest.u32(), level = bits & 32 ? readLevel(rest, bits & 15) : undefined;
          levels[bits & 15] = { ...(bits & 16 && { start: level?.start ?? start }), ...(level && { level }) };
        }
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        rest.at = overrides.length;
      }
      const definition = definitions.get(lsid);
      if (definition !== undefined) setEntry(lists, String(i + 1), { definition, ...(Object.keys(levels).length && { overrides: levels }) });
    }
  }
  return { listDefinitions, lists, pictures };
}
