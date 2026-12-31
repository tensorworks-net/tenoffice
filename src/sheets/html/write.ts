// Sheets as a page with tables, for browsers and for the clipboard: cells as they look, with what they hold beside it in
// the way Excel reads it. What is hidden is left out.
import { toBase64 } from '../../core/base64.ts';
import { resolveColor, toHex, type Color, type ColorContext } from '../../core/color.ts';
import type { WriteOptions } from '../../core/document/document.ts';
import { entryOf } from '../../core/entries.ts';
import { cssString, escapeHtml, html, writeHtml as serialize } from '../../core/html/write.ts';
import type { XmlNode } from '../../core/package/xml.ts';
import { isParagraph, isRichText, plainText, type RichText } from '../../core/text/text.ts';
import { fromPixels } from '../../core/units.ts';
import { formatAt } from '../format.ts';
import type { CellRange } from '../grid.ts';
import { asItLooked } from '../looked.ts';
import type { CellBorder, CellComment, CellFont, CellFormat, Scalar, Sheet, Workbook } from '../model.ts';
import { formatValue, isDateCode } from '../number/index.ts';
import { RangeIndex } from '../layout/ranges.ts';
import { bounds, cellName, intersection, parseCell, parseRange } from '../refs.ts';
import { widthsIn } from '../widths.ts';

const MOST_CELLS = 2 ** 20;                // of a table: the rows below are left out
const MOST_ROWS = 1000, MOST_COLUMNS = 256; // that a merged cell makes a table larger by
const MOST_SPAN = 1000;                   // HTML limit for span and colspan

export interface HtmlWriteOptions extends Pick<WriteOptions, 'onWarning'> {
  readonly sheet?: number;                 // default: all that are visible
  readonly range?: string;                 // of the sheet
  readonly locale?: string;
  readonly isClip?: boolean;               // for the clipboard: also says what cells hold in the ways of Google Sheets and Calc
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
  const body = tables.flatMap(({ name, table }) => (tables.length > 1 ? [html('h2', holds(name, name), name), table!] : [table!]));
  if (notes.length)
    body.push(html('div', { style: 'mso-element:comment-list' }, notes.map((note, i) => noteOf(note, i + 1, looks))));
  const { title = '', author, subject, keywords, description } = workbook.properties,
    said = Object.entries({ author, subject, keywords, description }).filter(([, content]) => content);
  return `<!DOCTYPE html>\n${serialize(
    html(
      'html',
      {
        'xmlns:v': 'urn:schemas-microsoft-com:vml',
        'xmlns:x': 'urn:schemas-microsoft-com:office:excel',
        'xmlns:o': 'urn:schemas-microsoft-com:office:office',
      },
      html(
        'head', {},
        html('meta', { charset: 'utf-8' }),
        html('title', {}, title),
        ...said.map(([name, content]) => html('meta', { name, content })),
        html('style', {}, looks.css()),
      ),
      html('body', {}, ...(options.isClip ? [html('google-sheets-html-origin', {}, ...body)] : body)),
    ),
  )}\n`;
}

