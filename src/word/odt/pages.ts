// Pages. In OpenDocument a paragraph's style may name a master page (§16.9), which begins a new page that looks like it:
// its size and margins (style:page-layout) with a header and a footer, and says which one the page after has. Word has
// sections of the text, each with its page layout and headers.
import { entryOf, setEntry } from '../../core/entries.ts';
import type { Fill } from '../../core/drawing/model.ts';
import { equal } from '../../core/equal.ts';
import { readBorders, SIDES, type Side } from '../../core/odf/borders.ts';
import type { OdfInput } from '../../core/odf/context.ts';
import { isGround, readGround } from '../../core/odf/fills.ts';
import { parseKept } from '../../core/odf/kept.ts';
import type { OdfFile } from '../../core/odf/package.ts';
import type { OdfStyles } from '../../core/odf/styles.ts';
import { boolean, defined, integer, length, round, type Attributes, type Mutable } from '../../core/odf/values.ts';
import { child, elements, serialize, textContent, xml, type XmlElement } from '../../core/package/xml.ts';
import { isParagraph, paragraph, type Block, type Paragraph, type RichText } from '../../core/text/text.ts';
import type { HeaderRoom, PageBackground, PageMargins, PageVariants, SectionProps, WordDocument } from '../model.ts';
import type { Area } from './anchors.ts';
import { heightOf, readRoom, roomWith, type Kind } from './areas.ts';
import { END } from './ends.ts';
import { readNumberFormat } from './numbers.ts';

const LAYOUT = 'style:page-layout-properties', AREA = 'style:header-footer-properties';
export type Variant = keyof PageVariants;

export interface Layout {
  readonly page: Pick<SectionProps, 'width' | 'height' | 'landscape' | 'marginTop' | 'marginBottom' | 'marginLeft' | 'marginRight' | 'gutter' | 'columns' | 'borders' | 'grid' | 'rtl' | 'direction' | 'verticalAlign'>;
  readonly lines?: number;                 // that a page has room for, if the grid says no more than that, as Word writes it
  readonly format?: string;
  readonly background?: PageBackground;
  readonly areas: Readonly<Partial<Record<Kind, { readonly attributes: Attributes; readonly fill?: Fill }>>>;
  readonly usage: string;                  // 'all', 'left', 'right', 'mirrored'
  readonly extra: readonly XmlElement[];
}
export interface MasterPage {
  readonly name: string;
  readonly next?: string;
  readonly layout: Layout;
  readonly stories: Readonly<Record<Kind, PageVariants>>; // ids of headers
  readonly element: XmlElement;
}

const A4 = { width: 595.3, height: 841.9 }, INCH = 72;

// What stays in `extra`: the names say which of them the writer has from the section itself.
const READ = /^(draw:.*|fo_?:(page-(width|height)|margin(-\w+)?|border.*|padding.*)|style:(print-orientation|num-format|writing-mode|footnote-max-height|layout-grid-(mode|base-height|base-width|lines|ruby-(height|below)|snap-to-characters)|border-line-width.*)|loext:margin-gutter)$/;

export function readColumns(element: XmlElement | undefined): SectionProps['columns'] {
  const count = integer(element?.attributes['fo:column-count']) ?? 1, gap = length(element?.attributes['fo:column-gap']) ?? 0;
  if (!element || count < 2) return undefined;
  const own = [...elements(element, 'style:column')], sum = own.reduce((total, { attributes }) => total + (integer(attributes['style:rel-width']?.replace('*', '')) ?? 0), 0);
  const separator = child(element, 'style:column-sep') ? { separator: true } : {};
  const sides = own.map(({ attributes }) => ({ share: integer(attributes['style:rel-width']?.replace('*', '')) ?? 0, start: length(attributes['fo:start-indent']) ?? 0, end: length(attributes['fo:end-indent']) ?? 0 }));
  if (!sides.length || !sum) return { count, gap, ...separator };
  const gaps = sides.map(({ end }, i) => round(end + (sides[i + 1]?.start ?? 0), 2)), widths = sides.map(({ share, start, end }) => ({ share, inset: start + end }));
  return { count, gap: gaps[0] ?? gap, ...separator, ...(widths.some(({ share }) => Math.abs(share - widths[0]!.share) > sum / 500) && { widths: widths.map(({ share, inset }, i) => ({ width: share / sum, gap: i < count - 1 ? gaps[i]! : 0, inset })) }) } as SectionProps['columns'];
}

