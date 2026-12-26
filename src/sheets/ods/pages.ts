// Page styles of sheets: a table's style names a master page (§16.9), which has headers and footers and names a page layout
// (§16.5) with the paper, the margins and what is printed ↔ a sheet's page setup. Headers are texts with codes in them for us.
import { closed } from '../../core/odf/inline.ts';
import type { Color } from '../../core/color.ts';
import { entryOf } from '../../core/entries.ts';
import { readCharacter } from '../../core/odf/character.ts';
import { parseKept } from '../../core/odf/kept.ts';
import type { StyleBook } from '../../core/odf/output.ts';
import type { OdfStyles } from '../../core/odf/styles.ts';
import { characterReader } from '../../core/odf/text.ts';
import { amount, encodeName, integer, length, percent, round, toLength, toPercent, type Attributes, type Mutable } from '../../core/odf/values.ts';
import { child, elements, isElement, writeXml, xml, type XmlElement, type XmlNode } from '../../core/package/xml.ts';
import { PAPERS } from '../layout/print/setup.ts';
import { parseHeader, type HeaderRun, type Part } from '../layout/print/header-footer.ts';
import type { CellFont, PageSetup } from '../model.ts';
import { areaFor, isSameArea, marginOf, placeOf, textHeight, type HeaderFooter, type Kind, type Place } from './areas.ts';
import { cellFont } from './formats.ts';

type Font = (font: CellFont) => XmlElement | undefined; // the properties of a span that looks so

const LAYOUT = 'style:page-layout-properties', AREA = 'style:header-footer-properties';
const USUAL_MARGIN = 56.69;                // 2 cm, where a layout says nothing
const USUAL_EDGE = 21.6;                  // 0.3 inches from the edge to where a header would be, as Excel has it
const NO_AREA = { 'fo:min-height': '0pt' }; // where there is one that says nothing
const PARTS = [['left', 'style:region-left', '&L'], ['center', 'style:region-center', '&C'], ['right', 'style:region-right', '&R']] as const;
const VARIANTS = [['odd', ''], ['even', '-left'], ['first', '-first']] as const;

// ---- paper ----

const NEAR = 1.5;                          // points: sizes are rounded in many ways
const COMMON = [9, 1, 5, 8, 11, 7, 3, 13, 12, 66]; // sizes that others are nearly the same as

function paperOf(width: number, height: number): number | undefined {
  const isLike = (number: number): boolean => { const [w, h] = PAPERS[number]!; return Math.abs(w - width) < NEAR && Math.abs(h - height) < NEAR; };
  return COMMON.find(isLike) ?? Object.keys(PAPERS).map(Number).find(isLike);
}

// Pages in LibreOffice where a file says nothing of them
const NEW_HEADERS: HeaderFooter = { oddHeader: '&C&A', oddFooter: '&CPage &P' };

function newPage(): PageSetup {
  const [header, footer] = (['header', 'footer'] as const).map((kind) => placeOf(kind, undefined, USUAL_MARGIN, textHeight(NEW_HEADERS, kind), 1));
  return { margins: { left: USUAL_MARGIN, right: USUAL_MARGIN, top: header!.cells, bottom: footer!.cells, header: header!.text, footer: footer!.text }, headerFooter: NEW_HEADERS };
}

// ---- reading ----

export class PageReader {
  readonly #masters = new Map<string, XmlElement>();
  readonly #styles: OdfStyles;
  readonly #known = new Map<XmlElement, PageSetup>();

  readonly #usual: CellFont;

  // `usual`: the font of cells without one, which headers have as well.
  constructor(master: XmlElement | undefined, styles: OdfStyles, usual: CellFont = {}) {
    this.#styles = styles;
    this.#usual = usual;
    for (const element of elements(master, 'style:master-page')) this.#masters.set(element.attributes['style:name'] ?? '', element);
  }

