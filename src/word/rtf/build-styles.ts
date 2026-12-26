// The styles of the stylesheet as our model has them: each with what is different from the one that it is based on.
import { entryOf, setEntry } from '../../core/entries.ts';
import type { CharacterProps, ParagraphProps } from '../../core/text/properties.ts';
import type { ListDefinition, ListLevel, Style, StyleCondition, TableCondition, TableProps } from '../model.ts';
import { characterDifference, complete, completeParagraph, paragraphDifference } from './absolute.ts';
import { characterOf } from './character.ts';
import type { Mutable } from './codec.ts';
import { paragraphOf } from './paragraph.ts';
import type { Reader } from './reader.ts';
import type { RawStyle } from './styles.ts';
import { cellProps, tableProps } from './tables.ts';

interface Full { readonly character: CharacterProps; readonly paragraph: ParagraphProps }

const DEFAULT_NAMES: Readonly<Record<Style['type'], RegExp>> = { paragraph: /^normal$/i, character: /^default paragraph font$/i, table: /^(normal table|table normal)$/i, list: /^no list$/i };

// What an entry does not say is as after \plain and \pard. A style that is based on none goes over the document's defaults.
export function buildStyles(reader: Reader, { character: plain, paragraph: pard }: Full, defaults: Full): Record<string, Style> {
  const { rawStyles } = reader, byKey = new Map<string, RawStyle>(), conditions = new Map<string, RawStyle[]>();
  for (const style of rawStyles) {
    const key = `${style.type} ${style.number}`;
    if (style.condition) conditions.set(key, [...(conditions.get(key) ?? []), style]);
    else if (!byKey.has(key)) byKey.set(key, style);
  }
  const styles: Record<string, Style> = {}, full = new Map<string, Full>(), open = new Set<string>();
  const main = [...byKey.values()].find(({ type, number }) => type === 'paragraph' && number === 0) ?? [...byKey.values()].find(({ type, name }) => type === 'paragraph' && DEFAULT_NAMES.paragraph.test(name));

  const build = (key: string): Full => {
    const known = full.get(key), raw = byKey.get(key);
    if (known || !raw || open.has(key)) return known ?? defaults;
    open.add(key);
    const { type, name, aliases, basedOn, next, linked, flags } = raw, id = reader.styleIds.get(key)!;
    const base = basedOn !== undefined && basedOn !== raw.number && byKey.has(`${type} ${basedOn}`) && !open.has(`${type} ${basedOn}`) ? basedOn : undefined, below = base === undefined ? defaults : build(`${type} ${base}`);
    const said: Full = { character: characterOf(raw.character, reader), paragraph: paragraphSaid(raw, reader) }, isDefault = type === 'paragraph' ? raw === main : DEFAULT_NAMES[type].test(name);
    const result = type === 'paragraph' ? paragraphStyle(said, below, reader, plain, pard) : type === 'character' ? characterStyle(said, below) : tableStyle(said, below, plain, pard);
    full.set(key, result.full);
    open.delete(key);
    const { character, paragraph } = result, at = (number: number | undefined, kind: Style['type']): string | undefined => (number === undefined ? undefined : reader.style(number, kind));
    const following = at(next, type), partner = at(linked, type === 'paragraph' ? 'character' : 'paragraph');
    const style: Mutable<Style> = {
      type, name: canonical(name, id), ...(base !== undefined && { basedOn: at(base, type)! }), ...(following !== undefined && following !== id && { next: following }), ...(partner !== undefined && { linked: partner }),
      ...(isDefault && { default: true }), ...flags, ...(aliases && { aliases }), ...(Object.keys(character).length && { character }), ...(Object.keys(paragraph).length && { paragraph }),
    };
    if (type === 'table') Object.assign(style, tableParts(raw, reader), partsOf(conditions.get(key) ?? [], result.full, reader, plain, pard));
    setEntry(styles, id, style);
    return result.full;
  };
  for (const key of byKey.keys()) build(key);
  if (!Object.values(styles).some(({ type, default: isDefault }) => type === 'paragraph' && isDefault)) {
    const id = styles['Normal'] ? 'Standard' : 'Normal';
    return { [id]: { type: 'paragraph', name: 'Normal', default: true, quick: true }, ...styles };
  }
  // In the order of the file.
  return Object.fromEntries([...byKey.keys()].map((key) => reader.styleIds.get(key)!).filter((id) => entryOf(styles, id)).map((id) => [id, entryOf(styles, id)!]));
}
const canonical = (name: string, id: string): string => name || id;

function paragraphSaid(raw: RawStyle, reader: Reader): ParagraphProps {
  const { listNumber, listLevel = 0 } = raw.paragraph, { style: _, ...props } = paragraphOf(raw.paragraph, reader);
  return { ...props, ...(reader.hasList(listNumber) && { list: { id: String(listNumber), level: Math.min(8, Math.max(0, listLevel)) } }) };
}

