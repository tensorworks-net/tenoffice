// Cells, rows and sheets of the old XML, both ways. Every sheet there (of the document, a style, a page, a master or a
// shape) says the values of all its cells, and `Inh` for the formula of those that it only has from its master or its
// style. In the model as in the files of today these are left out, see inherited.ts.
import { entryOf, setEntry } from '../../core/entries.ts';
import { elements, serialize, textContent, xml, type XmlElement } from '../../core/package/xml.ts';
import { languageId, languageTag } from '../languages.ts';
import { measurementInFile, multiDimensional, unitInFile } from '../formula/units.ts';
import { INHERITED, NO_FORMULA, type Cell, type Cells, type Row, type Section, type Sheet } from '../model.ts';
import { isTrue, readValue } from '../vsdx/cells.ts';
import { sectionKey } from '../vsdx/names.ts';
import { FONT_CELLS, GEOMETRY_CELLS, GEOMETRY_ROWS, GROUP_NAMES, GROUPS, isShared, LANGUAGE_CELLS, LATER_ROW_CELLS, PLAIN_POINT, ROWS, ROWS_BY_NAME, type Prefix, type RowKind } from './names.ts';

// The name without the prefix of either version. Those of anybody else keep theirs.
export const localName = (name: string): string => name.length > 4 && (name.startsWith('vdx:') || name.startsWith('v14:')) ? name.slice(4)
  : name.length > 3 && name.startsWith('vx:') ? name.slice(3) : name;

// ---- reading ----

export interface SheetReader {
  readonly fonts: ReadonlyMap<string, string>; // names by number
}

// XML that is kept, called as in the files of today if it is the same there.
export function keep(element: XmlElement): string { return serialize(shared(element)); }
const shared = (element: XmlElement): XmlElement => {
  const name = localName(element.name);
  return isShared(name) ? { ...element, name: `vis:${name}`, children: element.children.map((node) => (typeof node === 'object' && 'name' in node ? shared(node) : node)) } : element;
};

const MISSING = 'null';                    // the value of a text that nobody has given one

function readCell(element: XmlElement, name: string, { fonts }: SheetReader, section?: string): Cell {
  const { V: other, Unit: unit, F: formula, Err: error } = element.attributes, text = other === MISSING ? '' : other ?? textContent(element);
  // A bare Field/Value has no saved value. It leaves the displayed text of a master's field in
  // place. Explicit empty strings have V="null" or a string unit and really do clear the text.
  const isOpen = text === '' && other === undefined && (formula === undefined
    ? section === 'Field' && name === 'Value' && unit === undefined
    : formula !== NO_FORMULA && (formula === INHERITED || unit !== 'STR'));
  const cell: { value?: number | string; unit?: string; formula?: string; error?: string } = {};
  const measurement = unit === 'MULTIDIM' ? multiDimensional(text) : undefined;
  if (measurement) cell.value = measurement.value;
  else if (!isOpen) {
    const value = readValue(text, unit), named = typeof value !== 'number' ? undefined : FONT_CELLS.has(name) ? fonts.get(String(value)) : LANGUAGE_CELLS.has(name) ? languageTag(value, section) : undefined;
    cell.value = named ?? value;
  }
  if (unit !== undefined) cell.unit = measurement?.unit ?? unit;
  if (formula !== undefined) cell.formula = formula;
  if (error !== undefined) cell.error = error;
  return cell;
}

const readCells = (elements: readonly XmlElement[], reader: SheetReader, into: Record<string, Cell>, section?: string): void => {
  for (const element of elements) {
    const name = localName(element.name);
    setEntry(into, name, readCell(element, name, reader, section));
  }
};

// The rows of a sheet while it is read: a later version adds cells to a row that is there.
interface Open { rows: Record<string, Row>; cells?: Cells; deleted?: true }
class Sections {
  readonly all: Record<string, Open> = {};
  readonly #keys = new Map<string, string>();
  readonly #counts = new Map<string, number>(); // of the rows that sections have
  readonly #reader: SheetReader;
  #outlines = 0;

  constructor(reader: SheetReader) { this.#reader = reader; }

  #section(name: string): Open { return entryOf(this.all, name) ?? setEntry<Open, Open>(this.all, name, { rows: {} }); }

  #put(name: string, key: string, row: Row): void {
    const { rows } = this.#section(name), before = entryOf(rows, key);
    if (!before) this.#counts.set(name, (this.#counts.get(name) ?? 0) + 1);
    setEntry(rows, key, before ? { ...before, ...row, cells: { ...before.cells, ...row.cells } } : row);
  }

