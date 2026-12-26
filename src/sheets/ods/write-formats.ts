// Formats → cell styles: named styles as common ones, based on 'Default', and what cells have besides as automatic ones
// that are based on these. Changes that conditions make are common styles too, for so LibreOffice finds them.
import { resolveColor, toHex, WHITE, type Color } from '../../core/color.ts';
import { entryOf } from '../../core/entries.ts';
import { writeCharacter } from '../../core/odf/character.ts';
import { writeDataStyle } from '../../core/odf/data-styles.ts';
import { StyleBook, type OdfOutput } from '../../core/odf/output.ts';
import { encodeName, toLength, writeComplexColor } from '../../core/odf/values.ts';
import { SIDES } from '../../core/odf/borders.ts';
import { xml, type XmlElement } from '../../core/package/xml.ts';
import type { CharacterProps, Hyperlink } from '../../core/text/properties.ts';
import { NORMAL, styleFormat } from '../format.ts';
import type { CellAlign, CellBorder, CellFill, CellFont, CellFormat, Workbook } from '../model.ts';
import { DEFAULT, HORIZONTAL, LINES, READING, VERTICAL } from './formats.ts';
import { indentStep } from './indent.ts';
import { hrefOf, LINKS } from './links.ts';

const FAMILY = 'table-cell';
// How much of a pattern is its own color; the rest is the background's. OpenDocument only has plain fills.
const PATTERNS: Readonly<Record<string, number>> = { gray125: 0.125, gray0625: 0.0625, lightGray: 0.25, mediumGray: 0.5, darkGray: 0.75 };
const DOUBLE = '0.51pt 0.74pt 0.51pt'; // the lines of a double border and the room between them

export class FormatWriter {
  readonly #workbook: Pick<Workbook, 'styles' | 'calculation'>;
  readonly #out: OdfOutput;
  readonly #common = new StyleBook('C');   // data styles that common styles name
  readonly #cells = new Map<CellFormat, string>();
  readonly #mapped = new Map<readonly XmlElement[], Map<CellFormat | undefined, string>>();
  readonly #conditions = new Map<string, { readonly name: string; readonly element: XmlElement }>();
  readonly #normal: CellFont;
  readonly #rgb: (color: Color) => string;

  constructor(workbook: Pick<Workbook, 'styles' | 'calculation'>, out: OdfOutput) {
    this.#workbook = workbook;
    this.#out = out;
    this.#rgb = out.rgb.bind(out);
    this.#normal = styleFormat(workbook.styles).font ?? {};
  }

