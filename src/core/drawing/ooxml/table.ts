// Tables on slides (a:tbl), and the styles they refer to (a:tblStyleLst).
import { entryOf } from '../../entries.ts';
import type { CellBorders, DrawingTable, DrawingTableCell, DrawingTableRow, DrawingTableStyle, StyleReference, TablePart, TextBody } from '../model.ts';
import { attribute, child, elements, isElement, textContent, xml, type XmlElement } from '../../package/xml.ts';
import { EMPTY_TEXT } from '../../text/text.ts';
import type { FontNames } from '../../text/properties.ts';
import { readColor, writeColor } from './color.ts';
import { keepXml, type ReadContext, type WriteContext } from './context.ts';
import { readEffects, writeEffects } from './effects.ts';
import { leftover, withExtra } from './extra.ts';
import { readFill, writeFill } from './fill.ts';
import { readLine, writeLine } from './line.ts';
import { readReference, writeReference } from './look.ts';
import { readBody, readText, writeBody, writeText } from './text.ts';
import { bool, defined, length, localName, number, toLength, unlessEmpty } from './values.ts';

const FLAGS = { firstRow: 'firstRow', firstCol: 'firstColumn', lastRow: 'lastRow', lastCol: 'lastColumn', bandRow: 'bandedRows', bandCol: 'bandedColumns' } as const;

// A table that names no style, as after 'Clear Table', has a grid in PowerPoint; one that is to have none must name this.
const GRID = '{5940675A-B579-460E-94D1-54222C63F5DA}', NO_GRID = '{2D5ABB26-0587-4C30-8999-92F81FD0307C}';

export function readTable(element: XmlElement, context: ReadContext): DrawingTable {
  const properties = child(element, 'a:tblPr'), own = child(properties, 'a:tableStyle');
  const parts = Object.fromEntries(Object.entries(FLAGS).flatMap(([name, key]) => (bool(attribute(properties, name)) ? [[key, true]] : [])));
  const columnId = identifier('{9D8B030D-6E8A-4147-A177-3AD203B41FA5}'), rowId = identifier('{0D108BD9-81ED-4DB2-BD59-A6C34878D82A}');
  return defined<DrawingTable>({
    style: textContent(child(properties, 'a:tableStyleId')).trim() || (own ? undefined : GRID),
    ownStyle: own && { id: attribute(own, 'styleId') ?? '', ...readTableStyle(own, context) },
    parts: unlessEmpty(parts),
    rtl: bool(attribute(properties, 'rtl')) || undefined,
    fill: readFill(properties, context),
    effects: readEffects(properties, context),
    columns: [...elements(child(element, 'a:tblGrid'), 'a:gridCol')].map((column) => ({ id: columnId(column), width: length(attribute(column, 'w')) ?? 0 })),
    rows: [...elements(element, 'a:tr')].map((row) => ({
      id: rowId(row),
      height: length(attribute(row, 'h')) ?? 0,
      cells: [...elements(row, 'a:tc')].map((cell) => readCell(cell, context)),
    })),
    extra: leftover(properties, context),
  });
}

// Office gives each row and column a number in an extension. Where there is none, or not one of its own, it gets one.
function identifier(uri: string): (element: XmlElement) => string {
  const seen = new Set<string>();
  let next = 1;
  return (element) => {
    const extension = [...elements(child(element, 'a:extLst'))].find((found) => attribute(found, 'uri') === uri);
    let id = [...elements(extension)][0]?.attributes['val'];
    while (id === undefined || seen.has(id)) id = String(next++);
    seen.add(id);
    return id;
  };
}

const writeIdentifier = (uri: string, name: string, id: string): XmlElement => xml('a:extLst', null, xml('a:ext', { uri }, xml(name, { val: numeric(id) })));

// The number of an id made elsewhere: any will do if it is the same every time.
function numeric(id: string): string {
  if (/^\d{1,10}$/.test(id) && Number(id) <= 0xffffffff) return id;
  return String(hashOf(id));
}
function hashOf(id: string): number {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
  return hash >>> 0;
}