function tableOf(
  workbook: Workbook, sheet: Sheet, looks: Looks,
  { range: wanted, locale = 'en-US', isClip = false, onWarning }: HtmlWriteOptions,
  notes: CellComment[],
): XmlNode | undefined {
  const merges = (sheet.merges ?? []).flatMap((name) => parseRange(name) ?? []),
    around = merges.map(({ top, left, bottom, right }) => ({
      top, left, bottom: Math.min(bottom, top + MOST_ROWS), right: Math.min(right, left + MOST_COLUMNS),
    })),
    said = wanted === undefined ? undefined : parseRange(wanted);
  const pictures = picturesOf(workbook, sheet, onWarning),
    used = sheet.grid.used,
    beside = [...pictures.keys(), ...(sheet.comments ?? []).map(({ cell }) => cell)], // also at cells with nothing in them
    all = bounds([...(used ? [used] : []), ...around, ...beside.flatMap((cell) => parseRange(cell) ?? [])]);
  // A colgroup can extend past the last occupied cell. Keep the widths there
  // without adding a blank cell in every row or widening a clipboard range.
  let lastWidth = -1;
  if (wanted === undefined && !isClip && (all || workbook.sheets.length === 1))
    for (const [start, count, info] of sheet.grid.columns())
      if (!info.hidden && info.width !== undefined) lastWidth = start + count - 1;
  // Without a range the table begins at A1, or what formulas say of cells would be wrong when read again.
  const fromStart = all ? { ...all, top: 0, left: 0 } : lastWidth < 0 ? undefined : { top: 0, left: 0, bottom: 0, right: 0 };
  const area = said && all ? (intersection(said, all) ?? said) : (said ?? fromStart);
  if (!area) return undefined;
  const columns = shown(area.left, area.right, (at) => sheet.grid.column(at)?.hidden),
    isLarge = columns.length * (area.bottom - area.top + 1) > MOST_CELLS,
    plain = (columns.length > MOST_COLUMNS || area.bottom - area.top >= MOST_ROWS) &&
      !sheet.links?.length && ![...sheet.grid.columns()].some(([, , info]) => info.format),
    compact = isLarge || (plain && area.bottom - area.top >= MOST_ROWS && ![...sheet.grid.rows()].some(([, , info]) => info.format)),
    gaps = plain && columns.length > MOST_COLUMNS ? new Map<number, Gap[]>() : undefined,
    ends = compact || gaps ? lastColumns(sheet, [...around, ...beside.flatMap((cell) => parseRange(cell) ?? [])], columns, gaps) : undefined,
    spans = new Map<number, number>(),
    every = compact && ends ? sparseRows(sheet, area, ends, spans) : shown(area.top, area.bottom, (at) => sheet.grid.row(at)?.hidden);
  // In a large sheet a row ends with its last cell, or one cell far to the right would leave no room for the rows below.
  const endOf = (row: number): number => ends && (isLarge || (gaps && !sheet.grid.row(row)?.format))
    ? place(columns, (ends.get(row) ?? -1) + 1) : columns.length;
  let room = MOST_CELLS;
  const full = columns.length * every.length > MOST_CELLS ? every.findIndex((row) => {
    for (const { count } of gaps?.get(row) ?? []) room += count - Math.ceil(count / MOST_SPAN);
    return (room -= endOf(row) + 1) < 0;
  }) : -1,
    rows = full < 0 ? every : every.slice(0, Math.max(1, full));
  if (rows.length < every.length) onWarning?.({ message: `Only ${rows.length} rows of a sheet are written`, where: sheet.name });
  const merged = new RangeIndex(
    merges.map((merge) => ({
      range: merge,
      value: { merge, rows: between(rows, merge.top, merge.bottom), columns: between(columns, merge.left, merge.right) },
    })),
  );
  const links = new RangeIndex(
    (sheet.links ?? []).flatMap(({ range, link }) => (parseRange(range) ? [{ range: parseRange(range)!, value: link }] : [])),
  );
  const { date1904 = false } = workbook.calculation, commented = Map.groupBy(sheet.comments ?? [], ({ cell }) => cell);

  const cellAt = (row: number, column: number): XmlNode[] => {
    const span = merged.at(row, column)[0]?.value;
    if (span && (span.rows.first !== row || span.columns.first !== column)) return [];
    // What a merged range shows and holds is in its first cell, which may be in a hidden row
    const from = span?.merge ?? { top: row, left: column };
    const cell = sheet.grid.cell(from.top, from.left),
      format = formatAt(workbook, sheet, from.top, from.left),
      { value } = cell ?? {},
      last = span ? formatAt(workbook, sheet, span.merge.bottom, span.merge.right).borders : undefined;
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
    const link = links.at(row, column).at(-1)?.value;
    if (link?.url) content = [html('a', { href: link.url, ...(link.tooltip && { title: link.tooltip }) }, ...content)];
    const held = isRich ? holds(plainText(value), plainText(value)) : holds(value, text);
    const attributes = {
      class: looks.classOf(full, isRich || value === undefined ? undefined : value),
      ...(span && {
        ...(span.columns.count > 1 && { colspan: String(span.columns.count) }),
        ...(span.rows.count > 1 && { rowspan: String(span.rows.count) }),
      }),
      ...held,
      ...(isClip && holdsForOthers(isRich ? plainText(value) : value, format.number, 'x:str' in held)),
      ...(cell?.formula !== undefined && { 'x:fmla': `=${cell.formula}` }),
    };
    const called = (commented.get(cellName(row, column)) ?? []).map((note) => callOf(notes.push(note)));
    return [html('td', attributes, ...(pictures.get(cellName(row, column)) ?? []), ...content, ...called)];
  };

  const widths = widthsIn(workbook), usual = widths.usual(sheet.defaults);
  const pixelsOf = (width: number | undefined): number => Math.round(fromPixels(width === undefined ? usual : widths.toPoints(width)));
  const declared = lastWidth <= area.right ? columns
    : columns.concat(shown(area.right + 1, lastWidth, (at) => sheet.grid.column(at)?.hidden));
  const definitions: XmlNode[] = [];
  for (let start = 0; start < declared.length;) {
    const width = pixelsOf(sheet.grid.column(declared[start]!)?.width);
    let end = start + 1;
    while (end < declared.length && end - start < MOST_SPAN && pixelsOf(sheet.grid.column(declared[end]!)?.width) === width) end++;
    definitions.push(html('col', { style: `width:${width}px`, ...(end > start + 1 && { span: String(end - start) }) }));
    start = end;
  }
  return html(
    'table',
    { ...(sheet.view?.rtl && { dir: 'rtl' }), ...(isClip && { 'data-sheets-root': '1' }) },
    html('colgroup', {}, definitions),
    html(
      'tbody',
      {},
      rows.map((row) => {
        const height = sheet.grid.row(row)?.height, count = spans.get(row);
        if (count) return html('tr', { style: `height:${(height ?? 15) * count}pt;mso-xlrowspan:${count}` }, html('td', {}));
        const cells: XmlNode[] = [], end = endOf(row);
        let i = 0;
        for (const { at, count } of gaps?.get(row) ?? []) {
          while (i < at) cells.push(...cellAt(row, columns[i++]!));
          for (let left = count; left > 0; left -= MOST_SPAN)
            cells.push(html('td', { colspan: String(Math.min(MOST_SPAN, left)), style: 'mso-ignore:colspan' }));
          i += count;
        }
        while (i < end) cells.push(...cellAt(row, columns[i++]!));
        return html(
          'tr',
          { ...(height !== undefined && { style: `height:${height}pt` }) },
          cells,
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

interface Gap { readonly at: number; readonly count: number }

// The last column of each row with something in it, or in one of the ranges. On wide sheets,
// use a single cell for a run of blanks, except where there are merges, pictures or comments.
function lastColumns({ grid }: Sheet, ranges: readonly CellRange[], columns: readonly number[], gaps?: Map<number, Gap[]>): ReadonlyMap<number, number> {
  const last = new Map<number, number>();
  grid.scan((row, column) => {
    const from = (last.get(row) ?? -1) + 1;
    if (gaps && column - from >= 3 && !grid.row(row)?.format) {
      const at = place(columns, from), count = place(columns, column) - at;
      if (count >= 3) {
        const known = gaps.get(row);
        if (known) known.push({ at, count });
        else gaps.set(row, [{ at, count }]);
      }
    }
    last.set(row, column);
  });
  for (const { top, bottom, right } of ranges) for (let row = top; row <= bottom; row++) {
    if (right > (last.get(row) ?? -1)) last.set(row, right);
    gaps?.delete(row);
  }
  return last;
}

// Excel's mso-xlrowspan lets one tr stand for a run of empty rows. Work by stretches so even the
// last cell of a sheet can be written without enumerating a million empty rows on the way.
function sparseRows({ grid }: Sheet, area: CellRange, ends: ReadonlyMap<number, number>, spans: Map<number, number>): number[] {
  const used = [...ends.keys()].sort((a, b) => a - b), rows: number[] = [];
  let i = 0, next = area.top;
  const visible = (until: number): void => {
    const end = Math.min(until, area.bottom + 1);
    while (i < used.length && used[i]! < next) i++;
    while (next < end) {
      rows.push(next);
      if (used[i] === next) { next++; i++; continue; }
      const after = Math.min(used[i] ?? end, end);
      if (after - next > 1) spans.set(next, after - next);
      next = after;
    }
  };
  for (const [at, count, info] of grid.rows()) {
    if (at > area.bottom) break;
    if (at + count <= next) continue;
    visible(at);
    if (info.hidden) next = at + count;
    else visible(at + count);
  }
  visible(area.bottom + 1);
  return rows;
}

// The first of the numbers from one to another, and how many of them there are.
function between(numbers: readonly number[], from: number, to: number): { readonly first: number | undefined; readonly count: number } {
  const start = place(numbers, from);
  return { first: numbers[start], count: place(numbers, to + 1) - start };
}
function place(numbers: readonly number[], wanted: number): number {
  let low = 0, high = numbers.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (numbers[middle]! < wanted) low = middle + 1;
    else high = middle;
  }
  return low;
}

function shown(from: number, to: number, isHidden: (at: number) => boolean | undefined): number[] {
  const result: number[] = [];
  for (let at = from; at <= to; at++) if (!isHidden(at)) result.push(at);
  return result;
}

// Remove the characters that cannot be shown before deciding where a browser would collapse spaces.
const lines = (text: string): XmlNode[] =>
  text.replace(/[\0-\x08\v\f\x0e-\x1f]/g, '')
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
  // A lone UTF-16 surrogate would turn into U+FFFD in UTF-8. Google Sheets' JSON can quote it exactly.
  if (!value.isWellFormed()) return holdsForOthers(value, undefined, true);
  // Its format may put words around it, or hide it
  if (value !== text || /^\s|\s$|[\0-\x08\v\f\x0e-\x1f]/.test(value) || value.split(/\r\n?|\n/).some((line) => SPACES.test(line))) return { 'x:str': value };
  return /\d|^[-+=.$(@'#]|^(?:true|false)$/i.test(value) ? { 'x:str': '' } : {}; // else it might be taken for a number, or a day
}

const ENGLISH = 1033;                      // the language of the codes
// The same as Google Sheets says it, the kind of value and the value under the number of its kind, and as Calc does.
function holdsForOthers(value: Scalar | undefined, code = 'General', isUnclear = false): Record<string, string> {
  const said = typeof value === 'string' ? isUnclear && { 1: 2, 2: value } : typeof value === 'number' ? { 1: 3, 3: value } : typeof value === 'boolean' ? { 1: 4, 4: Number(value) } : undefined;
  if (!said) return {};
  return {
    'data-sheets-value': JSON.stringify(said),
    ...(typeof value === 'number' && code !== 'General' && { 'data-sheets-numberformat': JSON.stringify({ 1: isDateCode(code) ? 5 : 2, 2: code, 3: 1 }) }),
    ...(typeof value === 'number' && { sdval: String(value), sdnum: `${ENGLISH};0;${code}` }),
  };
}

function picturesOf(workbook: Workbook, sheet: Sheet, warn: HtmlWriteOptions['onWarning']): Map<string, XmlNode[]> {
  const found = new Map<string, XmlNode[]>();
  for (const item of sheet.drawings ?? []) {
    const { anchor } = item, drawing = asItLooked(item);
    if (drawing.type !== 'picture') continue;
    const cell = 'from' in anchor ? anchor.from.cell : 'A1';
    if (!parseCell(cell)) continue;
    const { media: id, url } = drawing.image, media = id && entryOf(workbook.media, id);
    const src = media && /^image\/(?:png|jpeg|gif|svg\+xml|webp|bmp|tiff)$/i.test(media.type)
      ? `data:${media.type};base64,${toBase64(media.data)}`
      : url && /^https?:/i.test(url) ? url : undefined;
    const list = found.get(cell) ?? [];
    found.set(cell, list); // keep the sheet, even if all it contains is a missing picture
    if (!src) {
      warn?.({ message: 'A picture has no displayable image', where: `${sheet.name}!${cell}` });
      continue;
    }
    const position = 'from' in anchor ? `margin:${anchor.from.dy}pt 0 0 ${anchor.from.dx}pt` : `left:${anchor.x}pt;top:${anchor.y}pt`;
    const size = 'width' in anchor ? anchor : drawing.frame;
    const style = `position:absolute;${position}${size ? `;width:${size.width}pt;height:${size.height}pt` : ''}`;
    list.push(html('img', { src, alt: drawing.description ?? '', style }));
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
    // Excel has names for some, such as Standard and Percent, but Calc takes them for codes.
    if (number !== 'General')
      said.push(
        `mso-number-format:"${number.replace(/[^\w ]/g, (sign) => (sign === '"' ? '\\0022' : sign.charCodeAt(0) < 128 ? `\\${sign}` : sign))}"`,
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
    // Excel's _x000D_ can occur within a run. A CR at its end and the LF of the next run or
    // paragraph together mean one break.
    const result: XmlNode[] = [];
    let cr = false;
    for (const [i, block] of blocks.filter(isParagraph).entries()) {
      if (i && !cr) result.push(html('br', { style: 'mso-data-placement:same-cell' }));
      cr = false;
      for (const { text, props } of block.content) {
        if (!text) continue;
        const content = lines(cr && text.startsWith('\n') ? text.slice(1) : text);
        cr = text.endsWith('\r');
        const style = this.#font(props as CellFont | undefined, around).join(';');
        if (style) result.push(html('span', { style }, content));
        else for (const node of content) result.push(node);
      }
    }
    return result;
  }
}
