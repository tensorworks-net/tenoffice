// Cells, rows, sections and sheets, as they are in every part of the file: of the document, its styles, pages, masters and
// shapes.
import { entryOf, setEntry } from '../../core/entries.ts';
import { elements, escapeAttribute, type XmlElement, type XmlRaw } from '../../core/package/xml.ts';
import { measurementInFile, multiDimensional, unitInFile } from '../formula/units.ts';
import { languageTag } from '../languages.ts';
import type { Cell, Cells, Row, Section, Sheet } from '../model.ts';
import { sectionKey, sectionName } from './names.ts';
import type { UpdateIndex } from './triggers.ts';

export const isTrue = (text: string | undefined): boolean => text === '1' || text === 'true';

// A number if it is one, and is written like one again: '007' and '1.50' stay as they are.
export function readValue(text: string, unit: string | undefined): number | string {
  if (unit === 'STR' || text === '' || text.length > 24) return text;
  const code = text.charCodeAt(0);
  if (text.length === 1) return code >= 48 && code <= 57 ? code - 48 : text;
  if (code !== 45 && (code < 48 || code > 57)) return text;
  const number = Number(text);
  return String(number) === text ? number : text;
}

function readCell(element: XmlElement): Cell {
  const { attributes } = element;
  const { V: value, U: unit, F: formula, E: error } = attributes;
  const cell: { value?: number | string; unit?: string; formula?: string; error?: string; refBy?: string[] } = {};
  const measurement = unit === 'MULTIDIM' && value ? multiDimensional(value) : undefined;
  if (measurement) cell.value = measurement.value;
  else if (value !== undefined) {
    // Some producers use the old numeric LCID even in the newer XML.
    const language = (attributes['N'] === 'LangID' || attributes['N'] === 'DocLangID') && /^\d{1,5}$/.test(value);
    cell.value = (language ? languageTag(Number(value)) : undefined) ?? readValue(value, unit);
  }
  if (unit !== undefined) cell.unit = measurement?.unit ?? unit;
  if (formula !== undefined) cell.formula = formula;
  if (error !== undefined) cell.error = error;
  if (element.children.length) for (const { attributes: { T, ID } } of elements(element, 'vis:RefBy')) {
    if (T === 'Page' && ID !== undefined) (cell.refBy ??= []).push(ID);
  }
  return cell;
}

// Some Lucidchart drawings (including POI github260) reverse the words
// of the four control handle properties. XCon, XDyn, etc. are the Visio names.
const CONTROL_CELLS = [['ConX', 'XCon'], ['ConY', 'YCon'], ['DynX', 'XDyn'], ['DynY', 'YDyn']] as const;

function readRow(element: XmlElement, into: Record<string, Row>, next: number, control: boolean): void {
  const { N: name, IX: index, T: type, Del: deleted, LocalName: localName } = element.attributes;
  const cells: Record<string, Cell> = {};
  for (const node of elements(element, 'vis:Cell')) addCell(node, cells);
  if (control) for (const [other, name] of CONTROL_CELLS) {
    const cell = entryOf(cells, other);
    if (cell && !Object.hasOwn(cells, name)) {
      setEntry(cells, name, cell);
      delete cells[other];
    }
  }
  // Some writers (notably Aspose) give user cells only LocalName, even in formulas that refer to them.
  const key = index ?? name ?? (localName && !Object.hasOwn(into, localName) ? localName : String(next));
  setEntry(into, key, {
    cells,
    ...(index !== undefined && name !== undefined && { name }),
    ...(localName !== undefined && { localName }),
    ...(type !== undefined && { type }),
    ...(isTrue(deleted) && { deleted: true }),
  });
}

function addCell(element: XmlElement, cells: Record<string, Cell>): void {
  const name = element.attributes['N'];
  if (name !== undefined) setEntry(cells, name, readCell(element));
}

function readSection(element: XmlElement): Section {
  const rows: Record<string, Row> = {}, cells: Record<string, Cell> = {};
  let hasCells = false, next = 0;
  for (const node of elements(element)) {
    if (node.name === 'vis:Row') readRow(node, rows, next++, element.attributes['N'] === 'Control');
    else if (node.name === 'vis:Cell') { hasCells = true; addCell(node, cells); }
  }
  return { rows, ...(hasCells && { cells }), ...(isTrue(element.attributes['Del']) && { deleted: true }) };
}

const STYLES = ['LineStyle', 'FillStyle', 'TextStyle'];

