// Sheets as a page with tables, for browsers and for the clipboard: cells as they look, with what they hold beside it in
// the way Excel reads it. What is hidden is left out.
import { toBase64 } from '../../core/base64.ts';
import { resolveColor, toHex, type Color, type ColorContext } from '../../core/color.ts';
import { entryOf } from '../../core/entries.ts';
import { cssString, escapeHtml, html, writeHtml as serialize } from '../../core/html/write.ts';
import type { XmlNode } from '../../core/package/xml.ts';
import { isParagraph, isRichText, type RichText } from '../../core/text/text.ts';
import { fromPixels } from '../../core/units.ts';
import { formatAt } from '../format.ts';
import type { CellRange } from '../grid.ts';
import type { CellBorder, CellComment, CellFont, CellFormat, Scalar, Sheet, Workbook } from '../model.ts';
import { codeName, formatValue } from '../number/index.ts';
import { bounds, cellName, intersection, parseCell, parseRange } from '../refs.ts';
import { COLUMN_UNIT, USUAL_COLUMN } from '../widths.ts';

export interface HtmlWriteOptions {
  readonly sheet?: number;                 // default: all that are visible
  readonly range?: string;                 // of the sheet
  readonly locale?: string;
}

export function writeHtml(workbook: Workbook, options: HtmlWriteOptions = {}): string {
  const looks = new Looks(workbook),
    sheets =
      options.sheet === undefined
        ? workbook.sheets.filter(({ state = 'visible' }) => state === 'visible')
        : [workbook.sheets[options.sheet]!];
  const notes: CellComment[] = [];
  const tables = sheets
    .map((sheet) => ({ name: sheet.name, table: tableOf(workbook, sheet, looks, options, notes) }))
    .filter(({ table }) => table !== undefined);
  const body = tables.flatMap(({ name, table }) => (tables.length > 1 ? [html('h2', {}, name), table!] : [table!]));
  if (notes.length)
    body.push(html('div', { style: 'mso-element:comment-list' }, ...notes.map((note, i) => noteOf(note, i + 1, looks))));
  const title = workbook.properties.title ?? sheets[0]?.name ?? '';
  return `<!DOCTYPE html>\n${serialize(
    html(
      'html',
      {
        'xmlns:v': 'urn:schemas-microsoft-com:vml',
        'xmlns:x': 'urn:schemas-microsoft-com:office:excel',
        'xmlns:o': 'urn:schemas-microsoft-com:office:office',
      },
      html('head', {}, html('meta', { charset: 'utf-8' }), html('title', {}, title), html('style', {}, looks.css())),
      html('body', {}, ...body),
    ),
  )}\n`;
}

