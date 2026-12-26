// Cell styles (family 'table-cell') → formats. A cell names an automatic style, which is based on a common one, or a common
// one itself; the common style 'Default' is Excel's Normal.
import type { Color } from '../../core/color.ts';
import { entryOf, setEntry } from '../../core/entries.ts';
import { parseBorder, SIDES, type OdfBorder } from '../../core/odf/borders.ts';
import { readCharacter } from '../../core/odf/character.ts';
import { formatCode } from '../../core/odf/data-styles.ts';
import { mergeLayers, type OdfStyle, type OdfStyles } from '../../core/odf/styles.ts';
import { characterReader } from '../../core/odf/text.ts';
import { angle, color, complexColor, encodeName, length, words, type Attributes, type Mutable } from '../../core/odf/values.ts';
import { child, type XmlElement } from '../../core/package/xml.ts';
import type { CharacterProps, Hyperlink } from '../../core/text/properties.ts';
import { formatOver, internFormat, NORMAL } from '../format.ts';
import type { CellAlign, CellBorder, CellBorders, CellFill, CellFont, CellFormat, NamedStyle } from '../model.ts';
import { indentStep } from './indent.ts';
import { linkOf, LINKS } from './links.ts';

export const DEFAULT = 'Default';
const FAMILY = 'table-cell', CELL = 'style:table-cell-properties', TEXT = 'style:text-properties', PARAGRAPH = 'style:paragraph-properties';

// Styles made for conditions, by their names in LibreOffice's files and in ours.
export const FOR_CONDITIONS = /^(Ext)?ConditionalStyle_\d+$/;

// LibreOffice's own look, for files that do not say it.
const USUAL_FONT = { font: { latin: 'Liberation Sans' }, size: 10 } as const;

export class FormatReader {
  readonly styles: Record<string, NamedStyle> = {};
  readonly #styles: OdfStyles;
  readonly #names = new Map<OdfStyle, string>();
  readonly #known = new Map<string, CellFormat | undefined>();
  readonly #normal: CellFont | undefined;

