// Pages. In OpenDocument a paragraph's style may name a master page (§16.9), which begins a new page that looks like it:
// its size and margins (style:page-layout) with a header and a footer, and says which one the page after has. Word has
// sections of the text, each with its page layout and headers.
import { equal } from '../../core/equal.ts';
import { readBorders, SIDES, type Side } from '../../core/odf/borders.ts';
import type { OdfFile } from '../../core/odf/package.ts';
import type { OdfStyles } from '../../core/odf/styles.ts';
import { boolean, defined, integer, length, round, type Attributes, type Mutable } from '../../core/odf/values.ts';
import { child, elements, serialize, xml, type XmlElement } from '../../core/package/xml.ts';
import { isParagraph, richText, type Block, type RichText } from '../../core/text/text.ts';
import type { PageVariants, SectionProps, Table, WordEmbed } from '../model.ts';
import { readNumberFormat } from './numbers.ts';

const LAYOUT = 'style:page-layout-properties', AREA = 'style:header-footer-properties';
type Kind = 'header' | 'footer';
export type Variant = keyof PageVariants;

export interface Layout {
  readonly page: Pick<SectionProps, 'width' | 'height' | 'landscape' | 'marginTop' | 'marginBottom' | 'marginLeft' | 'marginRight' | 'gutter' | 'columns' | 'borders' | 'grid' | 'rtl' | 'direction' | 'verticalAlign'>;
  readonly format?: string;
  readonly areas: Readonly<Partial<Record<Kind, Attributes>>>;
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
const READ = /^(draw:.*|fo_?:(page-(width|height)|margin(-\w+)?|border.*|padding.*)|style:(print-orientation|num-format|writing-mode|footnote-max-height|layout-grid-(mode|base-height|base-width|lines|ruby-height|snap-to-characters)|border-line-width.*)|loext:margin-gutter)$/;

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

const GRIDS: Readonly<Record<string, NonNullable<SectionProps['grid']>['type']>> = { line: 'lines', both: 'linesAndCharacters' };

const USUAL_MARGIN = 56.7;                 // where a page does not say, as LibreOffice has it: 2 cm

function readLayout(element: XmlElement | undefined): Layout {
  const properties = child(element, LAYOUT), attributes: Attributes = Object.fromEntries(Object.entries(properties?.attributes ?? {}).map(([name, value]) => [name.replace(/^fo_:/, 'fo:'), value]));
  const width = length(attributes['fo:page-width']) ?? A4.width, height = length(attributes['fo:page-height']) ?? A4.height, borders = readBorders(attributes);
  // Word counts margins up to the text, so the borders and the room inside them are part of these.
  const edge = (side: Side): number => {
    const line = borders[side], all = line && line.style !== 'none' ? line.width : 0;
    return round((length(attributes[`fo:margin-${side}`] ?? attributes['fo:margin']) ?? USUAL_MARGIN) + all + (length(attributes[`fo:padding-${side}`] ?? attributes['fo:padding']) ?? 0));
  };
  const lines = Object.fromEntries(SIDES.flatMap((side) => (borders[side] && borders[side].style !== 'none' ? [[side, borders[side]]] : [])));
  const grid = GRIDS[attributes['style:layout-grid-mode'] ?? ''], pitch = length(attributes['style:layout-grid-base-height']), ruby = length(attributes['style:layout-grid-ruby-height']) ?? 0;
  const writing = attributes['style:writing-mode'], gutter = length(attributes['loext:margin-gutter']), format = attributes['style:num-format'];
  const area = (kind: Kind): Attributes | undefined => child(child(element, `style:${kind}-style`), AREA)?.attributes;
  const kept = Object.fromEntries(Object.entries(attributes).filter(([name]) => !READ.test(name))), children = [...elements(properties)].filter(({ name }) => name !== 'style:columns');
  const looks = (['header', 'footer'] as const).flatMap((kind) => {
    const rest = Object.fromEntries(Object.entries(area(kind) ?? {}).filter(([name]) => !/^(draw:.*|fo_?:(min-height|margin-(top|bottom))|svg:height|style:dynamic-spacing)$/.test(name)));
    const inner = [...elements(child(child(element, `style:${kind}-style`), AREA))];
    return Object.keys(rest).length || inner.length ? [xml(`style:${kind}-style`, null, xml(AREA, rest, inner))] : [];
  });
  return {
    page: defined<Layout['page']>({
      width, height, landscape: attributes['style:print-orientation'] === 'landscape' || undefined, marginTop: edge('top'), marginBottom: edge('bottom'), marginLeft: edge('left'), marginRight: edge('right'),
      gutter: gutter || undefined, columns: readColumns(child(properties, 'style:columns')), borders: Object.keys(lines).length ? { ...lines, offsetFrom: 'text' } : undefined,
      grid: grid && defined({ type: grid, linePitch: pitch === undefined ? undefined : round(pitch + ruby) }), rtl: writing === 'rl-tb' || writing === 'rl' || undefined, direction: writing?.startsWith('tb') ? 'down' : undefined,
      verticalAlign: undefined,
    }),
    ...(format !== undefined && format !== '1' && { format: readNumberFormat(format)! }), areas: defined({ header: area('header'), footer: area('footer') }), usage: element?.attributes['style:page-usage'] ?? 'all',
    extra: [...(Object.keys(kept).length || children.length ? [xml(LAYOUT, kept, children)] : []), ...looks],
  };
}

const ELEMENTS: Readonly<Record<Kind, readonly (readonly [Variant, string])[]>> = {
  header: [['default', 'style:header'], ['even', 'style:header-left'], ['first', 'style:header-first'], ['first', 'loext:header-first']],
  footer: [['default', 'style:footer'], ['even', 'style:footer-left'], ['first', 'style:footer-first'], ['first', 'loext:footer-first']],
};
export const EMPTY = 'empty';             // the header of sections without one after some that have

// How high a story will be, about: Word needs to know where the text below it begins.
function heightOf({ blocks }: RichText): number {
  let height = 0;
  for (const block of blocks) {
    if (isParagraph(block)) {
      let size = block.mark?.size ?? 12, tall = 0;
      for (const { text, embed, props } of block.content) {
        if (text !== undefined) size = Math.max(size, props.size ?? 0);
        const inner = embed as WordEmbed | undefined;
        if (inner?.type === 'drawing' && !inner.anchor) tall = Math.max(tall, inner.drawing.frame?.height ?? 0);
      }
      const space = (of: unknown): number => (typeof of === 'number' ? of : 0);
      height += Math.max(size * 1.15, tall) + space(block.props.spaceBefore) + space(block.props.spaceAfter);
    } else if (block.type === 'table') {
      for (const row of (block as unknown as Table).rows) height += Math.max(row.props.height?.points ?? 0, ...row.cells.map((cell) => heightOf(cell.content)));
    }
  }
  return height;
}

const isBlank = ({ blocks }: RichText): boolean => blocks.length === 1 && isParagraph(blocks[0]) && !blocks[0].content.length;

export type StoryReader = (element: XmlElement) => RichText;

export class PageBook {
  readonly headers: Record<string, RichText> = {};
  readonly #file: OdfFile;
  readonly #styles: OdfStyles;
  readonly #story: StoryReader;
  readonly #masters = new Map<string, MasterPage>();
  readonly #elements = new Map<string, XmlElement>();
  readonly #empty = new Set<string>();     // ids of stories with nothing in them