  // By the name of the master page; without one it is the first.
  read(name: string | undefined): PageSetup {
    const master = this.#masters.get(name ?? '') ?? this.#masters.get('Default') ?? [...this.#masters.values()][0];
    if (!master) return newPage();
    let page = this.#known.get(master);
    if (!page) this.#known.set(master, (page = this.#page(master)));
    return page;
  }

  #page(master: XmlElement): PageSetup {
    const layout = this.#styles.named('style:page-layout', master.attributes['style:page-layout-name']), attributes = child(layout, LAYOUT)?.attributes ?? {}, page: Mutable<PageSetup> = {};
    const across = length(attributes['fo:page-width']), down = length(attributes['fo:page-height']), landscape = attributes['style:print-orientation'] === 'landscape' || (across !== undefined && down !== undefined && across > down);
    if (across && down) {
      const [width, height] = landscape ? [down, across] : [across, down], paper = paperOf(width, height);
      if (paper === undefined) Object.assign(page, { width, height });
      else page.paper = paper;
    }
    if (landscape) page.landscape = true;
    const margin = (side: string): number => length(attributes[`fo:margin-${side}`] ?? attributes['fo:margin']) ?? USUAL_MARGIN;
    const texts = this.#texts(master);
    const said = percent(attributes['style:scale-to']), scale = said !== undefined && said > 0 ? said : 1, kept: string[] = [];
    const [header, footer] = (['header', 'footer'] as const).map((kind): Place => {
      const edge = margin(kind === 'header' ? 'top' : 'bottom'), hasText = texts !== undefined && Object.keys(texts).some((key) => key.toLowerCase().endsWith(kind));
      const area = child(layout, `style:${kind}-style`), own = child(area, AREA)?.attributes;
      if (!isShown(child(master, `style:${kind}`)) || (!own && !hasText)) return { text: Math.min(edge, USUAL_EDGE), cells: edge };
      const height = textHeight(texts, kind, this.#usual.size), place = placeOf(kind, own ?? (area && NO_AREA), edge, height, scale);
      // Only what the place does not tell
      if (own && !isSameArea(areaFor(kind, place, height, scale).attributes, own)) kept.push(writeXml(xml(`style:${kind}-style`, null, xml(AREA, own))));
      return hasText ? place : { ...place, text: Math.min(place.cells, USUAL_EDGE) };
    }) as [Place, Place];
    page.margins = { left: margin('left'), right: margin('right'), top: header.cells, bottom: footer.cells, header: header.text, footer: footer.text };
    if (kept.length) page.extra = kept.join('');

    const pages = integer(attributes['style:scale-to-pages']), wide = integer(attributes['style:scale-to-X'] ?? attributes['loext:scale-to-X']), high = integer(attributes['style:scale-to-Y'] ?? attributes['loext:scale-to-Y']);
    if (scale !== 1) page.scale = scale;
    if (pages) Object.assign(page, { fitWidth: 1, fitHeight: pages });
    if (wide || high) Object.assign(page, { fitWidth: wide ?? 0, fitHeight: high ?? 0 });
    const printed = new Set((attributes['style:print'] ?? '').split(/\s+/)), centered = attributes['style:table-centering'] ?? '';
    if (printed.has('grid')) page.gridLines = true;
    if (printed.has('headers')) page.headings = true;
    if (printed.has('annotations')) page.comments = 'atEnd';
    if (/horizontal|both/.test(centered)) page.centerHorizontally = true;
    if (/vertical|both/.test(centered)) page.centerVertically = true;
    if (attributes['style:print-page-order'] === 'ltr') page.order = 'overThenDown';
    const first = integer(attributes['style:first-page-number']);
    if (first) page.firstPage = first;
    if (texts) page.headerFooter = texts;
    return page;
  }