// Shares of the width become widths once that is known.
export function fitColumns(columns: SectionProps['columns'], room: number): SectionProps['columns'] {
  if (!columns?.widths) return columns;
  const own = columns.widths as readonly { readonly width: number; readonly gap: number; readonly inset?: number }[];
  return { ...columns, widths: own.map(({ width, gap, inset = 0 }) => ({ width: round(width * room - inset, 2), gap })) };
}

export const STANDARD_GRID = 'style:layout-grid-standard-mode';
const GRIDS: Readonly<Record<string, NonNullable<SectionProps['grid']>['type']>> = { line: 'lines', both: 'linesAndCharacters' };

const USUAL_MARGIN = 56.7;                 // where a page does not say, as LibreOffice has it: 2 cm

function readLayout(element: XmlElement | undefined, gutterAtTop: boolean, input: OdfInput): Layout {
  const properties = child(element, LAYOUT), attributes: Attributes = Object.fromEntries(Object.entries(properties?.attributes ?? {}).map(([name, value]) => [name.replace(/^fo_:/, 'fo:'), value]));
  const width = length(attributes['fo:page-width']) ?? A4.width, height = length(attributes['fo:page-height']) ?? A4.height, borders = readBorders(attributes);
  // Word counts margins up to the text, so the borders and the room inside them are part of these.
  // The room for the binding is part of one here.
  const gutter = length(attributes['loext:margin-gutter']) ?? 0, runsLeft = /^rl/.test(attributes['style:writing-mode'] ?? '') && element?.attributes['style:page-usage'] !== 'mirrored';
  const edge = (side: Side): number => {
    const line = borders[side], all = line && line.style !== 'none' ? line.width : 0;
    return round((side === (gutterAtTop ? 'top' : runsLeft ? 'right' : 'left') ? -gutter : 0) + (length(attributes[`fo:margin-${side}`] ?? attributes['fo:margin']) ?? USUAL_MARGIN) + all + (length(attributes[`fo:padding-${side}`] ?? attributes['fo:padding']) ?? 0));
  };
  const lines = Object.fromEntries(SIDES.flatMap((side) => (borders[side] && borders[side].style !== 'none' ? [[side, borders[side]]] : [])));
  const grid = entryOf(GRIDS, attributes['style:layout-grid-mode'] ?? ''), pitch = length(attributes['style:layout-grid-base-height']), ruby = length(attributes['style:layout-grid-ruby-height']) ?? 0, count = integer(attributes['style:layout-grid-lines']);
  const writing = attributes['style:writing-mode'], format = attributes['style:num-format'];
  const area = (kind: Kind): Layout['areas'][Kind] => {
    const own = child(child(element, `style:${kind}-style`), AREA), fill = own && readGround(own, input);
    return own && { attributes: own.attributes, ...(fill && { fill }) };
  };
  const fill = properties && readGround({ ...properties, attributes }, input, { width, height });
  // In LibreOffice's own kind of grid paragraphs begin at its lines, which is not so here. What a file is, is said for all pages.
  const isSquared = grid && child(input.styles.default('style:default-page-layout'), LAYOUT)?.attributes[STANDARD_GRID] !== 'true';
  const kept = { ...Object.fromEntries(Object.entries(attributes).filter(([name]) => !READ.test(name) && !isGround(name))), ...(isSquared && { [STANDARD_GRID]: 'false' }) }, children = [...elements(properties)].filter(({ name }) => name !== 'style:columns' && !isGround(name));
  const looks = (['header', 'footer'] as const).flatMap((kind) => {
    const rest = Object.fromEntries(Object.entries(area(kind)?.attributes ?? {}).filter(([name]) => !isGround(name)));
    const inner = [...elements(child(child(element, `style:${kind}-style`), AREA))].filter(({ name }) => !isGround(name));
    return Object.keys(rest).length || inner.length ? [xml(`style:${kind}-style`, null, xml(AREA, rest, inner))] : [];
  });
  return {
    page: defined<Layout['page']>({
      width, height, landscape: attributes['style:print-orientation'] === 'landscape' || undefined, marginTop: edge('top'), marginBottom: edge('bottom'), marginLeft: edge('left'), marginRight: edge('right'),
      gutter: gutter || undefined, columns: readColumns(child(properties, 'style:columns')), borders: Object.keys(lines).length ? { ...lines, offsetFrom: 'text' } : undefined,
      grid: grid && defined({ type: grid, linePitch: pitch === undefined ? undefined : round(pitch + ruby),
        lines: pitch && count && count > 0 ? count : undefined, ruby: pitch && ruby ? (attributes['style:layout-grid-ruby-below'] === 'true' ? -ruby : ruby) : undefined }), rtl: writing === 'rl-tb' || writing === 'rl' || undefined, direction: writing?.startsWith('tb') ? 'down' : undefined,
      verticalAlign: undefined,
    }),
    ...(grid && !pitch && count && count > 0 && { lines: count }), ...(format !== undefined && format !== '1' && { format: readNumberFormat(format)! }), areas: defined({ header: area('header'), footer: area('footer') }), ...(fill && { background: { fill, ...(isWithinMargins(input.file.generator) && { withinMargins: true }) } }), usage: element?.attributes['style:page-usage'] ?? 'all',
    extra: [...(Object.keys(kept).length || children.length ? [xml(LAYOUT, kept, children)] : []), ...looks],
  };
}