  // The style of a cell. `link`: where the text of the cell cannot have it. `maps`: how the cell looks under conditions.
  cell(format: CellFormat | undefined, link?: Hyperlink, maps?: readonly XmlElement[]): string {
    if (link) return this.#cell(format ?? {}, link, maps);
    if (maps) {
      let names = this.#mapped.get(maps), name = names?.get(format);
      if (!names) this.#mapped.set(maps, (names = new Map()));
      if (name === undefined) names.set(format, (name = this.#cell(format ?? {}, undefined, maps)));
      return name;
    }
    if (!format) return DEFAULT;
    let name = this.#cells.get(format);
    if (name === undefined) this.#cells.set(format, (name = this.#cell(format)));
    return name;
  }
  #cell({ style, ...own }: CellFormat, link?: Hyperlink, maps: readonly XmlElement[] = []): string {
    const parent = style === undefined || style === NORMAL || !(Object.hasOwn(this.#workbook.styles, style)) ? DEFAULT : encodeName(style);
    return this.#out.content.style(FAMILY, [...this.#properties(own, link), ...maps], { parent, 'style:data-style-name': this.#code(own.number, this.#out.content) }) ?? parent;
  }

  // The style for what a condition changes.
  condition(format: CellFormat | undefined): string {
    if (!format) return DEFAULT;
    const { style: _, ...own } = format, attributes = { 'style:family': FAMILY, 'style:parent-style-name': DEFAULT, 'style:data-style-name': this.#code(own.number, this.#common) }, content = this.#properties(own), key = JSON.stringify([attributes, content]);
    let found = this.#conditions.get(key);
    if (!found) {
      const name = `ConditionalStyle_${this.#conditions.size + 1}`;
      this.#conditions.set(key, (found = { name, element: xml('style:style', { 'style:name': encodeName(name), 'style:display-name': name, ...attributes }, content) }));
    }
    return found.name;
  }

  // What is said of characters.
  text = (props: CharacterProps | CellFont | undefined): XmlElement | undefined => writeCharacter(props?.outline === false ? { ...props, outline: { fill: { type: 'none' } } } as CharacterProps : props as CharacterProps, { font: (name) => this.#out.font(name), rgb: this.#rgb });

  // The common styles, when all others are known.
  common(): XmlElement[] {
    const { styles } = this.#workbook, normal = styleFormat(styles), usual = this.text({ ...(normal.font?.font && { font: normal.font.font }), ...(normal.font?.size && { size: normal.font.size }) });
    const named = Object.keys(styles).filter((name) => name !== NORMAL).map((name) => {
      const format = styleFormat(styles, name), encoded = encodeName(name), isBased = Object.keys(normal).every((key) => saysAllOf(normal[key as 'font'], format[key as 'font']));
      return xml('style:style', {
        'style:name': encoded === DEFAULT ? 'Default_20_1' : encoded, 'style:display-name': encoded === name ? undefined : name, 'style:family': FAMILY, 'style:parent-style-name': isBased ? DEFAULT : undefined, 'style:data-style-name': this.#code(format.number, this.#common),
      }, this.#properties(format));
    });
    const first = xml('style:style', { 'style:name': DEFAULT, 'style:family': FAMILY, 'style:data-style-name': this.#code(normal.number, this.#common) }, this.#properties(normal));
    const { decimals } = this.#workbook.calculation, cells = decimals !== undefined && xml('style:table-cell-properties', { 'style:decimal-places': decimals });
    return [xml('style:default-style', { 'style:family': FAMILY }, cells, usual), ...this.#common.elements, first, ...named, ...[...this.#conditions.values()].map(({ element }) => element)];
  }

  #code(number: string | undefined, book: StyleBook): string | undefined {
    return number === undefined ? undefined : book.add('N', (name) => writeDataStyle(number, name));
  }

  #properties({ font, fill, borders, align, locked, formulaHidden }: CellFormat, link?: Hyperlink): XmlElement[] {
    const cell: Record<string, string | undefined> = {}, paragraph: Record<string, string | undefined> = {}, themed: (XmlElement | undefined)[] = [];
    if (fill) {
      const color = this.#fillColor(fill);
      cell['fo:background-color'] = color ? `#${this.#rgb(color).toLowerCase()}` : 'transparent';
      themed.push(writeComplexColor(color, 'loext:background-complex-color'));
    }
    if (borders) {
      for (const side of SIDES) {
        const border = borders[side];
        if (!border) continue;
        cell[`fo:border-${side}`] = this.#line(border);
        if (border.style === 'double') cell[`style:border-line-width-${side}`] = DOUBLE;
        if (border.style !== 'none') themed.push(writeComplexColor(border.color, `loext:border-${side}-complex-color`));
      }
      const { diagonal, diagonalUp, diagonalDown } = borders;
      if (diagonal || diagonalUp !== undefined) cell['style:diagonal-bl-tr'] = diagonalUp && diagonal ? this.#line(diagonal) : 'none';
      if (diagonal || diagonalDown !== undefined) cell['style:diagonal-tl-br'] = diagonalDown && diagonal ? this.#line(diagonal) : 'none';
    }
    if (locked !== undefined || formulaHidden !== undefined) cell['style:cell-protect'] = [locked === false ? '' : 'protected', formulaHidden ? 'formula-hidden' : ''].filter(Boolean).join(' ') || 'none';
    if (align) this.#align(align, cell, paragraph);
    const properties = (name: string, attributes: Record<string, string | undefined>, children: readonly (XmlElement | undefined)[] = []): XmlElement[] =>
      (Object.values(attributes).some((value) => value !== undefined) || children.some(Boolean) ? [xml(name, attributes, children)] : []);
    const text = font && this.text(font), href = link && hrefOf(link);
    if (href) themed.push(...LINKS.map((name) => xml(name, { 'xlink:href': href, 'xlink:type': 'simple', 'office:title': name === 'loext:hyperlink' ? link.tooltip : undefined })));
    return [...properties('style:table-cell-properties', cell, themed), ...properties('style:paragraph-properties', paragraph), ...(text ? [text] : [])];
  }

  #line({ style, color }: CellBorder): string {
    if (style === 'none') return 'none';
    const [width, look] = LINES[style];
    return `${toLength(width)} ${look} #${color ? this.#rgb(color).toLowerCase() : '000000'}`;
  }

  #fillColor(fill: CellFill): Color | undefined {
    if (fill.type === 'gradient') {
      this.#out.warn('Gradients behind cells become the color that they begin with');
      return fill.stops[0]?.color;
    }
    const { pattern, color = { auto: true }, background } = fill;
    if (pattern === 'none') return undefined;
    if (pattern === 'solid') return fill.color ?? background;
    this.#out.warn('Patterns behind cells become the color that they look like from afar');
    const share = entryOf(PATTERNS, pattern) ?? (pattern.startsWith('light') ? 0.25 : 0.5), { colors } = this.#out;
    const own = resolveColor(color, colors), behind = background ? resolveColor(background, colors) : WHITE, mix = (i: 0 | 1 | 2): number => behind[i] + (own[i] - behind[i]) * share;
    return { rgb: toHex([mix(0), mix(1), mix(2), 1]) };
  }

  #align({ horizontal, vertical, wrap, shrink, rotation, indent, padding, readingOrder }: CellAlign, cell: Record<string, string | undefined>, paragraph: Record<string, string | undefined>): void {
    if (horizontal) {
      cell['style:text-align-source'] = horizontal === 'general' ? 'value-type' : 'fix';
      cell['style:repeat-content'] = horizontal === 'fill' ? 'true' : 'false';
      if (horizontal === 'centerContinuous') this.#out.warn('Text in the middle of several cells is written in the middle of its own');
      if (horizontal !== 'general') paragraph['fo:text-align'] = horizontal === 'centerContinuous' ? 'center' : horizontal === 'distributed' ? 'justify' : HORIZONTAL.write(horizontal) ?? 'start';
      if (horizontal === 'distributed') paragraph['css3t:text-justify'] = 'distribute';
      else if (horizontal === 'justify') paragraph['css3t:text-justify'] = 'auto';
    }
    if (vertical) {
      cell['style:vertical-align'] = vertical === 'distributed' ? 'justify' : VERTICAL.write(vertical);
      if (vertical === 'distributed' || vertical === 'justify') cell['loext:vertical-justify'] = vertical === 'distributed' ? 'distribute' : 'auto';
    }
    if (wrap !== undefined) cell['fo:wrap-option'] = wrap ? 'wrap' : 'no-wrap';
    if (shrink !== undefined) cell['style:shrink-to-fit'] = shrink ? 'true' : 'false';
    if (rotation === 'stacked') cell['style:direction'] = 'ttb';
    else if (rotation !== undefined) Object.assign(cell, { 'style:direction': 'ltr', 'style:rotation-angle': String(rotation < 0 ? rotation + 360 : rotation) });
    if (indent !== undefined) paragraph['fo:margin-left'] = toLength(indent * indentStep(this.#normal));
    if (padding !== undefined) cell['fo:padding'] = toLength(padding);
    if (readingOrder) paragraph['style:writing-mode'] = readingOrder === 'context' ? 'page' : READING.write(readingOrder);
  }
}

// Named styles do not take from each other in the model. One can be based on another here if it says all that the other does.
const saysAllOf = (base: unknown, own: unknown): boolean => base === undefined || (own !== undefined && (typeof base !== 'object' || base === null || Object.keys(base).every((key) => saysAllOf(entryOf(base as Record<string, unknown>, key), entryOf(own as Record<string, unknown>, key)))));