  #texts(master: XmlElement): HeaderFooter | undefined {
    const result: Mutable<HeaderFooter> = {};
    for (const [variant, suffix] of VARIANTS) {
      for (const kind of ['Header', 'Footer'] as const) {
        const element = child(master, `style:${kind.toLowerCase()}${suffix}`);
        // One of its own only counts where there is one at all
        if (!isShown(element) || !isShown(child(master, `style:${kind.toLowerCase()}`))) continue;
        const text = this.#text(element!);
        if (variant === 'even') result.differentOddEven = true;
        if (variant === 'first') result.differentFirst = true;
        if (text) result[`${variant}${kind}`] = text;
      }
    }
    return Object.keys(result).length ? result : undefined;
  }

  #text(element: XmlElement): string {
    const regions = PARTS.flatMap(([, name, code]) => { const region = child(element, name), text = region && this.#paragraphs(region); return text ? [code + text] : []; });
    const loose = this.#paragraphs(element);
    return (loose ? `&C${loose}` : '') + regions.join('');
  }

  #paragraphs(parent: XmlElement): string {
    const lines = [...elements(parent, 'text:p')];
    let last: CellFont = {}, out = '';
    const write = (text: string, font: CellFont): void => {
      if (!text) return;
      out += fontCodes(last, font, this.#usual, /^\d/.test(text)) + text;
      last = font;
    };
    const visit = (node: XmlElement, font: CellFont): void => {
      for (const inner of node.children) {
        if (typeof inner === 'string') write(inner.replace(/\s+/g, ' ').replaceAll('&', '&&'), font);
        else if (isElement(inner)) {
          const { name, attributes } = inner;
          if (name === 'text:s') write(' '.repeat(amount(attributes['text:c'], 100) ?? 1), font);
          else if (name === 'text:tab') write(' ', font);
          else if (name === 'text:line-break') write('\n', font);
          else if (name === 'text:file-name') write(entryOf({ full: '&Z&F', path: '&Z' } as Record<string, string>, attributes['text:display'] ?? '') ?? '&F', font);
          else if (Object.hasOwn(FIELDS, name)) write(entryOf(FIELDS, name)!, font);
          else if (name === 'text:span') visit(inner, { ...font, ...this.#font(attributes['text:style-name']) });
          else visit(inner, font);
        }
      }
    };
    lines.forEach((line, i) => {
      if (i) out += '\n';
      visit(line, {});
    });
    return out;
  }

  // Only what differs from the usual text can be told apart in the codes.
  #font(name: string | undefined): CellFont {
    const { font, size, bold, italic, underline, strike, color, script } = cellFont(readCharacter(this.#styles.merged(this.#styles.find('text', name), 'style:text-properties'), characterReader({ styles: this.#styles }, undefined, false))) ?? {};
    return {
      ...(font?.latin && font.latin !== this.#usual.font?.latin && { font: { latin: font.latin } }), ...(size && size !== this.#usual.size && { size }), ...(bold && { bold }), ...(italic && { italic }), ...(underline && underline !== 'none' && { underline: underline === 'double' ? 'double' : 'single' }),
      ...(strike && strike !== 'none' && { strike: 'single' }), ...(color && 'rgb' in color && color.rgb !== '000000' && { color }), ...(script && script !== 'normal' && { script }),
    };
  }
}

const isShown = (element: XmlElement | undefined): boolean => element !== undefined && element.attributes['style:display'] !== 'false';
const FIELDS: Readonly<Record<string, string>> = { 'text:sheet-name': '&A', 'text:page-number': '&P', 'text:page-count': '&N', 'text:date': '&D', 'text:time': '&T' };

// The codes that lead from one look to another. The size comes first, for digits after it would be read as part of it.
function fontCodes(from: CellFont, to: CellFont, usual: CellFont, isBeforeDigit: boolean): string {
  let codes = '';
  const toggle = (code: string, before: unknown, after: unknown): void => { if (Boolean(before) !== Boolean(after)) codes += code; };
  if (to.size !== from.size) codes += `&${Math.round(to.size ?? usual.size ?? 10)}`;
  if (to.color && 'rgb' in to.color && (!from.color || !('rgb' in from.color) || from.color.rgb !== to.color.rgb)) codes += `&K${to.color.rgb}`;
  else if (from.color && !to.color) codes += '&K000000';
  if (to.font?.latin !== from.font?.latin) codes += `&"${to.font?.latin ?? usual.font?.latin ?? '-'},${to.bold && to.italic ? 'Bold Italic' : to.bold ? 'Bold' : to.italic ? 'Italic' : 'Regular'}"`;
  else {
    toggle('&B', from.bold, to.bold);
    toggle('&I', from.italic, to.italic);
  }
  toggle('&U', from.underline === 'single', to.underline === 'single');
  toggle('&E', from.underline === 'double', to.underline === 'double');
  toggle('&S', from.strike, to.strike);
  toggle('&X', from.script === 'super', to.script === 'super');
  toggle('&Y', from.script === 'sub', to.script === 'sub');
  // A size is not to run into digits that follow
  return isBeforeDigit && /&\d+$/.test(codes) ? `${codes}&"-,${to.bold && to.italic ? 'Bold Italic' : to.bold ? 'Bold' : to.italic ? 'Italic' : 'Regular'}"` : codes;
}

// ---- writing ----

const fileName = (what: string): XmlElement => xml('text:file-name', { 'text:display': what }, '???');
const CODES: Readonly<Record<string, () => XmlElement>> = {
  page: () => xml('text:page-number', null, '1'), pages: () => xml('text:page-count', null, '99'), date: () => xml('text:date', null, ''), time: () => xml('text:time', null, ''),
  sheet: () => xml('text:sheet-name', null, '???'), file: () => fileName('name-and-extension'), path: () => fileName('path'),
};

export interface PageTarget {
  readonly book: StyleBook;                // of styles.xml
  readonly font: Font;
  readonly size?: number;                  // of cells that have none, which headers have as well
  readonly rgb: (color: Color) => string;
}

// A master page and its layout for a sheet.
export function writePage(page: PageSetup = {}, name: string, { book, font, size: usualSize }: PageTarget): XmlElement {
  const { margins = { left: 50.4, right: 50.4, top: 54, bottom: 54, header: 21.6, footer: 21.6 }, headerFooter = {} } = page;
  const [width, height] = page.width && page.height ? [page.width, page.height] : PAPERS[page.paper ?? 0] ?? [], size = page.landscape ? [height, width] : [width, height];
  const has = { header: Boolean(headerFooter.oddHeader || headerFooter.evenHeader || headerFooter.firstHeader), footer: Boolean(headerFooter.oddFooter || headerFooter.evenFooter || headerFooter.firstFooter) };
  const kept = new Map((page.extra ? parseKept(page.extra) : []).map((element) => [element.name, child(element, AREA)?.attributes]));
  const areaOf = (kind: Kind): { readonly margin: number; readonly attributes?: Attributes } => {
    const cells = margins[kind === 'header' ? 'top' : 'bottom'], place = { text: Math.min(margins[kind], cells), cells }, before = kept.get(`style:${kind}-style`);
    if (!has[kind]) return { margin: cells };
    const height = textHeight(headerFooter, kind, usualSize), margin = before && marginOf(kind, before, place, height, page.scale ?? 1);
    return margin === undefined ? areaFor(kind, place, height, page.scale ?? 1) : { margin, attributes: before! };
  };
  const header = areaOf('header'), footer = areaOf('footer');
  const { fitWidth, fitHeight, scale } = page, isFitted = fitWidth !== undefined || fitHeight !== undefined;
  const centering = page.centerHorizontally && page.centerVertically ? 'both' : page.centerHorizontally ? 'horizontal' : page.centerVertically ? 'vertical' : undefined;
  const print = [page.comments && page.comments !== 'none' && 'annotations', 'charts drawings', page.gridLines && 'grid', page.headings && 'headers', 'objects zero-values'].filter(Boolean).join(' ');
  const layout = book.add('pm', (style) => xml('style:page-layout', { 'style:name': style }, xml(LAYOUT, {
    'fo:page-width': size[0] && toLength(size[0]), 'fo:page-height': size[1] && toLength(size[1]), 'style:num-format': '1', 'style:print-orientation': page.landscape ? 'landscape' : 'portrait',
    'fo:margin-top': toLength(header.margin), 'fo:margin-bottom': toLength(footer.margin), 'fo:margin-left': toLength(margins.left), 'fo:margin-right': toLength(margins.right),
    'style:print-page-order': page.order === 'overThenDown' ? 'ltr' : 'ttb', 'style:first-page-number': page.firstPage ?? 'continue',
    'style:scale-to': isFitted ? undefined : toPercent(scale ?? 1), 'style:scale-to-X': isFitted && (fitWidth ?? 1) > 0 ? fitWidth ?? 1 : undefined, 'style:scale-to-Y': isFitted && (fitHeight ?? 1) > 0 ? fitHeight ?? 1 : undefined,
    'style:table-centering': centering, 'style:print': print, 'style:writing-mode': 'lr-tb',
  }), xml('style:header-style', null, header.attributes && xml(AREA, header.attributes)), xml('style:footer-style', null, footer.attributes && xml(AREA, footer.attributes))));

  const texts = (kind: 'Header' | 'Footer'): XmlElement[] => VARIANTS.map(([variant, suffix]) => {
    const isOwn = variant === 'odd' ? has[kind === 'Header' ? 'header' : 'footer'] : variant === 'even' ? headerFooter.differentOddEven : headerFooter.differentFirst;
    const tag = `style:${kind.toLowerCase()}${suffix}`;
    return isOwn && has[kind === 'Header' ? 'header' : 'footer'] ? xml(tag, null, writeHeader(headerFooter[`${variant}${kind}`] ?? '', book, font)) : xml(tag, { 'style:display': 'false' });
  });
  const encoded = encodeName(name);
  return xml('style:master-page', { 'style:name': encoded, 'style:display-name': encoded === name ? undefined : name, 'style:page-layout-name': layout }, texts('Header'), texts('Footer'));
}

function writeHeader(source: string, book: StyleBook, font: Font): XmlElement[] {
  const parts = parseHeader(source);
  return PARTS.flatMap(([part, name]) => (parts[part as Part].length ? [xml(name, null, writeRuns(parts[part as Part], book, font))] : []));
}

function writeRuns(runs: readonly HeaderRun[], book: StyleBook, font: Font): XmlElement[] {
  const lines: XmlNode[][] = [[]];
  const add = (nodes: readonly XmlNode[], own: CellFont): void => {
    const style = Object.keys(own).length ? book.style('text', [font(own)]) : undefined;
    lines.at(-1)!.push(...(style && nodes.length ? [xml('text:span', { 'text:style-name': style }, nodes)] : nodes));
  };
  for (const [i, run] of runs.entries()) {
    const next = runs[i + 1], before = runs[i - 1], isField = (one: HeaderRun | undefined, field: string): boolean => one !== undefined && 'field' in one && one.field === field;
    if (isField(run, 'path') && isField(next, 'file')) add([fileName('full')], run.font);
    else if (isField(run, 'file') && isField(before, 'path')) continue;
    else if ('text' in run) {
      run.text.split(/\r\n|\r|\n/).forEach((text, i) => {
        if (i) lines.push([]);
        add([...text.matchAll(/ {2,}|^ | $|(?:[^ ]| (?! |$))+/g)].map(([piece]) => (piece.trim() ? piece : xml('text:s', { 'text:c': piece.length > 1 ? piece.length : undefined }))), run.font);
      });
    } else if (run.field in CODES) add([CODES[run.field]!()], run.font);
  }
  return lines.map((nodes) => xml('text:p', null, closed(nodes)));
}
