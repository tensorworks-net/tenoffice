// The tables of a page, and what is between them, in one sheet, as Excel and Calc read them. A table in a cell of another
// spreads that cell over rows and columns of the sheet. What Excel, Calc and Google Sheets add to say what a cell really
// holds is preferred to its text.
import { setEntry } from '../../core/entries.ts';
import { naturalSize, sniff } from '../../core/image/sniff.ts';
import type { Media, ReadOptions } from '../../core/document/document.ts';
import type { Hyperlink } from '../../core/text/properties.ts';
import { openPage, type HtmlPage } from '../../core/html/page.ts';
import { withoutGround } from '../../core/html/ground.ts';
import { propertiesOf } from '../../core/html/properties.ts';
import { isSlideSign, isWordSign } from '../../core/html/signs.ts';
import { Styles, type Look, type Styled } from '../../core/html/style.ts';
import { cssLength } from '../../core/html/values.ts';
import { elements, isElement, textContent, type XmlElement } from '../../core/package/xml.ts';
import { type Inline } from '../../core/text/text.ts';
import { equal } from '../../core/equal.ts';
import { append, maxOf } from '../../core/lists.ts';
import { createSheet, createWorkbook, sheetName } from '../create.ts';
import { internFormat } from '../format.ts';
import { GridBuilder, MAX_COLUMNS, MAX_ROWS } from '../grid.ts';
import type { Cell, CellComment, CellFont, CellFormat, CellValue, RowInfo, Sheet, SheetDrawing, Workbook } from '../model.ts';
import { parseInput } from '../number/index.ts';
import { cellName, rangeName } from '../refs.ts';
import { USUAL_COLUMN, widthOfPoints } from '../widths.ts';
import type { SheetArt, WorkbookArt } from './drawings.ts';
import { fontOf, formatOfCell, USUAL_FONT, withoutUsual } from './look.ts';
import { statedValue } from './stated.ts';
import { differences, KEPT, linesOf, spacedAs, tidy } from './text.ts';

export interface HtmlReadOptions extends ReadOptions {
  readonly name?: string;                  // of the sheet
  readonly locale?: string;                // how numbers and dates are written. Default 'en-US'
  readonly isPasted?: boolean;             // only a piece of a page: without the colors that the page has for its text as such
}

const DEFAULTS =
  'b,strong,th,h1,h2,h3,h4,h5,h6{font-weight:bold}i,em,cite,var,dfn,address{font-style:italic}u,ins{text-decoration:underline}s,strike,del{text-decoration:line-through}' +
  'h1{font-size:24pt}h2{font-size:18pt}h3{font-size:14pt}pre,listing,xmp,textarea{white-space:pre}pre,code,tt,kbd,samp{font-family:monospace}sup{vertical-align:super}sub{vertical-align:sub}th{text-align:center}caption{text-align:center}';

const CONDITIONS = ['gte mso 9', 'gte vml 1']; // Excel's notes and drawings

interface Pictures {
  readonly art: WorkbookArt | undefined;
  readonly media: Record<string, Media>;
  readonly ids: Map<Uint8Array, string>;
}

