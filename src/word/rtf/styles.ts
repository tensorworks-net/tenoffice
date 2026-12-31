// The stylesheet. An entry says all that the style looks like, whatever it is based on.
import { entryOf } from '../../core/entries.ts';
import type { Style, TableCondition } from '../model.ts';
import type { RawCharacter } from './character.ts';
import type { RawParagraph } from './paragraph.ts';
import type { Destination } from './destination.ts';
import type { Lookup, Reader } from './reader.ts';
import { NEW_ROW, STYLE_CELL_WORDS, type RawCell, type RawRow } from './table-props.ts';

export interface RawStyle {
  readonly number: number;
  readonly type: Style['type'];
  readonly name: string;
  readonly aliases?: string;
  readonly basedOn?: number;
  readonly next?: number;
  readonly linked?: number;
  readonly flags: Pick<Style, 'hidden' | 'unhideWhenUsed' | 'quick' | 'priority' | 'locked'>;
  readonly condition?: TableCondition;     // it is not a style, but what a table style has for a part of the table
  readonly character: RawCharacter;
  readonly paragraph: RawParagraph;
  readonly row: RawRow;
  readonly cell: RawCell;
}

const CONDITIONS: Readonly<Record<string, TableCondition>> = {
  tscfirstrow: 'firstRow', tsclastrow: 'lastRow', tscfirstcol: 'firstColumn', tsclastcol: 'lastColumn', tscbandhorzodd: 'oddRows', tscbandhorzeven: 'evenRows',
  tscbandvertodd: 'oddColumns', tscbandverteven: 'evenColumns', tscnwcell: 'northWest', tscnecell: 'northEast', tscswcell: 'southWest', tscsecell: 'southEast',
};
export const conditionWord = (condition: TableCondition): string | undefined => Object.keys(CONDITIONS).find((word) => entryOf(CONDITIONS, word) === condition);
const NOT_BASED = 222;
const FLAGS = { shidden: 'hidden', ssemihidden: 'hidden', sunhideused: 'unhideWhenUsed', sqformat: 'quick', slocked: 'locked' } as const;

export function styleTable(reader: Reader, styles: RawStyle[], property: Lookup): Destination {
  const taken = new Set<string>();
  return {
    word: () => false,
    open: () => styleEntry(reader, (style) => {
      styles.push(style);
      const key = `${style.type} ${style.number}`;
      if (style.condition || reader.styleIds.has(key)) return;
      const id = styleId(style.name, (known) => taken.has(known));
      taken.add(id);
      reader.styleIds.set(key, id);
    }, property),
  };
}

function styleEntry(reader: Reader, done: (style: RawStyle) => void, property: Lookup): Destination {
  let number = 0, type: Style['type'] = 'paragraph', name = '', basedOn: number | undefined, next: number | undefined, linked: number | undefined, condition: TableCondition | undefined;
  const flags: { -readonly [K in keyof RawStyle['flags']]: RawStyle['flags'][K] } = {};
  const { row, cell } = reader;
  reader.setCharacter({});
  reader.setParagraph({});
  [reader.row, reader.cell] = [{ ...NEW_ROW }, {}];
  const is = (kind: Style['type'], value = 0): void => { [type, number] = [kind, value]; };
  const words: Readonly<Record<string, (value: number | undefined) => void>> = {
    s: (value) => is('paragraph', value), cs: (value) => is('character', value), ts: (value) => is('table', value), ds: (value) => is('list', value), tsrowd: () => {}, additive: () => {},
    sbasedon: (value) => { if (value !== NOT_BASED) basedOn = value; }, snext: (value) => { next = value; }, slink: (value) => { linked = value; },
    spriority: (value) => { flags.priority = value ?? 0; }, styrsid: () => {}, sautoupd: () => {}, spersonal: () => {}, scompose: () => {}, sreply: () => {},
    ...Object.fromEntries(Object.entries(FLAGS).map(([word, flag]) => [word, (value: number | undefined) => { if (value !== 0) flags[flag] = true; }])),
    ...Object.fromEntries(Object.entries(CONDITIONS).map(([word, part]) => [word, () => { condition = part; }])),
  };
  return {
    word(word, value) {
      const own = entryOf(words, word), inCell = type === 'table' ? STYLE_CELL_WORDS.get(word) : undefined;
      if (own) own(value);
      else if (inCell) inCell(reader.cell, value, reader);
      else return word === 'keycode' ? false : property(reader, word, value);
      return true;
    },
    text: (text) => { name += text; },
    isName: true,
    close({ character, paragraph }) {
      const [main = '', ...rest] = name.replace(/;\s*$/, '').split(','), aliases = rest.filter((part) => part.trim());
      done({
        number, type, name: main.trim(), ...(aliases.length && { aliases: aliases.join(',').trim() }), ...(basedOn !== undefined && { basedOn }), ...(next !== undefined && { next }),
        ...(linked !== undefined && { linked }), ...(condition && { condition }), flags, character, paragraph, row: reader.row, cell: reader.cell,
      });
      [reader.row, reader.cell, reader.side] = [row, cell, undefined];
    },
  };
}

// The id Word would give it: its name in one word.
export function styleId(name: string, taken: (id: string) => boolean): string {
  const base = name.replace(/(?:^|[^\p{L}\p{N}]+)(\p{L}?)/gu, (_, letter: string) => letter.toUpperCase()) || 'Style';
  let id = base;
  for (let i = 2; taken(id); i++) id = `${base}${i}`;
  return id;
}