  constructor(file: OdfFile, styles: OdfStyles, story: StoryReader) {
    this.#file = file;
    this.#styles = styles;
    this.#story = story;
    for (const element of elements(file.section('styles.xml', 'office:master-styles'), 'style:master-page')) this.#elements.set(element.attributes['style:name'] ?? '', element);
  }

  get first(): string {
    return this.#elements.has('Standard') ? 'Standard' : this.#elements.keys().next().value ?? '';
  }
  // How wide the text is on the first page
  get room(): number {
    return roomOn(this.#layoutOf(this.#elements.get(this.first)).page);
  }
  #layoutOf = (element: XmlElement | undefined): Layout => readLayout(this.#styles.named('style:page-layout', element?.attributes['style:page-layout-name']));
  has = (name: string): boolean => this.#elements.has(name);

  master(name: string): MasterPage {
    let master = this.#masters.get(name);
    if (!master) this.#masters.set(name, (master = this.#read(name, this.#elements.get(name))));
    return master;
  }

  #read(name: string, element: XmlElement = xml('style:master-page')): MasterPage {
    const stories: Record<Kind, Mutable<PageVariants>> = { header: {}, footer: {} };
    for (const kind of ['header', 'footer'] as const) {
      for (const [variant, tag] of ELEMENTS[kind]) {
        const own = child(element, tag);
        if (!own || own.attributes['style:display'] === 'false') continue;
        const id = `${name || 'page'}-${kind}${variant === 'default' ? '' : `-${variant}`}`, story = this.#story(own);
        if (variant === 'default' || !isBlank(story)) this.headers[id] = story;
        stories[kind][variant] = variant === 'default' || !isBlank(story) ? id : this.empty();
      }
    }
    const next = element.attributes['style:next-style-name'];
    return { name, ...(next && next !== name && this.#elements.has(next) && { next }), layout: this.#layoutOf(element), stories, element };
  }

  // A header that is there but empty: for sections without one after some that have.
  empty(): string {
    this.headers[EMPTY] ??= richText();
    this.#empty.add(EMPTY);
    return EMPTY;
  }

  sameLayout(a: MasterPage, b: MasterPage): boolean {
    const [one, other] = [this.#frame(a, a), this.#frame(b, b)];
    return Object.entries(one).every(([key, value]) => Math.abs(value - other[key]!) < (key.endsWith('Distance') || key === 'marginTop' || key === 'marginBottom' ? 60 : 1));
  }

  // The size of a page and where the text begins on it: below the header, which stands at the margin.
  #frame({ layout: { page, areas } }: MasterPage, { stories }: MasterPage): Pick<SectionProps, 'width' | 'height' | 'marginTop' | 'marginBottom' | 'marginLeft' | 'marginRight' | 'headerDistance' | 'footerDistance'> & Record<string, number> {
    const area = (kind: Kind, margin: number): readonly [margin: number, distance: number] => {
      const ids = Object.values(stories[kind]) as string[], attributes = areas[kind];
      if (!ids.length) return [margin, Math.min(margin, INCH / 2)];
      const own = (name: string): number | undefined => length(attributes?.[name] ?? attributes?.[name.replace('fo:', 'fo_:')]), fixed = own('svg:height');
      const gap = attributes?.['style:dynamic-spacing'] === 'true' ? 0 : own(kind === 'header' ? 'fo:margin-bottom' : 'fo:margin-top') ?? 0;
      // LibreOffice counts the room between it and the text into the least height.
      const least = own('fo:min-height') ?? 0, height = fixed !== undefined ? fixed + gap : attributes?.['style:dynamic-spacing'] === 'true' ? least : Math.max(least, Math.max(...ids.map((id) => heightOf(this.headers[id]!))) + gap);
      return [round(margin + height, 2), margin];
    };
    const [marginTop, headerDistance] = area('header', page.marginTop), [marginBottom, footerDistance] = area('footer', page.marginBottom);
    return { width: page.width, height: page.height, marginTop, marginBottom, marginLeft: page.marginLeft, marginRight: page.marginRight, headerDistance, footerDistance };
  }

  // The section that a run of pages is, which begins with this master page: a first page and those after it, or left and
  // right ones by turns.
  section(master: MasterPage): SectionProps {
    const next = master.next === undefined ? undefined : this.master(master.next), turns = next?.next === master.name;
    const [left, right] = master.layout.usage === 'left' || next?.layout.usage === 'right' ? [master, next] : [next, master];
    const main = turns ? right! : next ?? master, shown = next && !turns && !this.sameLayout(master, next) ? master : main, { page, format } = shown.layout;
    // Only one of the two may have a header.
    const extra = [...new Map([...master.layout.extra, ...main.layout.extra, ...shown.layout.extra].map((element) => [element.name, element])).values()];
    // A first page that has what the others have is nothing special: it begins on an even or odd one.
    const same = next !== undefined && !turns && (['header', 'footer'] as const).every((kind) => equal(this.#content(master.stories[kind]), this.#content(main.stories[kind])));
    const own = (same ? main : master).element.attributes, name = xml('style:master-page', { 'style:name': own['style:name'] ?? 'Standard', 'style:display-name': own['style:display-name'], ...(next && !turns && !same && { 'style:next-style-name': next.name }) });
    const variants = (kind: Kind): PageVariants | undefined => {
      const { stories } = main;
      const first = turns ? stories[kind].first : next && !same ? master.stories[kind].first ?? master.stories[kind].default ?? this.empty() : stories[kind].first ?? (this.#hasFirst(stories) ? this.empty() : undefined);
      const found = defined<PageVariants>({ default: stories[kind].default, first, even: turns ? left!.stories[kind].default ?? this.empty() : stories[kind].even });
      return Object.values(found).some((id) => !this.#empty.has(id)) ? found : undefined;
    };
    const headers = variants('header'), footers = variants('footer');
    return defined<SectionProps>({
      ...page, ...this.#frame(shown, main), columns: fitColumns(page.columns, page.width - page.marginLeft - page.marginRight), headers, footers, firstPageDiffers: next && !turns && !same || headers?.first || footers?.first ? true : undefined,
      pageNumbers: format ? { format } : undefined, extra: serialize(name) + extra.filter((element) => !(element.name === 'style:header-style' && !headers) && !(element.name === 'style:footer-style' && !footers)).map((element) => serialize(element)).join(''),
    });
  }
  #content = (variants: PageVariants): readonly (RichText | undefined)[] => [variants.default, variants.first, variants.even].map((id) => (id === undefined ? undefined : this.headers[id]));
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
  #master: MasterPage | undefined;
  #start: SectionProps['start'];
  #number: number | undefined;
  #columns: { readonly columns: SectionProps['columns']; readonly extra?: string } | undefined;
  #pending: { readonly columns: SectionProps['columns']; readonly extra?: string } | undefined | null = null; // what is to come, null: no change
  #after: string | undefined;              // a break behind the last paragraph
  #turned = false;                         // past the first page

  constructor(book: PageBook, blocks: Block[]) {
    this.#book = book;
    this.#blocks = blocks;
  }

  // Before a paragraph or table is added: ends the section if a new one begins there. What it says is left to do.
  enter(breaks: Breaks): 'page' | 'column' | undefined {
    const { masterPage, pageNumber: said } = breaks, number = said && said > 0 ? said : undefined, before = breaks.breakBefore === 'auto' ? undefined : breaks.breakBefore, kind = before ?? this.#after;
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
      const differs = !this.#turned && next !== this.#master && !turns && !this.#book.sameLayout(this.#master, next);
      if (differs || number !== undefined || this.#pending !== null || kind !== 'page') this.#end(turns ? this.#master : next, kind === 'even-page' ? 'evenPage' : kind === 'odd-page' ? 'oddPage' : 'nextPage', number);
      else {
        this.#turned = true;
        return 'page';
      }
      return undefined;
    }
    if (this.#pending !== null) this.#end(this.#turned && this.#master.next ? this.#book.master(this.#master.next) : this.#master, 'continuous', undefined);
    return kind === 'column' ? 'column' : undefined;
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
    // A section ends with a paragraph.
    if (isParagraph(last) && last.props.section === undefined) this.#blocks[this.#blocks.length - 1] = { ...last, props: { ...last.props, section } };
    else this.#blocks.push({ type: 'paragraph', props: { spaceBefore: 0, spaceAfter: 0, lineSpacing: { exactly: 1 }, section }, mark: { size: 1 }, content: [] });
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

// Sections without a header have that of the one before in Word, so they are told to have none.
export function separateHeaders(book: PageBook, props: SectionProps, before: { readonly header: Set<Variant>; readonly footer: Set<Variant> }): SectionProps {
  const result: Mutable<SectionProps> = { ...props };
  for (const [kind, key] of [['header', 'headers'], ['footer', 'footers']] as const) {
    const own: Mutable<PageVariants> = { ...props[key] };
    for (const variant of before[kind]) if (own[variant] === undefined && (variant !== 'even' || own.default || before[kind].has('default')) && (variant !== 'first' || props.firstPageDiffers)) own[variant] = variant === 'even' && own.default ? own.default : book.empty();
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