function tableOf(
  workbook: Workbook, sheet: Sheet, looks: Looks,
  { range: wanted, locale = 'en-US' }: HtmlWriteOptions,
  notes: CellComment[],
): XmlNode | undefined {
  const merges = (sheet.merges ?? []).flatMap((name) => parseRange(name) ?? []),
    said = wanted === undefined ? undefined : parseRange(wanted);
  const pictures = picturesOf(workbook, sheet),
    used = sheet.grid.used,
    all = bounds([...(used ? [used] : []), ...merges, ...[...pictures.keys()].flatMap((cell) => parseRange(cell) ?? [])]);
  const area = said && all ? (intersection(said, all) ?? said) : (said ?? all);
  if (!area) return undefined;
  const columns = shown(area.left, area.right, (at) => sheet.grid.column(at)?.hidden),
    rows = shown(area.top, area.bottom, (at) => sheet.grid.row(at)?.hidden);
  const merged = new Map<string, { readonly rows: number; readonly columns: number } | 'covered'>();
  for (const merge of merges) {
    const inside = intersection(merge, area);
    if (!inside) continue;
    const down = rows.filter((row) => row >= inside.top && row <= inside.bottom),
      across = columns.filter((column) => column >= inside.left && column <= inside.right);
    down.forEach((row, i) =>
      across.forEach((column, j) =>
        merged.set(`${row},${column}`, i || j ? 'covered' : { rows: down.length, columns: across.length }),
      ),
    );
  }
  const { date1904 = false } = workbook.calculation,
    links = new Map((sheet.links ?? []).map(({ range, link }) => [range, link]));

  const commented = Map.groupBy(sheet.comments ?? [], ({ cell }) => cell);

  const cellAt = (row: number, column: number): XmlNode[] => {
    const span = merged.get(`${row},${column}`);
    if (span === 'covered') return [];
    // What a merged range shows and holds is in its first cell, which may be in a hidden row
    const from = span
      ? merges.find((merge) => row >= merge.top && row <= merge.bottom && column >= merge.left && column <= merge.right)!
      : { top: row, left: column };
    const cell = sheet.grid.cell(from.top, from.left),
      format = formatAt(workbook, sheet, from.top, from.left),
      { value } = cell ?? {},
      last = span ? formatAt(workbook, sheet, (from as CellRange).bottom, (from as CellRange).right).borders : undefined;
    const full =
      last && (last.right || last.bottom)
        ? {
            ...format,
            borders: { ...format.borders, ...(last.right && { right: last.right }), ...(last.bottom && { bottom: last.bottom }) },
          }
        : format;
    const isRich = isRichText(value),
      { text, color } = isRich ? { text: '', color: undefined } : formatValue(value, format.number, { locale, date1904 });
    let content: XmlNode[] = isRich ? looks.rich(value, format.font) : lines(text);
    if (color) content = [html('span', { style: `color:${looks.color(color)}` }, ...content)];
    const link = links.get(cellName(row, column));
    if (link?.url) content = [html('a', { href: link.url, ...(link.tooltip && { title: link.tooltip }) }, ...content)];
    const attributes = {
      class: looks.classOf(full, isRich || value === undefined ? undefined : value),
      ...(span && {
        ...(span.columns > 1 && { colspan: String(span.columns) }),
        ...(span.rows > 1 && { rowspan: String(span.rows) }),
      }),
      ...holds(isRich ? undefined : value, text),
      ...(cell?.formula !== undefined && { 'x:fmla': `=${cell.formula}` }),
    };
    const called = (commented.get(cellName(row, column)) ?? []).map((note) => callOf(notes.push(note)));
    return [html('td', attributes, ...(pictures.get(cellName(row, column)) ?? []), ...content, ...called)];
  };

  const { columnWidth = USUAL_COLUMN } = sheet.defaults ?? {},
    { columnUnit = COLUMN_UNIT } = workbook;
  return html(
    'table',
    { ...(sheet.view?.rtl && { dir: 'rtl' }) },
    html(
      'colgroup',
      {},
      ...columns.map((column) =>
        html('col', {
          style: `width:${Math.round(fromPixels((sheet.grid.column(column)?.width ?? columnWidth) * columnUnit))}px`,
        }),
      ),
    ),
    html(
      'tbody',
      {},
      ...rows.map((row) => {
        const height = sheet.grid.row(row)?.height;
        return html(
          'tr',
          { ...(height !== undefined && { style: `height:${height}pt` }) },
          ...columns.flatMap((column) => cellAt(row, column)),
        );
      }),
    ),
  );
}

// Notes as Excel writes them: a link in the cell that only browsers see, and the note behind the tables, with its author for
// Excel. Replies become notes of their own.
const forBrowsers = (...nodes: XmlNode[]): XmlNode[] => [{ raw: '<![if !supportAnnotations]>' }, ...nodes, { raw: '<![endif]>' }];
const callOf = (number: number): XmlNode =>
  html(
    'sup',
    { class: 'msocomspan1' },
    ...forBrowsers(html('a', { class: 'msocomanch', href: `#_msocom_${number}`, name: `_msoanchor_${number}` }, `[${number}]`)),
  );
function noteOf({ cell, author, text }: CellComment, number: number, looks: Looks): XmlNode {
  const { top: row, left: column } = parseRange(cell)!, shape = `note${number}`;
  const about = author === undefined ? '' : `<x:Author>${escapeHtml(author)}</x:Author>`;
  const vml = `<!--[if gte mso 9]><xml><v:shape id="${shape}" type="#_x0000_t202" style='visibility:hidden' fillcolor="#ffffe1"><v:textbox/><x:ClientData ObjectType="Note"><x:Row>${row}</x:Row><x:Column>${column}</x:Column>${about}</x:ClientData></v:shape></xml><![endif]-->`;
  return html(
    'div',
    { style: 'mso-element:comment' },
    ...forBrowsers(html('a', { class: 'msocomhide', href: `#_msoanchor_${number}`, name: `_msocom_${number}` }, `[${number}] `)),
    { raw: vml },
    html('div', { 'v:shape': shape, 'class': 'shape' }, ...looks.rich(text, undefined)),
  );
}