type Built = Full & { readonly full: Full };

// The indents of the level that the style is on are below its own, if it is the one to name the list.
function paragraphStyle(said: Full, below: Full, reader: Reader, plain: CharacterProps, pard: ParagraphProps): Built {
  const full: Full = { character: complete(without(said.character), plain), paragraph: completeParagraph(said.paragraph, pard) }, { list } = said.paragraph;
  const level = list && JSON.stringify(list) !== JSON.stringify(below.paragraph.list) ? levelOf(reader, list) : undefined;
  const { tabs, ...indents } = level?.paragraph ?? {};
  const under = level ? { ...below.paragraph, ...pick(indents), ...(tabs && { tabs: [...(below.paragraph.tabs ?? []), ...tabs] }) } : below.paragraph;
  return { full, character: characterDifference(full.character, below.character), paragraph: paragraphDifference(full.paragraph, under) };
}
const pick = ({ align, indentStart, indentEnd, indentFirst }: ParagraphProps): ParagraphProps =>
  ({ ...(align && { align }), ...(indentStart !== undefined && { indentStart }), ...(indentEnd !== undefined && { indentEnd }), ...(indentFirst !== undefined && { indentFirst }) });
function levelOf({ lists, listDefinitions }: { readonly lists: Reader['lists']; readonly listDefinitions: Readonly<Record<string, ListDefinition>> }, { id, level }: { readonly id: string; readonly level: number }): ListLevel | undefined {
  const list = entryOf(lists, id);
  return list && entryOf(listDefinitions, list.definition)?.levels[level];
}

const without = ({ style: _, ...props }: CharacterProps): CharacterProps => props;

// Character styles only add to what is there.
function characterStyle(said: Full, below: Full): Built {
  const { style: _, rtl, complex, ...props } = said.character, character: Record<string, unknown> = {};
  for (const [key, value] of Object.entries({ ...props, ...(rtl && { rtl }), ...(complex && { complex }) })) {
    if (JSON.stringify(value) !== JSON.stringify(below.character[key as keyof CharacterProps])) setEntry(character, key, value);
  }
  return { full: { character: { ...(below.character), ...props }, paragraph: {} }, character: character as CharacterProps, paragraph: {} };
}

// They go over the document's defaults, of which they repeat what they do not change.
function tableStyle(said: Full, below: Full, plain: CharacterProps, pard: ParagraphProps): Built {
  const character = stated(without(said.character), characterDifference(complete(without(said.character), plain), below.character)), paragraph = stated(said.paragraph, paragraphDifference(completeParagraph(said.paragraph, pard), below.paragraph));
  return { full: { character: { ...below.character, ...said.character }, paragraph: { ...below.paragraph, ...said.paragraph } }, character, paragraph };
}
const stated = <P extends object>(said: P, different: P): P => Object.fromEntries(Object.entries(different).filter(([key]) => entryOf(said as Record<string, unknown>, key) !== undefined)) as P;

function tableParts(raw: RawStyle, reader: Reader): Pick<Style, 'table' | 'row' | 'cell'> {
  const { cellMargins, layout: _, indent, ...rest } = tableProps(raw.row, 0), { row } = raw.row, { width: _2, borders, ...cell } = cellProps(raw.cell, 0, 1, reader), { padding, gap } = raw.row;
  // Lines around and between the cells are the table's.
  const lines = borders ?? rest.borders, table: TableProps = { ...rest, ...(raw.row.indent && indent && { indent }), ...(padding || gap ? { cellMargins: cellMargins! } : {}), ...(lines && { borders: lines }) }, { align, ...own } = row;
  return {
    ...((Object.keys(table).length || align) && { table: { ...table, ...(align && align !== 'start' && { align }) } }), ...(Object.keys(own).length && { row: own }), ...(Object.keys(cell).length && { cell }),
  };
}

function partsOf(entries: readonly RawStyle[], whole: Full, reader: Reader, plain: CharacterProps, pard: ParagraphProps): Pick<Style, 'conditions'> {
  const conditions: Partial<Record<TableCondition, StyleCondition>> = {};
  for (const raw of entries) {
    const said: Full = { character: characterOf(raw.character, reader), paragraph: paragraphSaid(raw, reader) }, { character, paragraph } = tableStyle(said, { character: complete(whole.character, plain), paragraph: completeParagraph(whole.paragraph, pard) }, plain, pard);
    const { table, row, cell } = tableParts(raw, reader), { borders } = table ?? {}, own = { ...cell, ...(borders && { borders }) };
    conditions[raw.condition!] = {
      ...(Object.keys(character).length && { character }), ...(Object.keys(paragraph).length && { paragraph }), ...(row && { row }), ...(Object.keys(own).length && { cell: own }),
    };
  }
  return entries.length ? { conditions } : {};
}
