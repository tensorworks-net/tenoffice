// The looks of tables on slides: <table:table-template> (§16.20), whose parts are styles of cells ↔ `DrawingTableStyle`.
//
// In OpenDocument a cell has one part, and what that does not say is said nowhere. In the model, as in DrawingML, all parts
// lie on top of each other. So parts are read with everything they take back from the one below, and written as a whole.
// Rows and columns with stripes begin with the even one, whether or not a header is above: the first is number 0. In the model
// they begin with the other one, so the style of a table that has stripes but no header goes by another name in the other
// format, with its two stripes changed for each other.
import type { CellBorders, DrawingTable, DrawingTableStyle, Line, TablePart } from '../drawing/model.ts';
import { builtInTableStyle } from '../drawing/paint/table-styles.ts';
import { entryOf, setEntry } from '../entries.ts';
import { child, elements, xml, type XmlElement } from '../package/xml.ts';
import type { BorderLine, CharacterProps } from '../text/properties.ts';
import { fromLine, parseBorder, readBorders, SIDES, toLine, writeBorders } from './borders.ts';
import { writeCharacter } from './character.ts';
import type { OdfInput, OdfTarget } from './context.ts';
import { writeFill } from './fills.ts';
import { inkIn } from './ink.ts';
import { fillOf, type Graphic } from './look.ts';
import { fillFrom } from './resolve.ts';
import type { OdfStyle, OdfStyles } from './styles.ts';
import { readTextStyle } from './text.ts';
import { defined, encodeName, type Attributes } from './values.ts';

type Part = NonNullable<DrawingTableStyle['parts'][TablePart]>;
type PartText = NonNullable<Part['text']>;

const PARTS: Readonly<Record<string, TablePart>> = {
  'table:first-row': 'firstRow', 'table:last-row': 'lastRow', 'table:first-column': 'firstColumn', 'table:last-column': 'lastColumn', 'table:body': 'whole', 'table:even-rows': 'band2Horizontal', 'table:odd-rows': 'band1Horizontal',
  'table:even-columns': 'band2Vertical', 'table:odd-columns': 'band1Vertical',
};

// ---- styles of cells ----

const GRAPHICS = ['style:graphic-properties', 'loext:graphic-properties'] as const;

// PowerPoint has nothing else for cells, and where there is more, these only repeat it, with what comes from the table's style.
const plainOf = (style: OdfStyle | undefined, styles: OdfStyles): Attributes =>
  (styles.properties(style, 'loext:graphic-properties', 'table-cell').length ? {} : styles.attributes(style, 'style:table-cell-properties', 'table-cell'));

function graphicFrom(plain: Attributes): Attributes {
  const color = plain['fo:background-color'], anchor = plain['style:vertical-align'];
  return {
    ...Object.fromEntries(Object.entries(plain).filter(([name]) => name.startsWith('fo:padding'))),
    ...(color && (color === 'transparent' ? { 'draw:fill': 'none' } : { 'draw:fill': 'solid', 'draw:fill-color': color })), ...(anchor && { 'draw:textarea-vertical-align': anchor }),
  };
}

export function graphicOfCell(style: OdfStyle | undefined, styles: OdfStyles): Graphic {
  const layers = GRAPHICS.flatMap((name) => styles.properties(style, name, 'table-cell'));
  const usual = styles.attributes(undefined, 'style:graphic-properties', 'graphic')['draw:fill-color'];
  return {
    attributes: Object.assign(usual ? { 'draw:fill-color': usual } : {}, graphicFrom(plainOf(style, styles)), ...GRAPHICS.map((name) => styles.attributes(style, name, 'table-cell'))),
    themed: (attribute, element) => {
      const layer = layers.findLast(({ attributes }) => entryOf(attributes, attribute) !== undefined);
      return child(layer, element) ? layer : undefined;
    },
  };
}

export function bordersOf(style: OdfStyle | undefined, { styles }: OdfInput): CellBorders | undefined {
  const plain = plainOf(style, styles), name = 'style:paragraph-properties', across = styles.attributes(style, 'style:table-cell-properties', 'table-cell'), diagonals = { diagonalDown: parseBorder(across['style:diagonal-tl-br']), diagonalUp: parseBorder(across['style:diagonal-bl-tr']) };
  const lines: Partial<Record<keyof CellBorders, BorderLine>> = defined({ ...readBorders(plain), ...diagonals, ...readBorders(styles.attributes(style, name, 'table-cell'), styles.merged(style, name)) });
  const borders = Object.fromEntries(Object.entries(lines).map(([side, line]) => [side, toLine(line)]));
  return Object.keys(borders).length ? borders : undefined;
}