  row(element: XmlElement, { name: kind, section, named: byName }: RowKind): void {
    const { IX: index, ID: id, Name: local, NameU: universal = local, Del: deleted } = element.attributes, count = this.#counts.get(section) ?? 0;
    // Visio stores either named points or indexed points on each shape.
    const named = byName || (section === 'Connection' && index === undefined && (universal !== undefined || id !== undefined));
    const known = id === undefined ? undefined : this.#keys.get(`${section} ${id}`), key = known ?? (named ? universal ?? `Row_${id ?? count + 1}` : index ?? (id !== undefined && Number(id) > 0 ? String(Number(id) - 1) : String(count)));
    if (id !== undefined) this.#keys.set(`${section} ${id}`, key);
    const cells: Record<string, Cell> = {};
    if (kind === 'Tabs') for (const [i, tab] of elements(element).entries()) for (const [name, cell] of Object.entries(this.#cells(elements(tab)))) setEntry(cells, `${name}${tab.attributes['IX'] ?? i}`, cell);
    else readCells(elements(element), this.#reader, cells, section);
    this.#put(section, key, {
      cells, ...(!named && universal !== undefined && { name: universal }), ...(local !== undefined && local !== universal && { localName: local }), ...(isTrue(deleted) && { deleted: true }),
    });
  }

  #cells(list: readonly XmlElement[]): Record<string, Cell> { const cells: Record<string, Cell> = {}; readCells(list, this.#reader, cells); return cells; }

  geometry(element: XmlElement): void {
    const { IX: index, Del: deleted } = element.attributes;
    const name = sectionKey('Geometry', Number(index ?? this.#outlines)), isNew = entryOf(this.all, name) === undefined, section = this.#section(name);
    if (isNew) this.#outlines++;
    let point = 0, own: Record<string, Cell> | undefined;
    for (const row of elements(element)) {
      const type = localName(row.name);
      if (Object.hasOwn(GEOMETRY_ROWS, type)) {
        point++;
        this.#put(name, row.attributes['IX'] ?? String(point), { type, cells: this.#cells(elements(row)), ...(isTrue(row.attributes['Del']) && { deleted: true }) });
      } else setEntry(own ??= { ...section.cells }, type, readCell(row, type, this.#reader));
    }
    if (own) section.cells = own;
    if (isTrue(deleted)) section.deleted = true;
  }
}

const STYLES = { LineStyle: 'lineStyle', FillStyle: 'fillStyle', TextStyle: 'textStyle' } as const;
const TABS: RowKind = { name: 'Tabs', section: 'Tabs', cells: [] };

// `known` are the elements and attributes that whoever asks reads himself.
export function readSheet(element: XmlElement | undefined, reader: SheetReader, known: ReadonlySet<string> = new Set()): Sheet {
  const cells: Record<string, Cell> = {}, sections = new Sections(reader), attributes: Record<string, string> = {}, styles: { lineStyle?: string; fillStyle?: string; textStyle?: string } = {};
  let extra = '';
  for (const node of elements(element)) {
    const name = localName(node.name), row = name === 'Tabs' ? TABS : ROWS_BY_NAME.get(name);
    if (GROUP_NAMES.has(name)) readCells(elements(node), reader, cells);
    else if (row) sections.row(node, row);
    else if (name === 'Geom') sections.geometry(node);
    else if (!known.has(name)) extra += keep(node);
  }
  for (const [name, value] of Object.entries(element?.attributes ?? {})) {
    const style = entryOf(STYLES, name);
    if (style) styles[style] = value;
    else if (!known.has(name) && !name.includes(':')) setEntry(attributes, name, value);
  }
  return { cells, sections: sections.all, ...styles, ...(Object.keys(attributes).length > 0 && { attributes }), ...(extra && { extra }) };
}

// ---- writing ----

export interface SheetWriter {
  readonly recordsets?: boolean;
  font(name: string): number;              // its number in the list of the document
}

// What only later versions than 2003 know in formulas. They look for these in an element of their own, and that one has the value.
const LATER = /\b(?:THEME\w*|HUE\w*|SAT\w*|LUM\w*|TINT|TONE|SHADE|BLEND|MSOTINT|MSOSHADE|LISTORDER|LISTSHEETREF|LISTMEMBERCOUNT|CONTAINER\w+|CALLOUT\w+|USE)\(/i;

function writeCell(name: string, { value, unit, formula, error }: Cell, writer: SheetWriter, prefix: Prefix = 'vdx', plain = false): XmlElement {
  const number = typeof value !== 'string' || value === '' ? value : FONT_CELLS.has(name) ? writer.font(value) : LANGUAGE_CELLS.has(name) ? languageId(value) ?? value : value;
  const isMissing = number === '' && formula !== INHERITED && unit !== 'STR';
  return xml(`${prefix}:${name}`, { V: isMissing ? MISSING : undefined, Unit: unitInFile(unit), F: plain ? undefined : formula, Err: error }, number === undefined || number === '' ? undefined : String(measurementInFile(number, unit)));
}

const has = (cells: Cells, name: string): Cell | undefined => entryOf(cells, name);

export function writeGroups(cells: Cells, writer: SheetWriter): XmlElement[] {
  return GROUPS.flatMap(({ name, prefix, cells: names }): XmlElement[] => {
    const own: XmlElement[] = [], more: XmlElement[] = [];
    for (const one of names) {
      const cell = has(cells, one);
      if (!cell) continue;
      const isLater = prefix === 'vdx' && LATER.test(cell.formula ?? '');
      own.push(writeCell(one, cell, writer, prefix, isLater));
      if (isLater) more.push(writeCell(one, cell, writer, 'vx'));
    }
    return [...(own.length ? [xml(`${prefix}:${name}`, null, own)] : []), ...(more.length ? [xml(`vx:${name}`, null, more)] : [])];
  });
}

const isNumber = (key: string): boolean => /^\d+$/.test(key);

function writeRow({ name, section, named: byName, cells: names }: RowKind, key: string, { cells, name: own, localName: local, deleted }: Row, number: number, writer: SheetWriter): XmlElement[] {
  const named = byName || (section === 'Connection' && !isNumber(key));
  const universal = isNumber(key) ? own ?? (named ? key : undefined) : named ? key : own ?? key;
  const identity = { ...(universal !== undefined || named ? { NameU: universal, Name: local ?? universal, ID: number } : {}), ...(!named && { IX: isNumber(key) ? key : number - 1 }) };
  const attributes = { ...identity, Del: deleted && 1 }, known = names.flatMap((one) => { const cell = has(cells, one); return cell ? [writeCell(one, cell, writer, 'vdx', LATER.test(cell.formula ?? ''))] : []; });
  const more = (prefix: Prefix, wanted: (one: string, cell: Cell) => boolean): XmlElement[] => {
    const list = Object.entries(cells).filter(([one, cell]) => wanted(one, cell)).map(([one, cell]) => writeCell(one, cell, writer, prefix));
    return list.length ? [xml(`${prefix}:${name}`, attributes, list)] : [];
  };
  // Only a drawing with recordsets needs to distinguish a manually unlinked property from a missing flag.
  const later = (one: string, { formula = '' }: Cell): boolean => one === 'DataLinked'
    ? section === 'Property' && !!writer.recordsets : names.includes(one) && LATER.test(formula);
  return [xml(`vdx:${name}`, attributes, known), ...more('vx', later), ...more('v14', (one) => entryOf(LATER_ROW_CELLS, one) === 'v14')];
}

// The cells Position0, Alignment0, Position1… as elements of their own.
function writeTabs(key: string, { cells, deleted }: Row, writer: SheetWriter): XmlElement {
  // A shape can override just one alignment from a row in its master.
  const indexes = new Set<number>();
  for (const name of Object.keys(cells)) {
    const index = /^(?:Position|Alignment|Leader)(\d{1,10})$/.exec(name)?.[1];
    if (index !== undefined && Number(index) <= 0xffffffff) indexes.add(Number(index));
  }
  const stops = [...indexes].sort((a, b) => a - b).map((index) => xml('vdx:Tab', { IX: index }, ['Position', 'Alignment', 'Leader'].map((name) => {
    const cell = has(cells, name + index);
    return cell && writeCell(name, cell, writer);
  })));
  return xml('vdx:Tabs', { IX: key, Del: deleted && 1 }, stops);
}

const writeGeometry = (name: string, { rows, cells = {}, deleted }: Section, writer: SheetWriter): XmlElement[] => {
  const index = Number(name.slice('Geometry'.length)) - 1, own = (prefix: Prefix): XmlElement[] => GEOMETRY_CELLS.flatMap(([one, wanted]) => { const cell = wanted === prefix ? has(cells, one) : undefined; return cell ? [writeCell(one, cell, writer, prefix)] : []; });
  const later = own('v14'), outline = Object.entries(rows).flatMap(([key, { type = 'LineTo', cells: spot, deleted: gone }]) => {
    const names = entryOf(GEOMETRY_ROWS, type);
    return names ? [xml(`vdx:${type}`, { IX: key, Del: gone && 1 }, names.map((one) => { const cell = has(spot, one); return cell && writeCell(one, cell, writer); }))] : [];
  });
  return [xml('vdx:Geom', { IX: index, Del: deleted && 1 }, own('vdx'), outline), ...(later.length ? [xml('v14:Geom', { IX: index }, later)] : [])];
};

export function writeSections(sections: Sheet['sections'], writer: SheetWriter): XmlElement[] {
  const rows = ROWS.flatMap((kind) => Object.entries(entryOf(sections, kind.section)?.rows ?? {}).flatMap(([key, one], i) => writeRow(kind.name === 'Connection' && has(one.cells, 'A') ? PLAIN_POINT : kind, key, one, i + 1, writer)));
  const tabs = Object.entries(entryOf(sections, 'Tabs')?.rows ?? {}).map(([key, one]) => writeTabs(key, one, writer));
  return [...rows, ...tabs, ...Object.entries(sections).filter(([name]) => /^Geometry\d+$/.test(name)).flatMap(([name, section]) => writeGeometry(name, section, writer))];
}
