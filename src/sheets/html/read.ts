// The tables of a page, and what is between them, in one sheet, as Excel and Calc read them. A table in a cell of another
// spreads that cell over rows and columns of the sheet. What Excel, Calc and Google Sheets add to say what a cell really
// holds is preferred to its text.
import { entryOf, setEntry } from '../../core/entries.ts';
import { naturalSize, sniff } from '../../core/image/sniff.ts';
import type { Media, ReadOptions } from '../../core/document/document.ts';
import type { CharacterProps, Hyperlink } from '../../core/text/properties.ts';
import { openPage, type HtmlPage } from '../../core/html/page.ts';
import { Styles, type Styled } from '../../core/html/style.ts';
import { cssLength } from '../../core/html/values.ts';
import { elements, isElement, textContent, type XmlElement } from '../../core/package/xml.ts';
import { paragraph, type Block, type Inline } from '../../core/text/text.ts';
import { equal } from '../../core/equal.ts';
import { createSheet, createWorkbook, sheetName } from '../create.ts';
import { internFormat } from '../format.ts';
import { fromR1C1 } from '../formula/rewrite.ts';
import { GridBuilder, MAX_COLUMNS, MAX_ROWS } from '../grid.ts';
import type { Cell, CellComment, CellFont, CellFormat, ErrorCode, RowInfo, Sheet, SheetDrawing, Workbook } from '../model.ts';
import { parseInput } from '../number/index.ts';
import { cellName, rangeName } from '../refs.ts';
import { widthOfPoints } from '../widths.ts';
import { fontOf, formatOfCell, numberCode } from './look.ts';

export interface HtmlReadOptions extends ReadOptions {
  readonly name?: string;                  // of the sheet
  readonly locale?: string;                // how numbers and dates are written. Default 'en-US'
}

const DEFAULTS =
  'b,strong,th,h1,h2,h3,h4,h5,h6{font-weight:bold}i,em,cite,var,dfn,address{font-style:italic}u,ins{text-decoration:underline}s,strike,del{text-decoration:line-through}' +
  'h1{font-size:24pt}h2{font-size:18pt}h3{font-size:14pt}pre,listing,xmp,textarea{white-space:pre}pre,code,tt,kbd,samp{font-family:monospace}sup{vertical-align:super}sub{vertical-align:sub}th{text-align:center}caption{text-align:center}';

const NOTES = ['gte mso 9'];               // Excel says there who wrote a note

export function readHtml(source: string | Uint8Array, options: HtmlReadOptions = {}): Workbook {
  const page = openPage(source, NOTES), media: Record<string, Media> = {}, sheets: Sheet[] = [];
  const add = (from: HtmlPage, name: string): void => {
    sheets.push(
      new SheetMaker(from, media, options).make(
        sheetName(
          name,
          sheets.map((sheet) => sheet.name),
        ),
        String(sheets.length + 1),
      ),
    );
  };
  const parts = sheetsOfArchive(page);
  for (const { page: part, name } of parts) add(part, name);
  if (!parts.length) add(page, options.name ?? 'Sheet1');
  return { ...createWorkbook(), sheets, media };
}

// Excel saves a workbook of several sheets as a frame around pages, which it lists as links and in a script.
function sheetsOfArchive(page: HtmlPage): { readonly page: HtmlPage; readonly name: string }[] {
  const found: { page: HtmlPage; name: string }[] = [], names: string[] = [];
  const look = (element: XmlElement): void => {
    if (element.name === 'script')
      for (const [, at, name] of textContent(element).matchAll(/c_rgszSh\[(\d+)\]\s*=\s*"((?:[^"\\]|\\.)*)"/g))
        names[Number(at)] = name!.replace(/\\(.)/g, '$1');
    const part =
      element.name === 'link' && element.attributes.id === 'shLink' && element.attributes.href
        ? page.resource(element.attributes.href)
        : undefined;
    if (part) found.push({ page: { root: openPage(part.data, NOTES).root, resource: page.resource }, name: '' });
    for (const inner of elements(element)) look(inner);
  };
  look(page.root);
  return found.map((sheet, i) => ({ ...sheet, name: names[i] ?? `Sheet${i + 1}` }));
}