export const linesOf = (borders: CellBorders = {}): Partial<Record<(typeof SIDES)[number], BorderLine>> => Object.fromEntries(SIDES.flatMap((side) => {
  const line = borders[side] && fromLine(borders[side]);
  return line ? [[side, line]] : [];
}));

// What a table's style has to say of text. Automatic color depends on what the text stands on.
export function partText(style: OdfStyle, input: OdfInput): PartText {
  const { bold, italic, color, font } = readTextStyle(style, input).base?.character ?? {}, isAuto = !color || 'auto' in color;
  return defined<PartText>({ bold, italic, font, color: !isAuto ? color : (inkIn(style, input.styles) ?? 'bg1') === 'bg1' ? { theme: 'bg1' } : undefined });
}

// ---- names ----

const STRIPES = /^(.*?)(~r)?(~c)?$/s;
const changed = (name: string, rows: boolean, columns: boolean): string => {
  const [, plain = '', isRows, isColumns] = STRIPES.exec(name)!;
  return `${plain}${rows !== Boolean(isRows) ? '~r' : ''}${columns !== Boolean(isColumns) ? '~c' : ''}`;
};

// What the style of a table is called in the other format.
export const templateName = ({ style, parts = {} }: Pick<DrawingTable, 'style' | 'parts'>): string | undefined =>
  style && changed(style, parts.bandedRows === true && !parts.firstRow, parts.bandedColumns === true && !parts.firstColumn);

// A name for the same style in the colors of another theme
export const numberedName = (name: string, number: number): string => STRIPES.exec(name)!.slice(1).map((part = '', i) => (i ? part : `${part}~${number}`)).join('');

// The style with that name, if need be made from the one it is the other of.
function styleNamed(name: string, find: (name: string) => DrawingTableStyle | undefined): DrawingTableStyle | undefined {
  for (const [rows, columns] of [[false, false], [true, false], [false, true], [true, true]] as const) {
    const style = find(changed(name, rows, columns));
    if (!style) continue;
    const { band1Horizontal, band2Horizontal, band1Vertical, band2Vertical, ...parts } = style.parts;
    return { ...style, parts: defined<DrawingTableStyle['parts']>({
      ...parts, ...(rows ? { band1Horizontal: band2Horizontal, band2Horizontal: band1Horizontal } : { band1Horizontal, band2Horizontal }), ...(columns ? { band1Vertical: band2Vertical, band2Vertical: band1Vertical } : { band1Vertical, band2Vertical }),
    }) };
  }
  return undefined;
}

// ---- reading ----

const styleIn = (part: XmlElement | undefined, styles: OdfStyles): OdfStyle | undefined => styles.find('table-cell', part?.attributes['table:style-name'] ?? part?.attributes['text:style-name']);

// The style of the one part that a cell belongs to.
export function partAt(template: XmlElement, { firstRow, lastRow, firstColumn, lastColumn, bandedRows, bandedColumns }: NonNullable<DrawingTable['parts']>, [row, rows]: readonly [number, number], [column, columns]: readonly [number, number], styles: OdfStyles): OdfStyle | undefined {
  const parts = [
    firstRow && row === 0 && 'table:first-row', lastRow && row === rows - 1 && 'table:last-row', firstColumn && column === 0 && 'table:first-column', lastColumn && column === columns - 1 && 'table:last-column',
    bandedRows && (row % 2 ? 'table:odd-rows' : 'table:even-rows'), bandedColumns && (column % 2 ? 'table:odd-columns' : 'table:even-columns'), 'table:body',
  ];
  for (const part of parts) {
    const style = part ? styleIn(child(template, part), styles) : undefined;
    if (style) return style;
  }
  return undefined;
}

// Those of the styles with names that are used.
export function readTableStyles(used: Iterable<string>, input: OdfInput): Record<string, DrawingTableStyle> {
  const templates = new Map<string, DrawingTableStyle>(), names = new Set(used), found: Record<string, DrawingTableStyle> = {};
  if (!names.size) return found;
  for (const template of input.styles.all('table:table-template')) {
    const name = template.attributes['table:name'] ?? template.attributes['text:style-name'];
    if (name) templates.set(name, readTemplate(template, name, input));
  }
  for (const name of names) {
    const style = styleNamed(name, (other) => templates.get(other));
    if (style) setEntry(found, name, style);
  }
  return found;
}

const NO_LINE = { fill: { type: 'none' } } as const satisfies Line;
const PLAIN = { bold: false, italic: false, color: { theme: 'tx1' } } as const satisfies PartText;