// Opening a file can restore Excel drawings. Pasting cells uses just the previews and need not load the drawing codecs.
export function readPage(source: string | Uint8Array, options: HtmlReadOptions = {}, art?: WorkbookArt): Workbook {
  const opened = openPage(source, CONDITIONS, ['supportMisalignedColumns']), page = options.isPasted ? { ...opened, root: withoutGround(opened.root) } : opened;
  const pictures: Pictures = { art, media: art?.media ?? {}, ids: new Map() }, sheets: Sheet[] = [];
  const add = (from: HtmlPage, name: string): void => {
    sheets.push(
      new SheetMaker(from, pictures, options).make(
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
  return { ...createWorkbook(), sheets, media: pictures.media, properties: propertiesOf(page.root) };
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
        ? page.subpage?.(element.attributes.href)
        : undefined;
    if (part) found.push({ page: part, name: '' });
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
const USUAL_LINE = 15, HIGHEST = 409;      // points: of a row
const WIDEST = 45;                         // digits: that columns get for what is in them
// What stands in the middle of a page is not in the middle of its first column.
const aside = ({ align: { horizontal: _, ...align } = {}, ...format }: CellFormat): CellFormat => ({ ...format, ...(Object.keys(align).length && { align }) });
const NO_WORDS = (): Words => ({ runs: [], links: [], pictures: [], notes: [] });

// Before a paragraph of a list Office writes its sign and blanks as far as the text. A number is worth a place in the cell, a dot is not.
function numberOf(sign: XmlElement): string {
  const text = textContent(sign).trim();
  return /^\(?(?:\d[\w.)-]*|[a-zA-Z]{1,8}[.)])$/.test(text) ? `${text} ` : '';
}

// How far in an item of a list is: lists in lists have an indent, as there is nothing else to tell them by.
function listLevel(block: Styled): number {
  const [, level] = /\blevel([1-9])/.exec(block.own['mso-list'] ?? '') ?? [];
  if (level) return Number(level) - 1;
  let lists = 0;
  for (let at: Styled | undefined = block; at; at = at.parent) {
    const told = at.element.attributes['data-aria-level']; // of Word on the web, which has a list for each item
    if (told) return (Number.parseInt(told, 10) || 1) - 1;
    if (/^(?:[ou]l|menu|dir)$/.test(at.element.name)) lists++;
  }
  return Math.max(0, lists - 1);
}

class SheetMaker {
  readonly cells = new Map<number, Map<number, Cell>>();
  readonly rows = new Map<number, RowInfo & { readonly count?: number }>();
  readonly widths = new Map<number, { readonly width?: number; readonly hidden?: boolean }>();
  readonly #needed = new Map<number, number>(); // the widths that columns of tables want of which the page says nothing
  readonly merges: string[] = [];
  readonly links: NonNullable<Sheet['links']>[number][] = [];
  readonly drawings: SheetDrawing[] = [];
  readonly floating = new WeakMap<XmlElement, Box['place'][]>();
  readonly notes = new Map<string, string>(); // number to cell
  readonly #written: Styled[] = [];       // notes, at the end of the page
  readonly #page: HtmlPage;
  readonly #images: Pictures;
  #art?: SheetArt;
  readonly #options: HtmlReadOptions;
  readonly #styles: Styles;

  constructor(page: HtmlPage, pictures: Pictures, options: HtmlReadOptions) {
    this.#page = page;
    this.#images = pictures;
    this.#options = options;
    this.#styles = new Styles(page.root, DEFAULTS);
  }

  make(name: string, id: string): Sheet {
    const root = this.#styles.of(this.#page.root),
      [body = this.#page.root] = [...elements(this.#page.root)].filter((element) => element.name === 'body');
    const boxes = this.boxesIn(this.#styles.of(body, root), false);
    const excess = boxes.reduce((sum, box) => sum + box.height, 0) - MAX_ROWS;
    if (excess > 0) {
      let removed = 0;
      for (const box of boxes) {
        if (box instanceof TableBox) removed += box.shorten(excess - removed);
        if (removed === excess) break;
      }
      if (removed) this.#options.onWarning?.({ message: `Omitted ${removed} blank rows to fit the tables on one sheet`, where: name });
    }
    let row = 0;
    for (const box of boxes) { box.place(row, 0, this); row += box.height; }
    const grid = new GridBuilder(), comments = this.#comments();
    for (const [at, { count = 1, ...info }] of [...this.rows].sort(([a], [b]) => a - b)) if (at < MAX_ROWS) grid.rows(at, count, info);
    for (const [at, info] of [...this.widths].sort(([a], [b]) => a - b))
      if (at < MAX_COLUMNS) grid.columns(at, 1, info.hidden ? { hidden: true } : { width: info.width!, custom: true });
    for (const [at, width] of this.#needed) if (at < MAX_COLUMNS && width > USUAL_COLUMN && !this.widths.has(at)) grid.columns(at, 1, { width });
    for (const [at, cells] of [...this.cells].sort(([a], [b]) => a - b))
      for (const [across, cell] of [...cells].sort(([a], [b]) => a - b)) grid.cell(at, across, cell);
    const built = grid.build();
    this.#art?.place(this.drawings, built);
    return createSheet(name, id, built, {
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

  // A browser makes the columns of a table as wide as what is in them, up to a point: from there on it breaks the lines.
  // Gives whether it does.
  fit(column: number, text: string, { size = 11, bold }: CellFont = {}): boolean {
    const letters = maxOf(text.split('\n').map((line) => line.length), 0), width = Math.round((letters * (size / 11) * (bold ? 1.1 : 1) + 1.5) * 10) / 10;
    this.#needed.set(column, Math.max(this.#needed.get(column) ?? 0, Math.min(width, WIDEST)));
    return width > WIDEST;
  }

  // A cell that shows nothing may hold something all the same.
  putWordless(row: number, column: number, cell: Styled): void {
    this.put(row, column, this.#cell([], cell.element.attributes, formatOfCell(cell, false), row, column));
  }

  // Floating drawings sit over a cell. Their preview tables must take no extra rows or columns.
  #float(boxes: Box[], cell: XmlElement | undefined, place: Box['place']): void {
    if (!cell) { boxes.push({ width: 0, height: 0, place }); return; }
    const known = this.floating.get(cell);
    if (known) known.push(place);
    else this.floating.set(cell, [place]);
  }

  // What is in an element, from top to bottom: texts and tables. In a cell, paragraphs stay together as lines of one text.
  boxesIn(around: Styled, inCell: boolean): Box[] {
    const boxes: Box[] = [];
    let words = NO_WORDS(), needsBreak = false, hasText = false, block = around, link: Hyperlink | undefined;
    const end = (): void => {
      const text = tidy(words.runs);
      if (text.length || words.pictures.length || words.notes.length || (inCell ? words.links.length : block.element.attributes['x:str']))
        boxes.push(this.#text({ ...words, runs: text }, block));
      words = NO_WORDS();
      needsBreak = hasText = false;
    };
    const say = (text: string, styled: Styled): void => {
      if (!text) return;
      const props = styled === around ? {} : differences(fontOf(styled), { ...USUAL_FONT, ...fontOf(around) });
      if (/\S/.test(text)) {
        if (needsBreak && hasText) words.runs.push({ text: '\n', props: {} });
        needsBreak = false;
        hasText = true;
        if (link && !words.links.includes(link)) words.links.push(link);
      }
      words.runs.push({ text, props });
    };
    const walk = (styled: Styled): void => {
      for (const child of styled.element.children) {
        if (typeof child === 'string') {
          const space = styled.style['white-space'] ?? '';
          if (/^(?:pre$|pre-wrap|break-spaces)/.test(space)) { // code: a line for each row
            child.replace(/\r\n?/g, '\n').split('\n').forEach((line, i) => {
              if (i && !inCell) end(); else if (i) say('\n', styled);
              say(line.replaceAll(' ', KEPT), styled);
            });
            continue;
          }
          say(
            space === 'pre-line'
              ? child
              : /yes/.test(styled.own['mso-spacerun'] ?? '')
                ? child.replaceAll('\xa0', ' ')
                : child.replace(/[ \t\n\f\r]+/g, ' '),
            styled,
          );
          continue;
        }
        if (!isElement(child) || NOTHING.has(child.name) || child.name.startsWith('o:')) continue;
        if (child.name.startsWith('v:')) {
          if (!this.#images.art) continue;
          const draw = (this.#art ??= this.#images.art.sheet(this.#page)).read(child);
          if (draw) this.#float(boxes, inCell ? around.element : undefined, (row, column) => this.drawings.push(draw(cellName(row, column))));
          continue;
        }
        const inner = this.#styles.of(child, styled);
        if (inner.own['mso-element'] === 'comment') {
          this.#written.push(inner);
          continue;
        }
        if (inner.own.display === 'none') continue;
        if (inner.own['mso-ignore'] === 'vglayout') {
          for (const element of within(child)) {
            if (element.name !== 'img' || this.#art?.replaces(element)) continue;
            const dx = cssLength(inner.own['margin-left']) ?? 0, dy = cssLength(inner.own['margin-top']) ?? 0;
            const picture = { element, styled: this.#styles.of(element, inner) };
            this.#float(boxes, inCell ? around.element : undefined, (row, column) => this.#picture(picture, row, column, dx, dy));
          }
          continue;
        }
        if (isWordSign(inner.own) || isSlideSign(inner.own)) { say(numberOf(child), inner); continue; }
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
          if (this.#art?.replaces(child)) continue;
          const picture = { element: child, styled: inner };
          if (this.#images.art && inner.own.position === 'absolute') {
            const dx = cssLength(inner.own['margin-left']) ?? 0, dy = cssLength(inner.own['margin-top']) ?? 0;
            this.#float(boxes, inCell ? around.element : undefined, (row, column) => this.#picture(picture, row, column, dx, dy));
          } else words.pictures.push(picture);
          continue;
        }
        if (child.name === 'input') {
          const { type = '', value = '', checked } = child.attributes;
          if (/^checkbox$/i.test(type)) say(checked === undefined ? '☐' : '☒', inner);
          else if (!/hidden|password|file/i.test(type)) say(value, inner);
          continue;
        }
        if (child.name === 'table') {
          end();
          append(boxes, this.#table(inner));
          continue;
        }
        const to = child.name === 'a' ? child.attributes.href : undefined, before = link,
          isBlock = BLOCKS.has(child.name) && !/^inline/.test(inner.own.display ?? '');
        if (to && !/^javascript:/i.test(to)) {
          link = to.startsWith('#') ? { anchor: decode(to.slice(1)) } : { url: to, ...(child.attributes.title && { tooltip: child.attributes.title }) };
          words.links.push(link);
        }
        if (isBlock) {
          if (inCell) needsBreak = true;
          else {
            end();
            block = inner;
          }
        }
        walk(inner);
        link = before;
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
        const { element } = cell ?? block, text = words.runs.map((run) => run.text).join('');
        const isBroken = cell !== undefined && element.attributes.colspan === undefined && maker.fit(column, text, fontOf(cell)) && !maker.widths.has(column) && !/^(?:nowrap|pre)$/.test(cell.style['white-space'] ?? '');
        const format = cell ? formatOfCell(cell, isBroken || text.includes('\n')) : aside(formatOfCell(block, false)), indent = cell ? 0 : listLevel(block);
        maker.put(row, column, maker.#cell(words.runs, element.attributes, indent ? { ...format, align: { ...format.align, horizontal: 'left', indent } } : format, row, column));
        if (words.links[0] && row < MAX_ROWS && column < MAX_COLUMNS)
          maker.links.push({ range: cellName(row, column), link: words.links[0] });
        if (words.pictures.length) maker.#pictures(words.pictures, row, column, text ? text.split('\n').length : 0);
        for (const note of words.notes) if (row < MAX_ROWS && column < MAX_COLUMNS) maker.notes.set(note, cellName(row, column));
      },
    };
  }

  // The value: what is said about it, or what its text means if one types it.
  #cell(runs: readonly Inline[], said: Readonly<Record<string, string>>, format: CellFormat, row: number, column: number): Cell {
    const text = runs.map((run) => run.text).join(''), plain = text.trim();
    const [value, formula, number] = statedValue(said, plain, row, column), code = number ?? format.number;
    const full = (value?: CellValue, extra?: string): Cell => {
      const said = code ?? extra, all = withoutUsual(said === format.number ? format : { ...format, ...(said !== undefined && { number: said }) }, value);
      return { ...(value !== undefined && { value }), ...(Object.keys(all).length && { format: all }) };
    };
    const known = typeof value === 'string' && formula === undefined ? spacedAs(runs, value) : undefined;
    if (!known && (value !== undefined || formula !== undefined))
      return { ...full(value), ...(formula !== undefined && { formula }) };
    if (!known && !plain) return full();
    if (!known && !text.includes('\n') && code !== '@') {
      const typed = parseInput(plain, { locale: this.#options.locale ?? 'en-US' });
      if (typed.value !== undefined && typeof typed.value !== 'string') return full(typed.value, typed.number);
    }
    const own = known ?? runs, [first] = own;
    if (own.some(({ props }) => !equal(props, first!.props))) return full({ blocks: linesOf(own) });
    const font = first!.props as CellFont; // all of it looks other than the cell: then the cell does
    if (Object.keys(font).length) format = { ...format, font: { ...format.font, ...font } };
    return full(known ? value : text);
  }

  // Beside each other, with the lines of the cell below them.
  #pictures(pictures: readonly Picture[], row: number, column: number, lines: number): void {
    let across = 0, height = 0;
    for (const picture of pictures) {
      const size = this.#picture(picture, row, column, across);
      if (size) [across, height] = [across + size.width, Math.max(height, size.height)];
    }
    const known = this.rows.get(row), needed = Math.min(height + lines * USUAL_LINE, HIGHEST);
    if (height && needed > (known?.height ?? USUAL_LINE)) this.rows.set(row, { ...known, height: needed });
  }

  #picture({ element, styled }: Picture, row: number, column: number, dx: number, dy = 0): { readonly width: number; readonly height: number } | undefined {
    const { src = '', alt } = element.attributes,
      resource = this.#page.resource(src),
      info = resource && sniff(resource.data),
      natural = info && naturalSize(info);
    const said = { width: cssLength(styled.style.width), height: cssLength(styled.style.height) },
      ratio = natural && natural.width > 0 ? natural.height / natural.width : 1;
    const width = said.width ?? (said.height !== undefined ? said.height / ratio : (natural?.width ?? 0)),
      height = said.height ?? width * ratio;
    if (!src || width <= 1 || height <= 1 || (!resource && !/^https?:/i.test(src))) return undefined; // also the dots that count readers
    let id = resource && this.#images.ids.get(resource.data);
    if (!id && resource) {
      id = `image${this.#images.ids.size + 1}`;
      this.#images.ids.set(resource.data, id);
      setEntry(this.#images.media, id, { type: info?.type ?? resource.type, data: resource.data });
    }
    const x = cssLength(styled.own.left), y = cssLength(styled.own.top);
    this.drawings.push({
      ...(styled.own.position === 'absolute' && x !== undefined && y !== undefined
        ? { anchor: { x, y, width, height }, move: 'absolute' as const }
        : { anchor: { from: { cell: cellName(row, column), dx, dy }, width, height }, move: 'oneCell' as const }),
      drawing: {
        type: 'picture',
        id: String(this.drawings.length + 1),
        name: `Picture ${this.drawings.length + 1}`,
        frame: { x: 0, y: 0, width, height },
        ...(alt && { description: alt }),
        image: { type: 'image', ...(id ? { media: id } : { url: src }) },
      },
    });
    return { width, height };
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
        else if (element.name === 'caption') append(boxes, this.boxesIn(styled, false));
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
    const framed = new Map<Look, Look>();
    boxes.push(new TableBox([...heads, ...rows, ...feet].map(({ styled, cells }) => ({
      styled, cells: cells.map((cell) => ({ styled: this.#framed(cell, table, framed), boxes: this.boxesIn(cell, true) })),
    })), columns));
    return boxes;
  }

  // `border` on a table puts a line around each of its cells.
  #framed(cell: Styled, table: Styled, known: Map<Look, Look>): Styled {
    const border = table.element.attributes.border;
    if (border === undefined || border.trim() === '0' || Object.keys(cell.own).some((name) => /^border-\w+-style$/.test(name)))
      return cell;
    const { look: plain } = cell, framed = known.get(plain);
    if (framed) return { ...cell, own: framed.own, look: framed };
    const color = table.own['border-left-color'] ?? table.own['border-color'];
    const lines = Object.fromEntries(
      ['left', 'right', 'top', 'bottom'].flatMap((side) => [
        [`border-${side}-style`, 'solid'],
        [`border-${side}-width`, '1px'],
        ...(color ? [[`border-${side}-color`, color]] : []),
      ]),
    );
    const look = { ...plain, own: { ...lines, ...cell.own } };
    known.set(plain, look);
    return { ...cell, own: look.own, look };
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
// Excel represents a run of empty rows with one tr. Its height is that of the whole run.
const rowCount = (own: Styled['own']): number => spanOf(own['mso-xlrowspan'], MAX_ROWS);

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
      rows.map(({ styled }) => rowCount(styled.own)),
      this.#cells.map(({ row, rows: count, boxes }) => [row, count, boxes.reduce((sum, box) => sum + box.height, 0)]),
    );
    this.#columnStarts = starts(
      new Array<number>(width).fill(1),
      this.#cells.map(({ column, columns: count, boxes }) => [column, count, maxOf(boxes.map((box) => box.width), 1)]),
    );
  }

  get width(): number {
    return Math.max(1, this.#columnStarts.at(-1)!);
  }
  get height(): number {
    return this.#rowStarts.at(-1)!;
  }

  // Several sheets exported to one page may together exceed a sheet's height. Shorten Excel's
  // runs of empty rows first, keeping each actual table row and its content.
  shorten(maximum: number): number {
    let taken = 0, previous = 0;
    for (const [i, { styled }] of this.#rows.entries()) {
      const end = this.#rowStarts[i + 1]!, count = rowCount(styled.own);
      if (count > 1 && end - previous === count) taken += Math.min(count - 1, maximum - taken);
      this.#rowStarts[i + 1] = end - taken;
      previous = end;
    }
    return taken;
  }

  place(top: number, left: number, maker: SheetMaker): void {
    const rowAt = (i: number): number => top + this.#rowStarts[i]!,
      columnAt = (i: number): number => left + this.#columnStarts[i]!;
    this.#rows.forEach(({ styled: { own } }, i) => {
      const height = cssLength(own.height), original = rowCount(own), count = rowAt(i + 1) - rowAt(i),
        hidden = own.display === 'none';
      if ((height || hidden) && count <= original)
        maker.rows.set(rowAt(i), { count, ...(height && { height: height / original }), ...(hidden && { hidden }) });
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
      const floating = maker.floating.get(styled.element);
      if (floating && at < MAX_ROWS && across < MAX_COLUMNS) for (const place of floating) place(at, across, maker, styled);
      if (columns === 1 && right === across && !this.#columns[column]) measure(maker, across, styled.own);
      if ((rows > 1 || columns > 1) && boxes.length < 2 && !isIgnored && at < MAX_ROWS && across < MAX_COLUMNS) {
        const range = { top: at, left: across, bottom: Math.min(bottom, MAX_ROWS - 1), right: Math.min(right, MAX_COLUMNS - 1) };
        if (!(boxes[0] instanceof TableBox)) {
          if (bottom > at || right > across) maker.merges.push(rangeName(range));
          this.#frame(maker, styled, range);
        }
      }
      if (!boxes.length) {
        maker.putWordless(at, across, styled);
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

// Where each row or column starts, so that all things in them have room; behind them the end. Things over
// several of them make the last one larger.
function starts(sizes: number[], things: readonly (readonly [at: number, over: number, size: number])[]): number[] {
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