// ---- what a page is made of ----

// Something that takes a number of rows and columns of the sheet.
interface Box {
  readonly width: number;
  readonly height: number;
  readonly runs?: readonly Inline[];
  place(row: number, column: number, maker: SheetMaker, cell?: Styled): void;
}

const BLOCKS = new Set(
  (
    'address article aside blockquote body center dd details dialog dir div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr html legend li listing main menu nav ol p pre ' +
    'section summary ul xmp caption table'
  ).split(' '),
);
const NOTHING = new Set([
  'head', 'script', 'style', 'template', 'noscript', 'select', 'datalist', 'colgroup', 'col', 'object', 'iframe', 'title', 'xml',
  'svg', 'math', 'audio', 'video', 'canvas',
]);
const MOST_COLUMNS = 1000, MOST_ROWS = 65_534; // that a cell may span, as in browsers

interface Picture { readonly element: XmlElement; readonly styled: Styled }
interface Words { runs: Inline[]; links: Hyperlink[]; pictures: Picture[]; notes: string[] }
const NO_WORDS = (): Words => ({ runs: [], links: [], pictures: [], notes: [] });

class SheetMaker {
  readonly cells = new Map<number, Map<number, Cell>>();
  readonly rows = new Map<number, RowInfo>();
  readonly widths = new Map<number, { readonly width?: number; readonly hidden?: boolean }>();
  readonly merges: string[] = [];
  readonly links: NonNullable<Sheet['links']>[number][] = [];
  readonly drawings: SheetDrawing[] = [];
  readonly notes = new Map<string, string>(); // number to cell
  readonly #written: Styled[] = [];       // notes, at the end of the page
  readonly #page: HtmlPage;
  readonly #media: Record<string, Media>;
  readonly #options: HtmlReadOptions;
  readonly #styles: Styles;

  constructor(page: HtmlPage, media: Record<string, Media>, options: HtmlReadOptions) {
    this.#page = page;
    this.#media = media;
    this.#options = options;
    this.#styles = new Styles(page.root, DEFAULTS);
  }