function readTemplate(template: XmlElement, name: string, input: OdfInput): DrawingTableStyle {
  const parts: Partial<Record<TablePart, Part>> = {};
  for (const element of elements(template)) {
    const part = entryOf(PARTS, element.name), style = styleIn(element, input.styles);
    if (!part || !style) continue;
    const borders = bordersOf(style, input), text = partText(style, input);
    parts[part] = defined<Part>({
      // Lines between cells are those around each of them.
      borders: borders && { ...borders, ...(borders.top && { insideHorizontal: borders.top }), ...(borders.left && { insideVertical: borders.left }) },
      fill: fillOf(graphicOfCell(style, input.styles), input, 'solid'), text: Object.keys(text).length ? text : undefined,
    });
  }
  const { whole } = parts;
  if (whole) for (const [part, own] of Object.entries(parts) as [TablePart, Part][]) if (part !== 'whole') {
    const borders = { ...Object.fromEntries(Object.keys(whole.borders ?? {}).map((side) => [side, NO_LINE])), ...own.borders };
    const text = { ...Object.fromEntries(Object.entries(PLAIN).filter(([key]) => entryOf(whole.text ?? {}, key) !== undefined)), ...own.text };
    parts[part] = { ...own, ...(Object.keys(borders).length && { borders }), ...(Object.keys(text).length && { text }) };
  }
  return { name: template.attributes['table:display-name'] ?? name, parts };
}

// ---- writing ----

// The element, if there is something in it.
export const some = (element: XmlElement): XmlElement | undefined => (Object.keys(element.attributes).length || element.children.length ? element : undefined);

// The styles of cells and the template for a style, `id`, for the common styles.
export function writeTableStyle(id: string, templateName: string, target: OdfTarget): XmlElement[] {
  const { out, theme } = target, style = styleNamed(id, (name) => target.tableStyle?.(name) ?? builtInTableStyle(name));
  if (!style) return [];
  const name = encodeName(templateName), cells: XmlElement[] = [], places: XmlElement[] = [], { whole } = style.parts;
  const lineIn = (look: Part | undefined, side: keyof CellBorders): Line | undefined => {
    const reference = look?.borderStyles?.[side], themed = reference && theme?.lines[reference.index - 1];
    return look?.borders?.[side] ?? (themed && { ...themed, ...(themed.fill && { fill: fillFrom(themed.fill, reference.color)! }) });
  };
  for (const [place, part] of Object.entries(PARTS)) {
    const look = style.parts[part];
    if (!look && part !== 'whole') continue;
    const attributes: Record<string, string | undefined> = {}, children: XmlElement[] = [], lines: Record<string, string | undefined> = {};
    const from = look?.fill || look?.fillStyle ? look : whole;
    writeFill(from?.fill ?? (from?.fillStyle && fillFrom(theme?.fills[from.fillStyle.index - 1], from.fillStyle.color)) ?? { type: 'none' }, attributes, out, children);
    // A row has other rows above and below itself, a column has other columns beside it.
    const isRow = /Row|Horizontal/.test(part), isColumn = /Column|Vertical/.test(part);
    const line = (side: 'top' | 'bottom' | 'left' | 'right'): Line | undefined => {
      const isAcross = side === 'top' || side === 'bottom', between = isAcross ? 'insideHorizontal' : 'insideVertical', isEdge = isAcross ? isRow : isColumn;
      return (part === 'whole' ? undefined : isEdge ? lineIn(look, side) : lineIn(look, between) ?? lineIn(look, side)) ?? lineIn(whole, between) ?? lineIn(whole, side);
    };
    writeBorders(linesOf(defined<CellBorders>({ top: line('top'), bottom: line('bottom'), left: line('left'), right: line('right') })), lines, out.rgb.bind(out));
    for (const key of Object.keys(lines)) if (key.startsWith('fo:padding')) delete lines[key];
    const cell = `${name}-${place.slice(6)}`, text: CharacterProps = { ...whole?.text, ...look?.text };
    cells.push(xml('style:style', { 'style:name': cell, 'style:family': 'table-cell' },
      some(xml('loext:graphic-properties', attributes, children)), some(xml('style:paragraph-properties', lines)),
      writeCharacter(text, { font: (family) => out.font(family), rgb: out.rgb.bind(out) })));
    places.push(xml(place, { 'table:style-name': cell }));
  }
  const range = { 'table:first-row-start-column': 'row', 'table:first-row-end-column': 'row', 'table:last-row-start-column': 'row', 'table:last-row-end-column': 'row' };
  return [...cells, xml('table:table-template', { 'table:name': templateName, ...range }, places)];
}