// `known` are the attributes and elements that the caller reads; `keep` makes text of those that nobody does.
export function readSheet(element: XmlElement, keep: (element: XmlElement) => string, known: ReadonlySet<string> = NOTHING): Sheet {
  const cells: Record<string, Cell> = {}, sections: Record<string, Section> = {}, attributes: Record<string, string> = {};
  let extra = '', geometries = 0, more = false;
  for (const node of elements(element)) {
    if (node.name === 'vis:Cell') addCell(node, cells);
    else if (node.name === 'vis:Section') {
      const { N: name = '', IX: index } = node.attributes;
      setEntry(sections, sectionKey(name, Number(index ?? geometries)), readSection(node));
      if (name === 'Geometry') geometries++;
    } else if (!known.has(node.name)) extra += keep(node);
  }
  for (const name of Object.keys(element.attributes)) {
    if (known.has(name) || STYLES.includes(name) || name === 'xml:space') continue;
    more = true;
    setEntry(attributes, name, entryOf(element.attributes, name)!);
  }
  const { LineStyle: lineStyle, FillStyle: fillStyle, TextStyle: textStyle } = element.attributes;
  return {
    cells, sections,
    ...(lineStyle !== undefined && { lineStyle }), ...(fillStyle !== undefined && { fillStyle }), ...(textStyle !== undefined && { textStyle }),
    ...(more && { attributes }), ...(extra && { extra }),
  };
}
const NOTHING: ReadonlySet<string> = new Set();

// ---- writing ----

// The element and attribute names here are fixed. Emit these repeated
// records directly in the enclosing Visio namespace instead of building a
// second object tree for each cell, row and section of a large stencil.
const attr = (name: string, value: string | number | undefined): string =>
  value === undefined ? '' : ` ${name}="${typeof value === 'number' ? value : escapeAttribute(value)}"`;

function writeCells(cells: Cells, sheet: Sheet, updates: UpdateIndex, section?: string, row?: string): string {
  let text = '';
  for (const name in cells) {
    const cell = entryOf(cells, name);
    if (!cell) continue;
    const { value, unit, formula, error, refBy } = cell;
    if (formula && formula.length >= 5) updates.formula(sheet, formula, name, section, row);
    text += `<Cell N="${escapeAttribute(name)}"${attr('V', measurementInFile(value, unit))}${attr('U', unitInFile(unit))}${attr('E', error)}${attr('F', formula)}`;
    let references = '';
    if (refBy) for (const id of refBy) if (updates.pages.has(id)) references += `<RefBy T="Page" ID="${escapeAttribute(id)}"/>`;
    text += references ? `>${references}</Cell>` : '/>';
  }
  return text;
}

// A row that is known by a name has that for its key; numbers are those of rows without one, or with one besides.
const isNumber = (key: string): boolean => /^\d+$/.test(key);

// In these sections N is mandatory even when it is all digits. For
// instance, Visio's floor plan stencil has User rows named '1', '11', '2'…
// (MS-VSDX 2.3.4.2.81).
const NAMED = new Set(['User', 'Property', 'Actions', 'Control', 'Hyperlink', 'ActionTag']);
function writeRow(key: string, { cells, name, localName, type, deleted }: Row, section: string, sheet: Sheet, updates: UpdateIndex): string {
  const index = !NAMED.has(section) && isNumber(key) ? key : undefined;
  const attributes = attr('N', index !== undefined ? name : name ?? key) + attr('LocalName', localName) + attr('T', type) + attr('IX', index);
  const content = writeCells(cells, sheet, updates, section, key);
  return `<Row${attributes}${deleted ? ' Del="1"' : ''}${content ? `>${content}</Row>` : '/>'}`;
}

function writeSection(key: string, { rows, cells, deleted }: Section, sheet: Sheet, updates: UpdateIndex): string {
  const { name, index } = sectionName(key);
  let content = cells ? writeCells(cells, sheet, updates, key) : '';
  for (const [row, value] of Object.entries(rows)) content += writeRow(row, value, key, sheet, updates);
  return `<Section N="${escapeAttribute(name)}"${attr('IX', index)}${deleted ? ' Del="1"' : ''}${content ? `>${content}</Section>` : '/>'}`;
}

export const sheetAttributes = ({ lineStyle, fillStyle, textStyle, attributes }: Sheet): Record<string, string | undefined> =>
  ({ ...attributes, LineStyle: lineStyle, FillStyle: fillStyle, TextStyle: textStyle });

const PREFIXES = ['vis'];
export function sheetContent(sheet: Sheet, updates: UpdateIndex): XmlRaw | undefined {
  let raw = writeCells(sheet.cells, sheet, updates);
  for (const [key, section] of Object.entries(sheet.sections)) raw += writeSection(key, section, sheet, updates);
  return raw ? { raw, prefixes: PREFIXES, qualified: false } : undefined;
}