  make(name: string, id: string): Sheet {
    const root = this.#styles.of(this.#page.root),
      [body = this.#page.root] = [...elements(this.#page.root)].filter((element) => element.name === 'body');
    const boxes = this.boxesIn(this.#styles.of(body, root), false);
    let row = 0;
    for (const box of boxes) { box.place(row, 0, this); row += box.height; }
    const grid = new GridBuilder(), comments = this.#comments();
    for (const [at, info] of [...this.rows].sort(([a], [b]) => a - b)) if (at < MAX_ROWS) grid.rows(at, 1, info);
    for (const [at, info] of [...this.widths].sort(([a], [b]) => a - b))
      if (at < MAX_COLUMNS) grid.columns(at, 1, info.hidden ? { hidden: true } : { width: info.width!, custom: true });
    for (const [at, cells] of [...this.cells].sort(([a], [b]) => a - b))
      for (const [across, cell] of [...cells].sort(([a], [b]) => a - b)) grid.cell(at, across, cell);
    return createSheet(name, id, grid.build(), {
      ...(this.merges.length && { merges: this.merges }),
      ...(this.links.length && { links: this.links }),
      ...(this.drawings.length && { drawings: this.drawings }),
      ...(comments.length && { comments }),
    });
  }

  // Excel, and Word too, puts notes behind everything else, with a link in the cell: '#_msocom_1'. Who wrote them is in the
  // XML for a shape that Excel shows them in.
  #comments(): CellComment[] {
    return this.#written.flatMap((note, i) => {
      const inside = [...within(note.element)],
        number = inside.find(({ name, attributes }) => name === 'a' && attributes.name?.startsWith('_msocom_'))?.attributes.name;
      const cell = this.notes.get(`#${number}`),
        author = inside.find(({ name }) => name === 'x:author'),
        runs = this.boxesIn(note, true).flatMap((box) => box.runs ?? []);
      return cell === undefined
        ? []
        : [{ id: `note${i + 1}`, cell, ...(author && { author: textContent(author).trim() }), text: { blocks: linesOf(runs) } }];
    });
  }

  put(row: number, column: number, cell: Cell): void {
    if (row >= MAX_ROWS || column >= MAX_COLUMNS || !Object.keys(cell).length) return;
    let cells = this.cells.get(row);
    if (!cells) this.cells.set(row, (cells = new Map()));
    cells.set(column, cell);
  }

  // What is in an element, from top to bottom: texts and tables. In a cell, paragraphs stay together as lines of one text.
  boxesIn(around: Styled, inCell: boolean): Box[] {
    const boxes: Box[] = [];
    let words = NO_WORDS(), needsBreak = false, hasText = false, block = around;
    const end = (): void => {
      const text = tidy(words.runs);
      if (text.length || words.pictures.length || words.notes.length) boxes.push(this.#text({ ...words, runs: text }, block));
      words = NO_WORDS();
      needsBreak = hasText = false;
    };
    const say = (text: string, styled: Styled): void => {
      if (!text) return;
      const props = differences(fontOf(styled), fontOf(around));
      if (/\S/.test(text)) {
        if (needsBreak && hasText) words.runs.push({ text: '\n', props: {} });
        needsBreak = false;
        hasText = true;
      }
      words.runs.push({ text, props });
    };
    const walk = (styled: Styled): void => {
      for (const child of styled.element.children) {
        if (typeof child === 'string') {
          const space = styled.style['white-space'] ?? '';
          say(
            /^pre/.test(space)
              ? child
              : /yes/.test(styled.own['mso-spacerun'] ?? '')
                ? child.replaceAll('\xa0', ' ')
                : child.replace(/[ \t\n\f\r]+/g, ' '),
            styled,
          );
          continue;
        }
        if (!isElement(child) || NOTHING.has(child.name) || child.name.startsWith('o:') || child.name.startsWith('v:')) continue;
        const inner = this.#styles.of(child, styled);
        if (inner.own['mso-element'] === 'comment') {
          this.#written.push(inner);
          continue;
        }
        if (inner.own.display === 'none') continue;
        if (child.name === 'a' && /^#_mso(?:com|anchor)_\d/.test(child.attributes.href ?? '')) {
          words.notes.push(child.attributes.href!);
          continue;
        } // '[1]', and the way back
        if (child.name === 'br') {
          if (inCell || words.runs.length) say(inCell ? '\n' : '', inner);
          if (!inCell) end();
          continue;
        }
        if (child.name === 'img') {
          words.pictures.push({ element: child, styled: inner });
          continue;
        }
        if (child.name === 'input') {
          if (!/hidden|password|file/i.test(child.attributes.type ?? '')) say(child.attributes.value ?? '', inner);
          continue;
        }
        if (child.name === 'table') {
          end();
          boxes.push(...this.#table(inner));
          continue;
        }
        const link = child.name === 'a' ? child.attributes.href : undefined,
          isBlock = BLOCKS.has(child.name);
        if (link && !/^javascript:/i.test(link))
          words.links.push(
            link.startsWith('#')
              ? { anchor: decode(link.slice(1)) }
              : { url: link, ...(child.attributes.title && { tooltip: child.attributes.title }) },
          );
        if (isBlock) {
          if (inCell) needsBreak = true;
          else {
            end();
            block = inner;
          }
        }
        walk(inner);
        if (isBlock) {
          if (inCell) needsBreak = true;
          else {
            end();
            block = around;
          }
        }
      }
    };
    walk(around);
    end();
    return boxes;
  }

  #text(words: Words, block: Styled): Box {
    return {
      width: 1, height: 1, runs: words.runs,
      place(row, column, maker, cell) {
        const hasBreaks = words.runs.some(({ text }) => text!.includes('\n')), { element } = cell ?? block;
        maker.put(row, column, maker.#cell(words.runs, element.attributes, formatOfCell(cell ?? block, hasBreaks), row, column));
        if (words.links[0] && row < MAX_ROWS && column < MAX_COLUMNS)
          maker.links.push({ range: cellName(row, column), link: words.links[0] });
        for (const picture of words.pictures) maker.#picture(picture, row, column);
        for (const note of words.notes) if (row < MAX_ROWS && column < MAX_COLUMNS) maker.notes.set(note, cellName(row, column));
      },
    };
  }

  // The value: what is said about it, or what its text means if one types it.
  #cell(runs: readonly Inline[], said: Readonly<Record<string, string>>, format: CellFormat, row: number, column: number): Cell {
    const text = runs.map((run) => run.text).join(''), plain = text.trim();
    const [value, formula, number] = statedValue(said, plain, row, column), code = number ?? format.number;
    const full = (extra?: string): { format?: CellFormat } => {
      const all = { ...format, ...((code ?? extra) !== undefined && { number: (code ?? extra)! }) };
      return Object.keys(all).length ? { format: internFormat(all) } : {};
    };
    if (value !== undefined || formula !== undefined)
      return { ...(value !== undefined && { value }), ...(formula !== undefined && { formula }), ...full() };
    if (!plain) return full();
    if (!text.includes('\n') && code !== '@') {
      const typed = parseInput(plain, { locale: this.#options.locale ?? 'en-US' });
      if (typed.value !== undefined && typeof typed.value !== 'string') return { value: typed.value, ...full(typed.number) };
    }
    const isRich = runs.some(({ props }) => !equal(props, runs[0]!.props));
    if (isRich) return { value: { blocks: linesOf(runs) }, ...full() };
    const [first] = runs, font = first!.props as CellFont; // all of it looks other than the cell: then the cell does
    if (Object.keys(font).length) format = { ...format, font: { ...format.font, ...font } };
    return { value: text, ...full() };
  }

  #picture({ element, styled }: Picture, row: number, column: number): void {
    const { src = '', alt } = element.attributes,
      resource = this.#page.resource(src),
      info = resource && sniff(resource.data),
      natural = info && naturalSize(info);
    const said = { width: cssLength(styled.style.width), height: cssLength(styled.style.height) },
      ratio = natural && natural.width > 0 ? natural.height / natural.width : 1;
    const width = said.width ?? (said.height !== undefined ? said.height / ratio : (natural?.width ?? 0)),
      height = said.height ?? width * ratio;
    if (!src || width <= 1 || height <= 1 || (!resource && !/^https?:/i.test(src))) return; // also the dots that count readers
    let id: string | undefined;
    if (resource) {
      id =
        Object.keys(this.#media).find((key) => entryOf(this.#media, key)!.data === resource.data) ??
        `image${Object.keys(this.#media).length + 1}`;
      setEntry(this.#media, id, { type: info?.type ?? resource.type, data: resource.data });
    }
    this.drawings.push({
      anchor: { from: { cell: cellName(row, column), dx: 0, dy: 0 }, width, height },
      move: 'oneCell',
      drawing: {
        type: 'picture',
        id: String(this.drawings.length + 1),
        name: `Picture ${this.drawings.length + 1}`,
        frame: { x: 0, y: 0, width, height },
        ...(alt && { description: alt }),
        image: { type: 'image', ...(id ? { media: id } : { url: src }) },
      },
    });
  }

  // ---- tables ----

  #table(table: Styled): Box[] {
    const rows: { readonly styled: Styled; readonly cells: Styled[] }[] = [], boxes: Box[] = [], columns: Styled[] = [];
    const heads: typeof rows = [], feet: typeof rows = [];
    const look = (around: Styled, list: typeof rows): void => {
      for (const element of elements(around.element)) {
        const styled = this.#styles.of(element, around);
        if (element.name === 'tr')
          list.push({
            styled,
            cells: [...elements(element)]
              .filter(({ name }) => name === 'td' || name === 'th')
              .map((cell) => this.#styles.of(cell, styled)),
          });
        else if (element.name === 'thead') look(styled, heads);
        else if (element.name === 'tfoot') look(styled, feet);
        else if (element.name === 'tbody' || element.name === 'form') look(styled, list);
        else if (element.name === 'caption') boxes.push(...this.boxesIn(styled, false));
        else if (element.name === 'colgroup') {
          const inner = [...elements(element)].filter(({ name }) => name === 'col');
          if (inner.length) look(styled, list);
          else spread(styled);
        } else if (element.name === 'col') spread(styled);
      }
    };
    const spread = (styled: Styled): void => {
      for (let i = spanOf(styled.element.attributes.span, MOST_COLUMNS); i > 0 && columns.length < MAX_COLUMNS; i--)
        columns.push(styled);
    };
    look(table, rows);
    boxes.push(new TableBox([...heads, ...rows, ...feet].map(({ styled, cells }) => ({
      styled, cells: cells.map((cell) => ({ styled: this.#framed(cell, table), boxes: this.boxesIn(cell, true) })),
    })), columns));
    return boxes;
  }

  // `border` on a table puts a line around each of its cells.
  #framed(cell: Styled, table: Styled): Styled {
    const border = table.element.attributes.border;
    if (border === undefined || border.trim() === '0' || Object.keys(cell.own).some((name) => /^border-\w+-style$/.test(name)))
      return cell;
    const color = table.own['border-left-color'] ?? table.own['border-color'];
    const lines = Object.fromEntries(
      ['left', 'right', 'top', 'bottom'].flatMap((side) => [
        [`border-${side}-style`, 'solid'],
        [`border-${side}-width`, '1px'],
        ...(color ? [[`border-${side}-color`, color]] : []),
      ]),
    );
    return { ...cell, own: { ...lines, ...cell.own } };
  }
}

function* within(element: XmlElement): Generator<XmlElement> {
  for (const inner of elements(element)) { yield inner; yield* within(inner); }
}

const spanOf = (text: string | undefined, most: number): number => {
  const span = Number.parseInt(text ?? '1', 10);
  return span >= 1 ? Math.min(span, most) : 1;
};
const decode = (text: string): string => { try { return decodeURIComponent(text); } catch { return text; } };

interface TableCell { readonly styled: Styled; readonly boxes: readonly Box[] }
interface Placed extends TableCell {
  readonly row: number;
  readonly column: number;
  readonly rows: number;
  readonly columns: number;
}

// A table's cells have places in it, and each row and column of it takes as many of the sheet as what is in them needs.
class TableBox implements Box {
  readonly #cells: Placed[] = [];
  readonly #rows: readonly { readonly styled: Styled }[];
  readonly #columns: readonly Styled[];
  readonly #rowStarts: number[];
  readonly #columnStarts: number[];

  constructor(rows: readonly { readonly styled: Styled; readonly cells: readonly TableCell[] }[], columns: readonly Styled[]) {
    this.#rows = rows;
    this.#columns = columns;
    const busyUntil: number[] = []; // by column: the row from which it is free
    let width = columns.length;
    rows.forEach(({ cells }, row) => {
      let column = 0;
      for (const cell of cells) {
        while ((busyUntil[column] ?? 0) > row) column++;
        const { colspan, rowspan } = cell.styled.element.attributes,
          across = Math.min(spanOf(colspan, MOST_COLUMNS), MAX_COLUMNS - column);
        const down = rowspan?.trim() === '0' ? rows.length - row : Math.min(spanOf(rowspan, MOST_ROWS), rows.length - row);
        if (across < 1) break;
        this.#cells.push({ ...cell, row, column, rows: down, columns: across });
        for (let i = 0; i < across; i++) busyUntil[column + i] = row + down;
        column += across;
        width = Math.max(width, column);
      }
    });
    this.#rowStarts = starts(
      rows.length,
      this.#cells.map(({ row, rows: count, boxes }) => [row, count, boxes.reduce((sum, box) => sum + box.height, 0)]),
    );
    this.#columnStarts = starts(
      width,
      this.#cells.map(({ column, columns: count, boxes }) => [column, count, Math.max(1, ...boxes.map((box) => box.width))]),
    );
  }

  get width(): number {
    return Math.max(1, this.#columnStarts.at(-1)!);
  }
  get height(): number {
    return this.#rowStarts.at(-1)!;
  }

  place(top: number, left: number, maker: SheetMaker): void {
    const rowAt = (i: number): number => top + this.#rowStarts[i]!,
      columnAt = (i: number): number => left + this.#columnStarts[i]!;
    this.#rows.forEach(({ styled: { own } }, i) => {
      const height = cssLength(own.height),
        hidden = own.display === 'none';
      if ((height || hidden) && rowAt(i + 1) - rowAt(i) === 1)
        maker.rows.set(rowAt(i), { ...(height && { height }), ...(hidden && { hidden }) });
    });
    const isWide = (i: number): boolean => columnAt(i + 1) - columnAt(i) > 1;
    this.#columns.forEach(({ own }, i) => {
      if (!isWide(i)) measure(maker, columnAt(i), own);
    });
    for (const { styled, boxes, row, column, rows, columns } of this.#cells) {
      const at = rowAt(row),
        across = columnAt(column),
        bottom = rowAt(row + rows) - 1,
        right = columnAt(column + columns) - 1,
        isIgnored = /colspan|rowspan/.test(styled.own['mso-ignore'] ?? '');
      if (columns === 1 && right === across && !this.#columns[column]) measure(maker, across, styled.own);
      if ((rows > 1 || columns > 1) && boxes.length < 2 && !isIgnored && at < MAX_ROWS && across < MAX_COLUMNS) {
        const range = { top: at, left: across, bottom: Math.min(bottom, MAX_ROWS - 1), right: Math.min(right, MAX_COLUMNS - 1) };
        if (!(boxes[0] instanceof TableBox)) {
          if (bottom > at || right > across) maker.merges.push(rangeName(range));
          this.#frame(maker, styled, range);
        }
      }
      if (!boxes.length) {
        const format = formatOfCell(styled, false);
        maker.put(at, across, { ...(Object.keys(format).length && { format: internFormat(format) }) });
      }
      let next = at;
      for (const box of boxes) {
        box.place(next, across, maker, styled);
        next += box.height;
      }
    }
  }

  // Lines around merged cells are the lines of the cells at the edge.
  #frame(
    maker: SheetMaker, styled: Styled,
    {
      top, left, bottom, right,
    }: { readonly top: number; readonly left: number; readonly bottom: number; readonly right: number },
  ): void {
    const { borders, fill } = formatOfCell(styled, false);
    if ((!borders && !fill) || (bottom - top + 1) * (right - left + 1) > 10_000) return;
    for (let row = top; row <= bottom; row++) {
      for (let column = left; column <= right; column++) {
        if (row === top && column === left) continue;
        const own = {
          ...(row === top && borders?.top && { top: borders.top }),
          ...(row === bottom && borders?.bottom && { bottom: borders.bottom }),
          ...(column === left && borders?.left && { left: borders.left }),
          ...(column === right && borders?.right && { right: borders.right }),
        };
        if (fill || Object.keys(own).length)
          maker.put(row, column, {
            format: internFormat({ ...(fill && { fill }), ...(Object.keys(own).length && { borders: own }) }),
          });
      }
    }
  }
}