// Styles go by GUIDs. In OpenDocument they have names.
function styleId(id: string): string {
  if (/^\{[\dA-F]{8}(-[\dA-F]{4}){3}-[\dA-F]{12}\}$/i.test(id)) return id;
  const [first, last] = [id, `${id}.`].map((text) => hashOf(text).toString(16).toUpperCase().padStart(8, '0'));
  return `{${first}-0000-4000-8000-0000${last}}`;
}

const BORDERS: ReadonlyMap<string, keyof CellBorders> = new Map([
  ['a:lnL', 'left'], ['a:lnR', 'right'], ['a:lnT', 'top'], ['a:lnB', 'bottom'], ['a:lnTlToBr', 'diagonalDown'], ['a:lnBlToTr', 'diagonalUp'],
]);
// a:tcPr says in its own words what a:bodyPr says of a shape
const CELL_BODY = [
  ['marL', 'lIns'], ['marR', 'rIns'], ['marT', 'tIns'], ['marB', 'bIns'], ['vert', 'vert'], ['anchor', 'anchor'], ['anchorCtr', 'anchorCtr'], ['horzOverflow', 'horzOverflow'],
] as const;

function readCell(element: XmlElement, context: ReadContext): DrawingTableCell {
  const properties = child(element, 'a:tcPr'), text = child(element, 'a:txBody'), written = text && readText(text, context);
  const spans = (name: string): number | undefined => { const span = number(attribute(element, name)); return span && span > 1 ? span : undefined; };
  const across = bool(attribute(element, 'hMerge')), down = bool(attribute(element, 'vMerge'));
  const borders: { -readonly [side in keyof CellBorders]: CellBorders[side] } = {};
  for (const line of elements(properties)) {
    const side = BORDERS.get(line.name);
    if (side) borders[side] = readLine(line, context);
  }
  const said = CELL_BODY.flatMap(([name, as]) => { const value = attribute(properties, name); return value === undefined ? [] : [[as, value]]; });
  const body: TextBody | undefined = said.length ? readBody({ name: 'a:bodyPr', children: [], attributes: Object.fromEntries(said) }, context) : undefined;
  return defined<DrawingTableCell>({
    text: written?.text ?? EMPTY_TEXT,
    listStyle: written?.listStyle,
    body: unlessEmpty(body),
    fill: readFill(properties, context),
    borders: unlessEmpty(borders),
    rowSpan: spans('rowSpan'),
    columnSpan: spans('gridSpan'),
    merged: across && down ? 'both' : across ? 'across' : down ? 'down' : undefined,
    extra: (leftover(properties, context) ?? '') + keptBody(text, context) || undefined,
  });
}

// What a:bodyPr says of a cell's text, where a:tcPr has the last word: nothing of it is seen, but it is not lost.
function keptBody(text: XmlElement | undefined, context: ReadContext): string {
  const body = child(text, 'a:bodyPr');
  return body && ([...elements(body)].length || Object.keys(body.attributes).length) ? keepXml(body, context) : '';
}

export function writeTable(table: DrawingTable, context: WriteContext): XmlElement {
  const { parts } = table;
  return xml('a:tbl', null,
    withExtra(xml('a:tblPr', { rtl: table.rtl, ...Object.fromEntries(Object.entries(FLAGS).map(([name, key]) => [name, parts?.[key]])) },
      table.fill && writeFill(table.fill, context),
      table.effects && writeEffects(table.effects, context),
      table.ownStyle && !table.style ? writeTableStyle('a:tableStyle', table.ownStyle.id, table.ownStyle, context) : xml('a:tableStyleId', null, styleId(table.style ?? NO_GRID))),
      table.extra, context),
    xml('a:tblGrid', null, table.columns.map(({ id, width }) =>
      xml('a:gridCol', { w: toLength(width) }, writeIdentifier('{9D8B030D-6E8A-4147-A177-3AD203B41FA5}', 'a16:colId', id)))),
    withSpans(table.rows).map((row) => writeRow(row, context)));
}