// That is how it was in OpenOffice, and in LibreOffice up to 6.2.
function isWithinMargins(generator: string): boolean {
  const [, version = '0'] = /^(?:LibreOffice|Collabora)\D*(\d+\.\d+)/.exec(generator) ?? [];
  return /office\.?(org)?_project\//i.test(generator) && parseFloat(version) < 6.3;
}

const ELEMENTS: Readonly<Record<Kind, readonly (readonly [Variant, string])[]>> = {
  header: [['default', 'style:header'], ['even', 'style:header-left'], ['first', 'style:header-first'], ['first', 'loext:header-first']],
  footer: [['default', 'style:footer'], ['even', 'style:footer-left'], ['first', 'style:footer-first'], ['first', 'loext:footer-first']],
};
// Sections without a header after some that have one, and first or left pages without one, have an empty one in Word. In
// the file there is none, as long as nobody has written into it.
const STAND_IN = 'empty:';
export const isStandIn = (id: string, headers: WordDocument['headers']): boolean => id.startsWith(STAND_IN) && isBlank(entryOf(headers, id) ?? { blocks: [] });

const isBlank = ({ blocks }: RichText): boolean => blocks.every((block, i) => i === 0 && isParagraph(block) && !block.content.length);

export type StoryReader = (element: XmlElement, area: Area) => RichText;

export class PageBook {
  readonly headers: Record<string, RichText> = {};
  readonly #file: OdfFile;
  readonly #styles: OdfStyles;
  readonly #story: StoryReader;
  readonly #input: OdfInput;
  readonly #masters = new Map<string, MasterPage>();
  readonly #looks: WordDocument;
  readonly #gutterAtTop: boolean;
  readonly #elements = new Map<string, XmlElement>();
  readonly #empty = new Set<string>();     // ids of stories with nothing in them

  // `looks`: a document with the styles, for how high a text is.
  constructor(input: OdfInput, looks: WordDocument, story: StoryReader, gutterAtTop = false) {
    const { file, styles } = input;
    this.#gutterAtTop = gutterAtTop;
    this.#input = input;
    this.#file = file;
    this.#looks = looks;
    this.#styles = styles;
    this.#story = story;
    for (const element of elements(file.section('styles.xml', 'office:master-styles'), 'style:master-page')) this.#elements.set(element.attributes['style:name'] ?? '', element);
  }