// Where each of `count` rows or columns starts, so that all things in them have room; behind them the end. Things over
// several of them make the last one larger.
function starts(count: number, things: readonly (readonly [at: number, over: number, size: number])[]): number[] {
  const sizes = new Array<number>(count).fill(1);
  for (const [at, over, size] of things) if (over === 1) sizes[at] = Math.max(sizes[at]!, size);
  for (const [at, over, size] of things) {
    if (over === 1 || size <= over) continue;
    let sum = 0;
    for (let i = at; i < at + over; i++) sum += sizes[i]!;
    if (size > sum) sizes[at + over - 1]! += size - sum;
  }
  const result = [0];
  for (const size of sizes) result.push(result.at(-1)! + size);
  return result;
}

function measure(maker: SheetMaker, column: number, own: Styled['own']): void {
  const exact = Number(own['mso-width-alt']) / 256, points = cssLength(own.width);
  if (own.display === 'none') maker.widths.set(column, { hidden: true });
  else if (maker.widths.has(column)) return;
  else if (exact > 0) maker.widths.set(column, { width: exact });
  else if (points) maker.widths.set(column, { width: widthOfPoints(points) });
}

// ---- text ----

// Without space at the ends of lines, and with neighbors that look the same as one.
function tidy(runs: readonly Inline[]): Inline[] {
  const result: Inline[] = [];
  let before = '\n';
  for (const { text, props = {} } of runs) {
    let own = before === ' ' || before === '\n' ? text!.replace(/^ +/, '') : text!;
    own = own.replace(/ *\n */g, '\n');
    if (own[0] === '\n') trimEnd(result);
    if (!own) continue;
    before = own.at(-1)!;
    const last = result.at(-1);
    if (last && equal(last.props, props)) result[result.length - 1] = { text: last.text! + own, props };
    else result.push({ text: own, props });
  }
  while (result.length && /[ \n]$/.test(result.at(-1)!.text!)) trimEnd(result, /[ \n]+$/);
  return result;
}