function shown(from: number, to: number, isHidden: (at: number) => boolean | undefined): number[] {
  const result: number[] = [];
  for (let at = from; at <= to; at++) if (!isHidden(at)) result.push(at);
  return result;
}

const lines = (text: string): XmlNode[] =>
  text
    .split(/\r\n?|\n/)
    .flatMap((line, i): XmlNode[] =>
      i ? [html('br', { style: 'mso-data-placement:same-cell' }), ...spaced(line)] : spaced(line),
    );

// Spaces that a page would leave out or make one of, as Excel writes them.
const SPACES = /(^[ \t]+|[ \t]+$|[ \t]{2,}|\t)/;
const spaced = (line: string): XmlNode[] =>
  SPACES.test(line)
    ? line
        .split(SPACES)
        .filter(Boolean)
        .map((part) => (SPACES.test(part) ? html('span', { style: 'mso-spacerun:yes' }, part.replace(/[ \t]/g, '\xa0')) : part))
    : [line];

// What the cell holds, if that is more than its text says.
function holds(value: Scalar | undefined, text: string): Record<string, string> {
  if (typeof value === 'number') return { 'x:num': String(value) === text ? '' : String(value) };
  if (typeof value === 'boolean') return { 'x:bool': String(value).toUpperCase() };
  if (typeof value === 'object') return { 'x:err': value.error };
  if (value === undefined) return {};
  if (value.split('\n').some((line) => SPACES.test(line))) return { 'x:str': value };
  return /^[-+=\d.$(@'#]|^(?:true|false)$/i.test(value) ? { 'x:str': '' } : {}; // else it might be taken for a number
}

function picturesOf(workbook: Workbook, sheet: Sheet): Map<string, XmlNode[]> {
  const found = new Map<string, XmlNode[]>();
  for (const { anchor, drawing } of sheet.drawings ?? []) {
    const media =
        drawing.type === 'picture' && drawing.image.media !== undefined
          ? entryOf(workbook.media, drawing.image.media)
          : undefined,
      size = 'width' in anchor ? anchor : drawing.frame;
    if (
      !media ||
      !('from' in anchor) ||
      !/^image\/(?:png|jpeg|gif|svg\+xml|webp|bmp)/.test(media.type) ||
      !parseCell(anchor.from.cell)
    )
      continue;
    const style = `position:absolute;margin:${anchor.from.dy}pt 0 0 ${anchor.from.dx}pt${size ? `;width:${size.width}pt;height:${size.height}pt` : ''}`;
    const list = found.get(anchor.from.cell) ?? [];
    list.push(html('img', { src: `data:${media.type};base64,${toBase64(media.data)}`, alt: drawing.description ?? '', style }));
    found.set(anchor.from.cell, list);
  }
  return found;
}

// ---- looks ----

export const cssOf = (format: CellFormat, workbook: Workbook): string => new Looks(workbook).declarations(format);

const LINES: Readonly<Record<CellBorder['style'], string>> = {
  none: 'none', thin: '.5pt solid', medium: '1pt solid', thick: '1.5pt solid', dashed: '.5pt dashed', dotted: '.5pt dotted',
  double: '2pt double', hair: '.5pt dotted', mediumDashed: '1pt dashed', dashDot: '.5pt dashed', mediumDashDot: '1pt dashed',
  dashDotDot: '.5pt dashed', mediumDashDotDot: '1pt dashed', slantDashDot: '1pt dashed',
};
const HORIZONTAL: Readonly<Record<string, string>> = {
  left: 'left', center: 'center', right: 'right', justify: 'justify', distributed: 'justify', centerContinuous: 'center',
  fill: 'left',
};
const VERTICAL: Readonly<Record<string, string>> = {
  top: 'top', center: 'middle', bottom: 'bottom', justify: 'top', distributed: 'middle',
};

// The classes of the page: one for each look that cells have.
class Looks {
  readonly #colors: ColorContext;
  readonly #names = new Map<string, string>(); // declarations to class

  constructor({ theme, palette }: Workbook) {
    this.#colors = { theme: theme.colors, ...(palette && { palette }) };
  }

  css(): string {
    return [
      'table{border-collapse:collapse}td{padding:0 2px;vertical-align:bottom;white-space:nowrap;mso-number-format:General}',
      ...[...this.#names].map(([text, name]) => `.${name}{${text}}`),
    ].join('\n');
  }

  color(color: Color): string {
    return `#${toHex(resolveColor(color, this.#colors)).slice(0, 6)}`;
  }

  classOf(format: CellFormat, value: Scalar | undefined): string {
    const text = this.declarations(format, value), known = this.#names.get(text) ?? `x${this.#names.size + 1}`;
    this.#names.set(text, known);
    return known;
  }

  declarations(format: CellFormat, value?: Scalar): string {
    const { fill, borders, align, number = 'General' } = format, said = [...this.#font(format.font)];
    if (number !== 'General')
      said.push(
        `mso-number-format:"${codeName(number).replace(/[^\w ]/g, (sign) => (sign === '"' ? '\\0022' : sign.charCodeAt(0) < 128 ? `\\${sign}` : sign))}"`,
      );
    if (fill?.type === 'pattern' && fill.pattern !== 'none') {
      const color = fill.pattern === 'solid' ? (fill.color ?? fill.background) : (fill.background ?? fill.color);
      if (color) said.push(`background:${this.color(color)}`);
    } else if (fill?.type === 'gradient')
      said.push(
        `background:linear-gradient(${90 + (fill.angle ?? 0)}deg,${fill.stops.map(({ at, color }) => `${this.color(color)} ${Math.round(at * 100)}%`).join(',')})`,
      );
    for (const side of ['top', 'right', 'bottom', 'left'] as const) {
      const border = borders?.[side];
      if (border && border.style !== 'none')
        said.push(`border-${side}:${LINES[border.style]} ${border.color ? this.color(border.color) : '#000000'}`);
    }
    const horizontal =
      HORIZONTAL[align?.horizontal ?? ''] ??
      (typeof value === 'number' ? 'right' : typeof value === 'boolean' || typeof value === 'object' ? 'center' : undefined);
    if (horizontal) said.push(`text-align:${horizontal}`);
    if (align?.vertical && align.vertical !== 'bottom') said.push(`vertical-align:${VERTICAL[align.vertical]}`);
    if (align?.wrap) said.push('white-space:normal');
    if (align?.indent)
      said.push(
        `mso-char-indent-count:${align.indent}`,
        `padding-${align.horizontal === 'right' ? 'right' : 'left'}:${align.indent * 9}px`,
      );
    if (typeof align?.rotation === 'number' && align.rotation) said.push(`mso-rotate:${align.rotation}`);
    if (align?.readingOrder && align.readingOrder !== 'context') said.push(`direction:${align.readingOrder}`);
    if (format.locked === false || format.formulaHidden)
      said.push(
        `mso-protection:${format.locked === false ? 'unlocked' : 'locked'} ${format.formulaHidden ? 'hidden' : 'visible'}`,
      );
    return said.join(';');
  }

  #font(font: CellFont | undefined, around: CellFont = {}): string[] {
    if (!font) return [];
    const lines = [
        ...(font.underline && font.underline !== 'none' ? ['underline'] : []),
        ...(font.strike && font.strike !== 'none' ? ['line-through'] : []),
      ],
      isNew = (key: keyof CellFont): boolean =>
        font[key] !== undefined && JSON.stringify(font[key]) !== JSON.stringify(around[key]);
    return [
      ...(isNew('font') && font.font?.latin ? [`font-family:${cssString(font.font.latin)}`] : []),
      ...(isNew('size') ? [`font-size:${font.size}pt`] : []),
      ...(isNew('bold') ? [`font-weight:${font.bold ? 700 : 400}`] : []),
      ...(isNew('italic') ? [`font-style:${font.italic ? 'italic' : 'normal'}`] : []),
      ...(lines.length ? [`text-decoration:${lines.join(' ')}`] : []),
      ...(font.underline === 'double' ? ['text-underline-style:double'] : []),
      ...(font.color && isNew('color') ? [`color:${this.color(font.color)}`] : []),
      ...(font.script === 'super' ? ['vertical-align:super'] : font.script === 'sub' ? ['vertical-align:sub'] : []),
    ];
  }

  rich({ blocks }: RichText, around: CellFont | undefined): XmlNode[] {
    return blocks.filter(isParagraph).flatMap((block, i): XmlNode[] => [
      ...(i ? [html('br', { style: 'mso-data-placement:same-cell' })] : []),
      ...block.content.map(({ text = '', props }): XmlNode => {
        const style = this.#font(props as CellFont | undefined, around).join(';');
        return style ? html('span', { style }, text) : text;
      }),
    ]);
  }
}