  get first(): string {
    return this.#elements.has('Standard') ? 'Standard' : this.#elements.keys().next().value ?? '';
  }
  get runsLeft(): boolean { return this.#layoutOf(this.#elements.get(this.first)).page.rtl === true; }
  // How wide the text is on the first page
  get room(): number {
    return roomOn(this.#layoutOf(this.#elements.get(this.first)).page);
  }
  #layoutOf = (element: XmlElement | undefined): Layout => readLayout(this.#styles.named('style:page-layout', element?.attributes['style:page-layout-name']), this.#gutterAtTop, this.#input);
  has = (name: string): boolean => this.#elements.has(name);

  master(name: string): MasterPage {
    let master = this.#masters.get(name);
    if (!master) this.#masters.set(name, (master = this.#read(name, this.#elements.get(name))));
    return master;
  }

  // Those that no page has, though somebody wrote a header or footer for them
  unread(): readonly string[] {
    return [...this.#elements].filter(([name, element]) => !this.#masters.has(name) && textContent(element).trim()).map(([name, { attributes }]) => attributes['style:display-name'] ?? name);
  }

  #read(name: string, element: XmlElement = xml('style:master-page')): MasterPage {
    const stories: Record<Kind, Mutable<PageVariants>> = { header: {}, footer: {} }, layout = this.#layoutOf(element);
    for (const kind of ['header', 'footer'] as const) {
      const { least: height } = readRoom(kind, layout.areas[kind]?.attributes), { page } = layout, area = { top: kind === 'header' ? page.marginTop : round(page.height - page.marginBottom - height), height };
      for (const [variant, tag] of ELEMENTS[kind]) {
        const own = child(element, tag);
        if (!own || own.attributes['style:display'] === 'false') continue;
        const id = `${name || 'page'}-${kind}${variant === 'default' ? '' : `-${variant}`}`, story = this.#story(own, area);
        setEntry(this.headers, id, story);
        if (variant !== 'default' && isBlank(story)) this.#empty.add(id);
        stories[kind][variant] = id;
      }
    }
    const next = element.attributes['style:next-style-name'];
    return { name, ...(next && next !== name && this.#elements.has(next) && { next }), layout, stories, element };
  }

  // Each has its own, for somebody may write into one. It takes no room from the text if there is none in the margins.
  empty(master: string, kind: Kind, variant: Variant, { marginTop, marginBottom, laterPages = {} }: PageMargins & Pick<SectionProps, 'laterPages'>): string {
    const id = `${STAND_IN}${master}-${kind}-${variant}`, [own, later = own] = kind === 'header' ? [marginTop, laterPages.marginTop] : [marginBottom, laterPages.marginBottom], line = this.#line(kind);
    setEntry(this.headers, id, { blocks: [Math.min(Math.abs(own), Math.abs(later)) >= this.#lineHeight(kind) ? line : { ...line, props: { ...line.props, ...END.props } }] });
    this.#empty.add(id);
    return id;
  }
  #line(kind: Kind): Paragraph {
    const style = kind === 'header' ? 'Header' : 'Footer';
    return paragraph('', entryOf(this.#looks.styles, style) ? { style } : {});
  }
  #lineHeight = (kind: Kind): number => heightOf({ blocks: [this.#line(kind)] }, this.#looks);

  // Whether one section can have both of them: Word has one kind of paper and the same columns for all of its pages.
  sharesPaper = ({ layout: { page: a } }: MasterPage, { layout: { page: b } }: MasterPage): boolean =>
    Math.abs(a.width - b.width) < 1 && Math.abs(a.height - b.height) < 1 && a.direction === b.direction && equal(a.columns, b.columns);

  // The size of a page and where the text begins on it: below the header, which stands at the margin.
  #frame({ layout: { page, areas }, stories }: MasterPage): PageMargins {
    const area = (kind: Kind, margin: number): readonly [margin: number, distance: number, room?: HeaderRoom] => {
      const ids = Object.values(stories[kind]) as string[], { attributes, fill } = areas[kind] ?? {}, room: HeaderRoom = { ...readRoom(kind, attributes), ...(fill && { fill }) };
      return ids.length ? [round((margin + roomWith(room, ids.map((id) => entryOf(this.headers, id)!), this.#looks)) * (room.exact ? -1 : 1), 2), margin, room] : [margin, round(Math.max(0, Math.min(margin - this.#lineHeight(kind), INCH / 2)), 2)];
    };
    const [marginTop, headerDistance, headerRoom] = area('header', page.marginTop), [marginBottom, footerDistance, footerRoom] = area('footer', page.marginBottom);
    return { marginTop, marginBottom, marginLeft: page.marginLeft, marginRight: page.marginRight, headerDistance, footerDistance, ...(headerRoom && { headerRoom }), ...(footerRoom && { footerRoom }) };
  }
  // What is different on the pages of the other one.
  #laterPages(first: MasterPage, next: MasterPage): SectionProps['laterPages'] {
    const [one, other] = [this.#frame(first), this.#frame(next)], [own, theirs] = [first, next].map(({ layout }) => layout.extra.map((element) => serialize(element)).join(''));
    const later: PageMargins = { ...other, ...(one.headerRoom && !other.headerRoom && { headerRoom: { least: round(Math.abs(other.marginTop) - other.headerDistance), gap: 0 } }), ...(one.footerRoom && !other.footerRoom && { footerRoom: { least: round(Math.abs(other.marginBottom) - other.footerDistance), gap: 0 } }) };
    const margins = Object.fromEntries(Object.entries(later).filter(([key, value]) => !equal(value, one[key as keyof PageMargins])));
    const looks = !equal(first.layout.background, next.layout.background) && { background: next.layout.background ?? NOTHING };
    return looks || Object.keys(margins).length ? { ...margins, ...looks, ...(own !== theirs && { extra: theirs! }) } : undefined;
  }

  // The section that a run of pages is, which begins with this master page: a first page and those after it, or left and
  // right ones by turns.
  section(master: MasterPage): SectionProps {
    const next = master.next === undefined ? undefined : this.master(master.next), turns = next?.next === master.name;
    const [left, right] = master.layout.usage === 'left' || next?.layout.usage === 'right' ? [master, next] : [next, master];
    const main = turns ? right! : next ?? master, laterPages = next && !turns && this.sharesPaper(master, next) ? this.#laterPages(master, next) : undefined;
    // A first page that has what the others have is nothing special: it begins on an even or odd one.
    const same = next !== undefined && !turns && !laterPages && (['header', 'footer'] as const).every((kind) => equal(this.#content(master.stories[kind]), this.#content(main.stories[kind])));
    const shown = turns || same ? main : master, { page, lines, format, background, extra } = shown.layout, differs = next !== undefined && !turns && !same;
    const { attributes } = shown.element, name = xml('style:master-page', { 'style:name': attributes['style:name'] ?? 'Standard', 'style:display-name': attributes['style:display-name'], ...(differs && { 'style:next-style-name': next.name }) });
    const frame = { ...this.#frame(shown), ...(laterPages && { laterPages }) }, variants = (kind: Kind): PageVariants | undefined => {
      const { stories } = main;
      // With two masters that alternate sides, each page is the first of its style (tdf#135216).
      // On a left page its own left variant wins over the default when it has no first one.
      const alternating = turns && left?.layout.usage === 'left' && right?.layout.usage === 'right';
      let first = stories[kind].first;
      if (alternating) first = undefined;
      else if (differs) first = master.stories[kind].first ?? master.stories[kind].default ?? this.empty(master.name, kind, 'first', frame);
      else if (!turns && first === undefined && this.#hasFirst(stories)) first = this.empty(main.name, kind, 'first', frame);
      const onLeft = alternating ? left.stories[kind].first ?? left.stories[kind].even : undefined;
      const found = defined<PageVariants>({
        default: alternating ? stories[kind].first ?? stories[kind].default : stories[kind].default,
        first,
        even: turns ? onLeft ?? left!.stories[kind].default ?? this.empty(left!.name, kind, 'even', frame) : stories[kind].even,
      });
      return Object.values(found).some((id) => !this.#empty.has(id)) ? found : undefined;
    };
    const headers = variants('header'), footers = variants('footer'), room = page.direction === 'down' ? page.width - page.marginLeft - page.marginRight : page.height - Math.abs(frame.marginTop) - Math.abs(frame.marginBottom);
    return defined<SectionProps>({
      ...page, ...frame, ...(lines && room > 0 && { grid: { ...page.grid, linePitch: round(room / lines, 2) } }), columns: fitColumns(page.columns, page.width - page.marginLeft - page.marginRight), headers, footers, firstPageDiffers: differs || headers?.first || footers?.first ? true : undefined,
      background, pageNumbers: format ? { format } : undefined, extra: serialize(name) + extra.filter((element) => !(element.name === 'style:header-style' && !headers) && !(element.name === 'style:footer-style' && !footers)).map((element) => serialize(element)).join(''),
    });
  }
  #content = (variants: PageVariants): readonly (RichText | undefined)[] => [variants.default, variants.first, variants.even].map((id) => (id === undefined ? undefined : entryOf(this.headers, id)));
  #hasFirst = (stories: MasterPage['stories']): boolean => Boolean(stories.header.first ?? stories.footer.first);

  isMirrored = (): boolean => [...this.#masters.values()].some(({ layout }) => layout.usage === 'mirrored');
  // Whether left pages differ anywhere, and Word has to be told to look for it.
  hasLeft(sections: readonly SectionProps[]): boolean {
    return sections.some(({ headers, footers }) => headers?.even ?? footers?.even);
  }
  get file(): OdfFile {
    return this.#file;
  }
}

export const NOTHING: PageBackground = { fill: { type: 'none' } };
const roomOn = ({ width, marginLeft, marginRight }: Pick<SectionProps, 'width' | 'marginLeft' | 'marginRight'>): number => round(width - marginLeft - marginRight);

// ---- the flow of the text over the pages ----

export interface Breaks {
  readonly masterPage?: string;
  readonly pageNumber?: number;
  readonly breakBefore?: string;
  readonly breakAfter?: string;
}

const startOf = ({ layout: { usage } }: MasterPage): SectionProps['start'] => (usage === 'left' ? 'evenPage' : usage === 'right' ? 'oddPage' : undefined);

// Divides the text into sections while it is read. `blocks` is what is there of it.
export class PageFlow {
  readonly sections: SectionProps[] = [];  // those that ended
  readonly #book: PageBook;
  readonly #blocks: Block[];
  readonly #breaksPages: boolean;          // a column break where there are no columns ends the page, as in Word. Otherwise it does nothing
  #master: MasterPage | undefined;
  #start: SectionProps['start'];
  #number: number | undefined;
  #columns: { readonly columns: SectionProps['columns']; readonly extra?: string } | undefined;
  #pending: { readonly columns: SectionProps['columns']; readonly extra?: string } | undefined | null = null; // what is to come, null: no change
  #after: string | undefined;              // a break behind the last paragraph
  #turned = false;                         // past the first page

  constructor(book: PageBook, blocks: Block[], breaksPages = false) {
    this.#book = book;
    this.#blocks = blocks;
    this.#breaksPages = breaksPages;
  }

  // Before a paragraph or table is added: ends the section if a new one begins there. What it says is left to do. What is
  // hidden is on no page. OpenOffice says the number 0 also where no page begins, and there it is none.
  enter(breaks: Breaks, isHidden: boolean): 'page' | 'column' | undefined {
    if (isHidden) return undefined;
    const { masterPage, pageNumber: said } = breaks, number = said !== undefined && said >= (masterPage ? 0 : 1) ? said : undefined, before = breaks.breakBefore === 'auto' ? undefined : breaks.breakBefore, kind = before ?? this.#after;
    this.#after = breaks.breakAfter === 'auto' ? undefined : breaks.breakAfter;
    const known = masterPage && this.#book.has(masterPage) ? masterPage : undefined;
    if (!this.#master) {
      this.#master = this.#book.master(known ?? this.#book.first);
      this.#start = startOf(this.#master);
      this.#number = number;
      if (this.#pending !== null) this.#columns = this.#pending;
      this.#pending = null;
      return undefined;
    }
    if (known !== undefined) {
      const master = this.#book.master(known);
      this.#end(master, startOf(master) ?? 'nextPage', number);
      return undefined;
    }
    if (kind === 'page' || kind === 'even-page' || kind === 'odd-page') {
      const next = this.#master.next === undefined ? this.#master : this.#book.master(this.#master.next), turns = next.next === this.#master.name;
      const differs = !this.#turned && next !== this.#master && !turns && this.#book.section(this.#master).laterPages !== undefined;
      if (differs || number !== undefined || this.#pending !== null || kind !== 'page') this.#end(turns ? this.#master : next, kind === 'even-page' ? 'evenPage' : kind === 'odd-page' ? 'oddPage' : 'nextPage', number);
      else {
        this.#turned = true;
        return 'page';
      }
      return undefined;
    }
    if (this.#pending !== null) this.#end(this.#turned && this.#master.next ? this.#book.master(this.#master.next) : this.#master, 'continuous', undefined);
    const { count = 1 } = this.#columns?.columns ?? this.#master.layout.page.columns ?? {};
    return kind === 'column' && (count > 1 || this.#breaksPages) ? 'column' : undefined;
  }

  // Columns that a part of the text has, or those around it again.
  columns(columns: SectionProps['columns'], extra?: string): void {
    this.#pending = { columns, ...(extra && { extra }) };
  }
  get room(): number {
    return roomOn((this.#master ?? this.#book.master(this.#book.first)).layout.page);
  }
  get current(): SectionProps['columns'] {
    return this.#pending === null ? this.#columns?.columns : this.#pending?.columns;
  }

  #end(master: MasterPage, start: SectionProps['start'], number: number | undefined): void {
    const last = this.#blocks.at(-1), section = this.finish();
    // A section ends with a paragraph, in Word.
    if (isParagraph(last) && last.props.section === undefined) this.#blocks[this.#blocks.length - 1] = { ...last, props: { ...last.props, section } };
    else this.#blocks.push({ ...END, props: { ...END.props, section } });
    this.#master = master;
    this.#start = start;
    this.#number = number;
    this.#turned = false;
    if (this.#pending !== null) this.#columns = this.#pending;
    this.#pending = null;
  }

  // The section that the text is in.
  finish(): SectionProps {
    this.#master ??= this.#book.master(this.#book.first);
    const base = this.#book.section(this.#master), { columns, extra } = this.#columns ?? {}, start = this.#start;
    const section: SectionProps = {
      ...(start && start !== 'nextPage' && { start }), ...base, ...(columns && { columns: fitColumns(columns, base.width - base.marginLeft - base.marginRight)! }),
      ...(this.#number !== undefined && { pageNumbers: { ...base.pageNumbers, start: this.#number } }), ...(extra && { extra: `${base.extra ?? ''}${extra}` }),
      // Pages of the same kind go on: this is no new first one.
      ...(start === 'continuous' && { firstPageDiffers: undefined }),
    };
    const result = defined<SectionProps>(section);
    this.sections.push(result);
    return result;
  }
}

const ORDER = ['default', 'first', 'even'] as const; // left pages have what the others have

// Sections without a header have that of the one before in Word, so they are told to have none.
export function separateHeaders(book: PageBook, props: SectionProps, before: { readonly header: Set<Variant>; readonly footer: Set<Variant> }): SectionProps {
  const result: Mutable<SectionProps> = { ...props }, name = parseKept(props.extra ?? '')[0]?.attributes['style:name'] ?? '';
  for (const [kind, key] of [['header', 'headers'], ['footer', 'footers']] as const) {
    const own: Mutable<PageVariants> = { ...props[key] };
    for (const variant of ORDER) if (before[kind].has(variant) && own[variant] === undefined && (variant !== 'even' || own.default || before[kind].has('default')) && (variant !== 'first' || props.firstPageDiffers)) own[variant] = variant === 'even' && own.default ? own.default : book.empty(name, kind, variant, props);
    for (const variant of Object.keys(own) as Variant[]) before[kind].add(variant);
    if (Object.keys(own).length) result[key] = own;
  }
  return result;
}

export function readLineNumbers(file: OdfFile): SectionProps['lineNumbers'] {
  const configuration = child(file.section('styles.xml', 'office:styles'), 'text:linenumbering-configuration')?.attributes;
  if (!configuration || configuration['text:number-lines'] === 'false') return undefined;
  return defined<NonNullable<SectionProps['lineNumbers']>>({
    every: integer(configuration['text:increment']) ?? 1, distance: length(configuration['text:offset']), restart: boolean(configuration['text:restart-on-page']) ? 'page' : 'continuous', start: undefined,
  });
}

