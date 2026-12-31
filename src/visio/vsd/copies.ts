// What a copy of a master does not have any more. A list that it has of its own names all rows, also those that are the master's: those
// that it does not name are gone. In the model a row that is gone says so.
import { entryOf, setEntry } from '../../core/entries.ts';
import type { Row, Section, Sheet } from '../model.ts';
import type { Chunk } from './chunks.ts';
import { GEOMETRY_LIST, geometryPlaces, isNamed, namesIn, SECTIONS, type SheetReader } from './records.ts';

const GONE: Row = { cells: {}, deleted: true }, ROW = 32; // bytes, about
const OF_TEXT: ReadonlySet<string> = new Set(['Character', 'Paragraph', 'Tabs']); // without a row they are as the style says
const isGeometry = (name: string): boolean => /^Geometry\d+$/.test(name);

export function withoutMissing(chunk: Chunk, sheet: Sheet, copied: Sheet | undefined, { names, spend }: Pick<SheetReader, 'names' | 'spend'>): Sheet {
  if (!copied) return sheet;
  const sections: Record<string, Section> = { ...sheet.sections }, places = geometryPlaces(chunk);
  const drop = (name: string, isThere: (key: string) => boolean): void => {
    const all = Object.keys(entryOf(copied.sections, name)?.rows ?? {}), keys = all.filter((key) => !isThere(key));
    spend(all.length * ROW);
    if (!keys.length) return;
    const own = entryOf(sections, name), rows: Record<string, Row> = { ...own?.rows };
    for (const key of keys) setEntry(rows, key, GONE);
    setEntry(sections, name, { ...own, rows });
  };
  for (const list of chunk.children) {
    const name = SECTIONS[list.type];
    if (!name || OF_TEXT.has(name)) continue;
    if (isNamed(name, list.type)) {
      const there = new Set([...namesIn(list.children, names).values()].map((one) => one.name));
      if (there.size) drop(name, (key) => there.has(key));
    } else {
      // An explicit empty field list removes the master's fields when the
      // shape gets ordinary text. An absent list still inherits them.
      const emptyFields = name === 'Field' && !names.isOld && !list.children.length;
      if (list.order.length || emptyFields) drop(name, (key) => Number(key) < list.order.length);
    }
  }
  for (const { type, id, order } of chunk.children) if (type === GEOMETRY_LIST && order.length) drop(`Geometry${(places.get(id) ?? 0) + 1}`, (key) => Number(key) < order.length);
  spend(Object.keys(copied.sections).length * ROW);
  if (chunk.order.length) for (const name of Object.keys(copied.sections)) if (isGeometry(name) && Number(name.slice(8)) > chunk.order.length) setEntry(sections, name, { rows: {}, deleted: true });
  return { ...sheet, sections };
}