function trimEnd(runs: Inline[], what = / +$/): void {
  const last = runs.at(-1);
  if (!last) return;
  const text = last.text!.replace(what, '');
  if (text) runs[runs.length - 1] = { ...last, text };
  else runs.pop();
}

function linesOf(runs: readonly Inline[]): Block[] {
  const lines: Inline[][] = [[]];
  for (const { text, props } of runs) {
    text!.split('\n').forEach((line, i) => {
      if (i) lines.push([]);
      if (line) lines.at(-1)!.push({ text: line, props: props ?? {} });
    });
  }
  return lines.map((line) => paragraph(line));
}

function differences(font: CellFont | undefined, around: CellFont | undefined): CharacterProps {
  if (!font) return {};
  return Object.fromEntries(Object.entries(font).filter(([key, value]) => !equal(value, around?.[key as keyof CellFont])));
}

// ---- what programs say about a cell ----

type Stated = [value?: Cell['value'], formula?: string, number?: string];

function statedValue(said: Readonly<Record<string, string>>, text: string, row: number, column: number): Stated {
  const formula = said['x:fmla']?.replace(/^=/, '');
  if (said['x:num'] !== undefined) {
    const number = Number(said['x:num'] || text.replaceAll(',', ''));
    if (Number.isFinite(number) && (said['x:num'] || text)) return [number, formula];
  }
  if (said['x:str'] !== undefined && (text || said['x:str'])) return [said['x:str'] || text, formula];
  if (said['x:bool'] !== undefined) return [/true|1/i.test(said['x:bool'] || text), formula];
  if (said['x:err'] !== undefined) return [{ error: (said['x:err'] || text) as ErrorCode }, formula];
  if (formula) return [text && Number.isFinite(Number(text)) ? Number(text) : text || undefined, formula];

  // Calc: the value, and the format as 'language; its own language; code'
  if (said.sdval !== undefined || said.sdnum !== undefined) {
    const code = numberCode(said.sdnum?.replace(/^\d*;\d*;?/, '')), value = Number(said.sdval);
    if (said.sdval && Number.isFinite(value))
      return [
        code?.toUpperCase() === 'BOOLEAN' ? value !== 0 : value,
        undefined,
        code?.toUpperCase() === 'BOOLEAN' ? undefined : code,
      ];
    if (said.sdnum !== undefined && text) return [text];
  }

  // Google Sheets
  if (said['data-sheets-value'] !== undefined) {
    const { 1: kind, 2: string, 3: number, 4: boolean } = json(said['data-sheets-value']),
      { 2: pattern } = json(said['data-sheets-numberformat']);
    const source = said['data-sheets-formula'],
      own = source ? fromR1C1(source.replace(/^=/, ''), { row, column }) : undefined,
      code = typeof pattern === 'string' ? pattern : undefined;
    const value =
      kind === 3 && typeof number === 'number'
        ? number
        : kind === 4
          ? Boolean(boolean)
          : kind === 2 && typeof string === 'string'
            ? string
            : undefined;
    if (value !== undefined || own !== undefined) return [value, own, code];
  }
  return [];
}

function json(text: string | undefined): Readonly<Record<string, unknown>> {
  try {
    const value: unknown = JSON.parse(text ?? '{}');
    return typeof value === 'object' && value !== null ? (value as Readonly<Record<string, unknown>>) : {};
  } catch { return {}; }
}