// How far a merged cell goes is said again by those that it covers in its first row and column. PowerPoint writes it so, and in
// LibreOffice the last columns are missing otherwise.
function withSpans(rows: readonly DrawingTableRow[]): readonly DrawingTableRow[] {
  const wide: (number | undefined)[] = [];
  return rows.map((row) => {
    let high: number | undefined;
    return { ...row, cells: row.cells.map((cell, column) => {
      const { merged, rowSpan, columnSpan } = cell;
      if (merged !== 'across') high = merged ? undefined : rowSpan;
      if (merged !== 'down') wide[column] = merged ? undefined : columnSpan;
      return merged === 'across' && high ? { ...cell, rowSpan: high } : merged === 'down' && wide[column] ? { ...cell, columnSpan: wide[column]! } : cell;
    }) };
  });
}

const writeRow = ({ id, height, cells }: DrawingTableRow, context: WriteContext): XmlElement =>
  xml('a:tr', { h: toLength(height) }, cells.map((cell) => writeCell(cell, context)), writeIdentifier('{0D108BD9-81ED-4DB2-BD59-A6C34878D82A}', 'a16:rowId', id));

function writeCell(cell: DrawingTableCell, context: WriteContext): XmlElement {
  const body = writeBody(cell.body ?? {}, 'a:bodyPr', context).attributes, text = writeText({ text: cell.text, listStyle: cell.listStyle }, 'a:txBody', context);
  const { rowSpan, columnSpan, merged } = cell;
  return xml('a:tc', { rowSpan, gridSpan: columnSpan, hMerge: merged && merged !== 'down' ? true : undefined, vMerge: merged && merged !== 'across' ? true : undefined },
    { ...text, children: text.children.map((node) => (isElement(node) && node.name === 'a:bodyPr' ? withExtra(node, cell.extra, context) : node)) },
    withExtra(xml('a:tcPr', Object.fromEntries(CELL_BODY.map(([name, as]) => [name, body[as]])),
      [...BORDERS].map(([name, side]) => cell.borders?.[side] && writeLine(cell.borders[side], name, context)),
      cell.fill && writeFill(cell.fill, context)), cell.extra, context));
}

// ---- styles ----

const PARTS: Readonly<Record<string, TablePart>> = { // in the order of the schema
  wholeTbl: 'whole', band1H: 'band1Horizontal', band2H: 'band2Horizontal', band1V: 'band1Vertical', band2V: 'band2Vertical', lastCol: 'lastColumn', firstCol: 'firstColumn',
  lastRow: 'lastRow', seCell: 'southEast', swCell: 'southWest', firstRow: 'firstRow', neCell: 'northEast', nwCell: 'northWest',
};
const STYLE_BORDERS: Readonly<Record<string, keyof CellBorders>> = {
  left: 'left', right: 'right', top: 'top', bottom: 'bottom', insideH: 'insideHorizontal', insideV: 'insideVertical', tl2br: 'diagonalDown', tr2bl: 'diagonalUp',
};
type Part = NonNullable<DrawingTableStyle['parts'][TablePart]>;

// The styles by id, and the id of the one that new tables get.
export function readTableStyles(element: XmlElement | undefined, context: ReadContext): { readonly styles: Record<string, DrawingTableStyle>; readonly default?: string } {
  const styles = Object.fromEntries([...elements(element, 'a:tblStyle')].map((style) => [attribute(style, 'styleId') ?? '', readTableStyle(style, context)]));
  const standard = attribute(element, 'def');
  return { styles, ...(standard && { default: standard }) };
}

function readTableStyle(element: XmlElement, context: ReadContext): DrawingTableStyle {
  const table = child(element, 'a:tblBg');
  const fill = readReference(child(table, 'a:fillRef')), effect = readReference(child(table, 'a:effectRef'));
  const background = table && defined<NonNullable<DrawingTableStyle['background']>>({
    fill: readFill(child(table, 'a:fill'), context),
    effects: readEffects(child(table, 'a:effect'), context),
    style: fill || effect ? { ...(fill && { fill }), ...(effect && { effect }) } : undefined,
  });
  return defined<DrawingTableStyle>({
    name: attribute(element, 'styleName') ?? '',
    background: unlessEmpty(background),
    parts: Object.fromEntries([...elements(element)].flatMap((part) => {
      const name = entryOf(PARTS, localName(part));
      return name ? [[name, readPart(part, context)]] : [];
    })),
  });
}