  constructor(styles: OdfStyles) {
    this.#styles = styles;
    this.#normal = { ...USUAL_FONT, ...this.#full(styles.find(FAMILY, DEFAULT)).font };
    const whole = (style: OdfStyle | undefined): CellFormat => { const full = this.#full(style); return internFormat({ ...full, font: { ...USUAL_FONT, ...full.font } }); };
    this.styles[NORMAL] = { format: whole(styles.find(FAMILY, DEFAULT)), builtin: 0 };
    for (const style of styles.common(FAMILY)) {
      if (style.name === DEFAULT || FOR_CONDITIONS.test(style.displayName)) continue;
      let name = style.displayName;
      for (let i = 2; Object.hasOwn(this.styles, name); i++) name = `${style.displayName} (${i})`;
      this.#names.set(style, name);
      setEntry(this.styles, name, { format: whole(style) });
    }
  }

  // The format of a cell by the name of its style: an empty one for the default style, undefined if there is no style.
  of(name: string | undefined): CellFormat | undefined {
    if (name === undefined) return undefined;
    if (!this.#known.has(name)) this.#known.set(name, this.#read(name));
    return this.#known.get(name);
  }

  #read(name: string): CellFormat | undefined {
    const style = this.#styles.find(FAMILY, name);
    if (!style) return undefined;
    // The common style that it starts from
    const named = this.#styles.chain(style).findLast((one) => this.#names.has(one)), base = named && this.#names.get(named)!;
    return internFormat({ ...(base !== undefined && { style: base }), ...(style.automatic && formatOver(entryOf(this.styles, base ?? NORMAL)!.format, this.#full(style))) });
  }

  // A link that cells have by their style: those with numbers and formulas, and empty ones.
  link(name: string): Hyperlink | undefined {
    if (!this.#links.has(name)) {
      const elements = this.#styles.chain(this.#styles.find(FAMILY, name)).flatMap(({ element }) => LINKS.flatMap((kind) => child(child(element, CELL), kind) ?? [])), { 'xlink:href': href, 'office:title': title } = elements.at(-1)?.attributes ?? {};
      this.#links.set(name, href ? linkOf(href, title) : undefined);
    }
    return this.#links.get(name);
  }
  readonly #links = new Map<string, Hyperlink | undefined>();

  // Whether cells of the style look different under conditions that the style itself has (style:map).
  hasConditions(name: string): boolean {
    let has = this.#conditional.get(name);
    if (has === undefined) this.#conditional.set(name, (has = this.maps(name) !== undefined));
    return has;
  }
  readonly #conditional = new Map<string, boolean>();

  // The style that has them: the cell's own or one it is based on.
  maps(name: string): XmlElement | undefined {
    return this.#styles.chain(this.#styles.find(FAMILY, name)).findLast(({ element }) => child(element, 'style:map'))?.element;
  }

  // What a style changes in cells that a condition holds for: what it says itself, also where that is as in all other cells.
  // The name is that which people see, or as in all other places that in the file.
  change(name: string | undefined): CellFormat | undefined {
    const style = name ? this.#styles.find(FAMILY, name) ?? this.#styles.find(FAMILY, encodeName(name)) ?? [...this.#styles.common(FAMILY)].find(({ displayName }) => displayName === name) : undefined;
    const change = this.#said(this.#styles.chain(style).filter((one) => one.name !== DEFAULT));
    return Object.keys(change).length ? internFormat(change) : undefined;
  }

  // A style that is based on none is based on the default style, for LibreOffice and Excel alike. Excel never says so.
  #chain(style: OdfStyle | undefined): readonly OdfStyle[] {
    const chain = this.#styles.chain(style);
    return !chain.length || chain[0]!.name === DEFAULT ? chain : [...this.#styles.chain(this.#styles.find(FAMILY, DEFAULT)), ...chain];
  }

  // All that a style says, with those it is based on. LibreOffice takes only the font from the default of the family, and says
  // there of cells what is not so.
  #full = (style: OdfStyle | undefined): CellFormat => this.#said(this.#chain(style), child(this.#styles.default(FAMILY), TEXT));

  #said(chain: readonly OdfStyle[], usual?: XmlElement): CellFormat {
    const merged = (properties: string): XmlElement | undefined => {
      const own = mergeLayers(chain.map(({ element }) => child(element, properties)));
      return usual && properties === TEXT ? own ? { ...own, attributes: { ...usual.attributes, ...own.attributes } } : usual : own;
    };
    const cell = merged(CELL), paragraph = merged(PARAGRAPH)?.attributes ?? {}, attributes = cell?.attributes ?? {};
    const code = formatCode(chain.findLast(({ element }) => element.attributes['style:data-style-name'])?.element.attributes['style:data-style-name'], this.#styles);
    const font = cellFont(readCharacter(merged(TEXT), characterReader({ styles: this.#styles }, undefined, false))), fill = readFill(attributes, cell), borders = readBorders(attributes, cell), align = readAlign(attributes, paragraph, this.#normal);
    const protect = attributes['style:cell-protect'];
    return {
      ...(code !== undefined && code !== 'General' && { number: code }), ...(font && { font }), ...(fill && { fill }), ...(borders && { borders }), ...(align && { align }),
      ...(protect !== undefined && { locked: !/^none$|^formula-hidden$/.test(protect.trim()), ...(/hidden/.test(protect) && { formulaHidden: true }) }),
    };
  }
}

// ---- fonts and colors ----

// A color with a tint, as sheets have them.
export function sheetColor(of: Color): Color {
  const changes = of.changes ?? [], value = (name: string): number | undefined => changes.find(([change]) => change === name)?.[1];
  if (!changes.length) return of;
  const tint = value('themeTint'), shade = value('themeShade'), modulation = value('lumMod'), offset = value('lumOff');
  const change = tint !== undefined ? 1 - tint : shade !== undefined ? shade - 1 : offset !== undefined ? offset : modulation !== undefined ? modulation - 1 : 0;
  const { changes: _, ...base } = of;
  return change ? { ...base, changes: [['tintShade', Math.round(change * 10000) / 10000]] } as Color : base as Color;
}

// What cells can have of the formatting of characters.
export function cellFont({ font, size, bold, italic, underline, strike, color: shown, script, raise, shadow, outline }: CharacterProps): CellFont | undefined {
  const result: Mutable<CellFont> = {};
  if (font?.latin || font?.eastAsian || font?.complex) result.font = font;
  if (size !== undefined) result.size = size;
  if (bold !== undefined) result.bold = bold;
  if (italic !== undefined) result.italic = italic;
  if (underline) result.underline = underline;
  if (strike) result.strike = strike;
  if (shown) result.color = sheetColor(shown);
  if (script ?? raise) result.script = script ?? (raise! > 0 ? 'super' : 'sub');
  if (shadow !== undefined) result.shadow = shadow;
  if (outline !== undefined) result.outline = outline === true;
  for (const _ in result) return result;
  return undefined;
}

function readFill(attributes: Attributes, element: XmlElement | undefined): CellFill | undefined {
  const text = attributes['fo:background-color'];
  if (text === undefined) return undefined;
  const themed = complexColor(element, 'loext:background-complex-color'), own = themed ? sheetColor(themed) : color(text);
  return own ? { type: 'pattern', pattern: 'solid', color: own } : { type: 'pattern', pattern: 'none' };
}

// ---- borders ----

type LineStyle = CellBorder['style'];
// Excel's lines: their width in points, and what they look like. LibreOffice itself writes 1.76 and 2.49 points for wider
// ones, 'fine-dashed' and 'double-thin', but takes these for the same. Excel does not: for it 2 is medium and 3 is thick.
// Lines of dashes and dots, which it does not know, stay LibreOffice's.
export const LINES: Readonly<Record<Exclude<LineStyle, 'none'>, readonly [width: number, look: string]>> = {
  hair: [0.06, 'solid'], thin: [0.74, 'solid'], medium: [2, 'solid'], thick: [3, 'solid'], dotted: [0.74, 'dotted'], dashed: [0.74, 'dashed'], mediumDashed: [2, 'dashed'],
  dashDot: [0.74, 'dash-dot'], mediumDashDot: [1.76, 'dash-dot'], dashDotDot: [0.74, 'dash-dot-dot'], mediumDashDotDot: [1.76, 'dash-dot-dot'], slantDashDot: [1.76, 'fine-dashed'], double: [1.76, 'double'],
};

function lineOf({ style, width }: OdfBorder): LineStyle {
  const isThin = width < 1.3;
  switch (style) {
    case 'none': return 'none';
    case 'double': return 'double';
    case 'dotted': return width < 0.3 ? 'hair' : 'dotted';
    case 'dashSmallGap': return isThin ? 'dashed' : 'slantDashDot';
    case 'dashed': return isThin ? 'dashed' : 'mediumDashed';
    case 'dotDash': return isThin ? 'dashDot' : 'mediumDashDot';
    case 'dotDotDash': return isThin ? 'dashDotDot' : 'mediumDashDotDot';
    default: return width < 0.3 ? 'hair' : isThin ? 'thin' : width < 2.2 ? 'medium' : 'thick';
  }
}

function readBorder(text: string | undefined, themed: Color | undefined): CellBorder | undefined {
  const border = parseBorder(text);
  if (!border) return undefined;
  const style = lineOf(border), shown = themed ? sheetColor(themed) : border.color;
  return style === 'none' ? { style } : { style, ...(shown && { color: shown }), ...(style === 'hair' && border.style !== 'dotted' && { solid: true }) };
}

function readBorders(attributes: Attributes, element: XmlElement | undefined): CellBorders | undefined {
  const result: Mutable<CellBorders> = {};
  for (const side of SIDES) {
    const border = readBorder(attributes[`fo:border-${side}`] ?? attributes['fo:border'], complexColor(element, `loext:border-${side}-complex-color`));
    if (border) result[side] = border;
  }
  const up = readBorder(attributes['style:diagonal-bl-tr'], undefined), down = readBorder(attributes['style:diagonal-tl-br'], undefined);
  const isUp = up !== undefined && up.style !== 'none', isDown = down !== undefined && down.style !== 'none';
  if (isUp || isDown) result.diagonal = isUp ? up : down!;
  if (isUp) result.diagonalUp = true;
  if (isDown) result.diagonalDown = true;
  for (const _ in result) return result;
  return undefined;
}

// ---- alignment ----

export const HORIZONTAL = words<NonNullable<CellAlign['horizontal']>>({ start: 'left', left: 'left', center: 'center', end: 'right', right: 'right', justify: 'justify' });
export const VERTICAL = words<NonNullable<CellAlign['vertical']>>({ bottom: 'bottom', automatic: 'bottom', top: 'top', middle: 'center', justify: 'justify' });
export const READING = words<NonNullable<CellAlign['readingOrder']>>({ page: 'context', 'lr-tb': 'ltr', 'rl-tb': 'rtl', lr: 'ltr', rl: 'rtl' });

function readAlign(cell: Attributes, paragraph: Attributes, normal: CellFont | undefined): CellAlign | undefined {
  const result: Mutable<CellAlign> = {};
  // Numbers go to the right and texts to the left, unless the alignment is said to be meant
  const source = cell['style:text-align-source'], side = HORIZONTAL.read(paragraph['fo:text-align']);
  if (cell['style:repeat-content'] === 'true') result.horizontal = 'fill';
  else if (source === 'value-type') result.horizontal = 'general';
  else if (side) result.horizontal = side === 'justify' && paragraph['css3t:text-justify'] === 'distribute' ? 'distributed' : side;
  const vertical = VERTICAL.read(cell['style:vertical-align']);
  if (vertical) result.vertical = vertical === 'justify' && (cell['loext:vertical-justify'] ?? cell['style:vertical-justify']) === 'distribute' ? 'distributed' : vertical;
  if (cell['fo:wrap-option']) result.wrap = cell['fo:wrap-option'] === 'wrap';
  if (cell['style:shrink-to-fit']) result.shrink = cell['style:shrink-to-fit'] === 'true';
  const turned = angle(cell['style:rotation-angle']);
  if (cell['style:direction'] === 'ttb') result.rotation = 'stacked';
  else if (turned !== undefined) result.rotation = toRotation(turned);
  const indent = length(paragraph['fo:margin-left']);
  if (indent !== undefined) result.indent = Math.round(indent / indentStep(normal, indent));
  // The room is the same on all sides. More of it on the side that the text is at is an indent.
  const paddings = SIDES.map((name) => length(cell[`fo:padding-${name}`] ?? cell['fo:padding'])).filter((size) => size !== undefined);
  if (paddings.length) {
    result.padding = Math.min(...paddings);
    const more = (length(cell[`fo:padding-${result.horizontal === 'right' ? 'right' : 'left'}`]) ?? 0) - result.padding, steps = Math.round(more / indentStep(normal));
    if (steps > 0) result.indent = (result.indent ?? 0) + steps;
  }
  const reading = READING.read(paragraph['style:writing-mode']);
  if (reading) result.readingOrder = reading;
  for (const _ in result) return result;
  return undefined;
}

// `angle` counts clockwise. Cells can only be turned a quarter to each side; upside down is not turned.
function toRotation(clockwise: number): number {
  const counted = Math.round(clockwise > 180 ? 360 - clockwise : -clockwise);
  return (Math.abs(counted) <= 90 ? counted : counted > 0 ? counted - 180 : counted + 180) + 0;
}