function readPart(element: XmlElement, context: ReadContext): Part {
  const text = child(element, 'a:tcTxStyle'), cell = child(element, 'a:tcStyle');
  const flag = (name: string): boolean | undefined => entryOf({ on: true, off: false } as Record<string, boolean>, attribute(text, name) ?? '');
  const role = attribute(child(text, 'a:fontRef'), 'idx'), font = child(text, 'a:font');
  const names = font && defined<FontNames>({
    latin: attribute(child(font, 'a:latin'), 'typeface') || undefined,
    eastAsian: attribute(child(font, 'a:ea'), 'typeface') || undefined,
    complex: attribute(child(font, 'a:cs'), 'typeface') || undefined,
  });
  const character = defined<NonNullable<Part['text']>>({ bold: flag('b'), italic: flag('i'), color: readColor(text), font: names });
  const lines: Partial<Record<keyof CellBorders, NonNullable<CellBorders['left']>>> = {}, styles: Partial<Record<keyof CellBorders, StyleReference>> = {};
  for (const side of elements(child(cell, 'a:tcBdr'))) {
    const key = entryOf(STYLE_BORDERS, localName(side)), line = child(side, 'a:ln'), style = readReference(child(side, 'a:lnRef'));
    if (key && line) lines[key] = readLine(line, context);
    if (key && style) styles[key] = style;
  }
  return defined<Part>({
    text: unlessEmpty(character),
    fontRole: role === 'major' || role === 'minor' || role === 'none' ? role : undefined,
    fill: readFill(child(cell, 'a:fill'), context),
    fillStyle: readReference(child(cell, 'a:fillRef')),
    borders: unlessEmpty(lines),
    borderStyles: unlessEmpty(styles),
  });
}

export function writeTableStyles(styles: Readonly<Record<string, DrawingTableStyle>>, standard: string | undefined, context: WriteContext): XmlElement {
  return xml('a:tblStyleLst', { def: styleId(standard ?? '{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}') }, Object.entries(styles).map(([id, style]) => writeTableStyle('a:tblStyle', id, style, context)));
}

function writeTableStyle(element: string, id: string, { name, background, parts }: DrawingTableStyle, context: WriteContext): XmlElement {
  return xml(element, { styleId: styleId(id), styleName: name },
    background && xml('a:tblBg', null,
      background.fill ? xml('a:fill', null, writeFill(background.fill, context)) : background.style?.fill && writeReference('a:fillRef', background.style.fill),
      background.effects ? xml('a:effect', null, writeEffects(background.effects, context)) : background.style?.effect && writeReference('a:effectRef', background.style.effect)),
    Object.entries(PARTS).map(([name, part]) => parts[part] && writePart(name, parts[part], context)));
}

function writePart(name: string, part: Part, context: WriteContext): XmlElement {
  const { text, fontRole, fill, fillStyle, borders, borderStyles } = part;
  const flag = (value: boolean | undefined): string | undefined => (value === undefined ? undefined : value ? 'on' : 'off');
  const sides = Object.entries(STYLE_BORDERS).map(([element, side]) => {
    const line = borders?.[side], style = borderStyles?.[side];
    return line ? xml(`a:${element}`, null, writeLine(line, 'a:ln', context)) : style && xml(`a:${element}`, null, writeReference('a:lnRef', style));
  });
  return xml(`a:${name}`, null,
    (text || fontRole) && xml('a:tcTxStyle', { b: flag(text?.bold), i: flag(text?.italic) },
      text?.font ? xml('a:font', null, xml('a:latin', { typeface: text.font.latin ?? '' }), xml('a:ea', { typeface: text.font.eastAsian ?? '' }), xml('a:cs', { typeface: text.font.complex ?? '' }))
        : fontRole && xml('a:fontRef', { idx: fontRole }, xml('a:prstClr', { val: 'black' })),
      text?.color && writeColor(text.color)),
    xml('a:tcStyle', null,
      xml('a:tcBdr', null, sides),
      fill ? xml('a:fill', null, writeFill(fill, context)) : fillStyle && writeReference('a:fillRef', fillStyle)));
}
