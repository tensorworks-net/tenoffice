// Sections → page styles. A run of sections that share their pages is one master page (§16.9), which the first paragraph
// on it names; those among them with columns of their own are sections of the text. What sections do not say in Word they
// have from the one before.
import { entryOf } from '../../core/entries.ts';
import { equal } from '../../core/equal.ts';
import { SIDES, writeBorders, type Side } from '../../core/odf/borders.ts';
import { writeGround } from '../../core/odf/fills.ts';
import { parseKept, restoreElement } from '../../core/odf/kept.ts';
import { decodeName, defined, encodeName, round, toLength } from '../../core/odf/values.ts';
import { child, elements, isElement, xml, type XmlElement } from '../../core/package/xml.ts';
import type { BorderLine } from '../../core/text/properties.ts';
import { isParagraph, PAGE_BREAK, type Block, type Paragraph, type RichText } from '../../core/text/text.ts';
import type { ControlStart, HeaderRoom, PageVariants, SectionProps, WordDocument } from '../model.ts';
import { resolveParagraph } from '../resolve/index.ts';
import { writeNumberFormat } from './numbers.ts';
import type { OdtTarget } from './write-context.ts';
import { readRoom, type Kind } from './areas.ts';
import { isOnlyEnd } from './ends.ts';
import { isStandIn, STANDARD_GRID } from './pages.ts';
import { ChangeWriter } from './write-changes.ts';
import { TextWriter, writeStory, type FirstBlock } from './write-text.ts';

type Variant = keyof PageVariants;
type Stories = Readonly<Record<Kind, Partial<Record<Variant, string | undefined>>>>; // ids of headers; undefined ones are empty
interface Section { readonly props: SectionProps; readonly stories: Stories; blocks: readonly Block[] }
interface Pages { readonly like: Section; readonly parts: Section[] }

const KINDS = ['header', 'footer'] as const, VARIANTS = ['default', 'even', 'first'] as const;
const TAGS: readonly (readonly [Variant, string])[] = [['default', ''], ['even', '-left'], ['first', '-first']];
const NOTHING: RichText = { blocks: [{ type: 'paragraph', props: {}, content: [] }] };
const both = (change: (stories: Stories[Kind]) => Stories[Kind], { header, footer }: Stories): Stories => ({ header: change(header), footer: change(footer) });
const LAYOUT = 'style:page-layout-properties', AREA = 'style:header-footer-properties';
const GAP = 2.8346; // a millimeter: what LibreOffice leaves between a header and the text at least

// ---- which sections share their pages ----

function sectionsOf({ body, section, settings, headers, kept }: WordDocument): Section[] {
  const fromOdf = kept?.format === 'odf', sections: Section[] = [], known: Record<Kind, Partial<Record<Variant, string>>> = { header: {}, footer: {} };
  const add = (props: SectionProps, blocks: readonly Block[]): void => {
    const stories = { header: {}, footer: {} } as Record<Kind, Partial<Record<Variant, string | undefined>>>;
    for (const kind of KINDS) {
      Object.assign(known[kind], props[kind === 'header' ? 'headers' : 'footers']);
      const [main, even, first] = VARIANTS.map((variant) => known[kind][variant]).map((id) => (fromOdf && id !== undefined && isStandIn(id, headers) ? undefined : id));
      if (main !== undefined) stories[kind].default = main;
      if (settings.evenAndOddHeaders && even !== main && (even ?? main) !== undefined) stories[kind].even = even;
      if (props.firstPageDiffers) stories[kind].first = first;
    }
    // One that is only on some pages is empty on the others, and none at all needs no saying.
    for (const kind of KINDS) {
      const own = stories[kind], other = stories[kind === 'header' ? 'footer' : 'header'];
      if (Object.values(own).every((id) => id === undefined) && !('first' in own && Object.values(other).some((id) => id !== undefined) && own.default !== undefined)) stories[kind] = {};
    }
    sections.push({ props, stories, blocks });
  };
  let from = 0;
  for (const [i, block] of body.blocks.entries()) {
    const own = isParagraph(block) ? (block.props.section as SectionProps | undefined) : undefined;
    if (!own) continue;
    add(own, body.blocks.slice(from, i > from && isOnlyEnd(block as Paragraph) ? i : i + 1));
    from = i + 1;
  }
  add(section, body.blocks.slice(from));
  return sections;
}

const FRAME = ['width', 'height', 'landscape', 'marginTop', 'marginBottom', 'headerDistance', 'footerDistance', 'headerRoom', 'footerRoom', 'laterPages', 'gutter', 'borders', 'pageNumbers'] as const;
const samePages = (a: Section, b: Section): boolean => FRAME.every((key) => equal(key === 'pageNumbers' ? a.props.pageNumbers?.format : a.props[key], key === 'pageNumbers' ? b.props.pageNumbers?.format : b.props[key])) && equal(a.stories, b.stories);

function pagesOf(document: WordDocument, warn: (message: string) => void): Pages[] {
  const pages: Pages[] = [];
  for (const section of sectionsOf(document)) {
    const { start } = section.props, last = pages.at(-1);
    if (!last || (start !== 'continuous' && start !== 'nextColumn')) pages.push({ like: section, parts: [section] });
    else if (samePages(last.like, section)) last.parts.push(section);
    else {
      // Its pages are others from the next one on, which begins at a break if there is one.
      const at = section.blocks.findIndex((block, i) => i > 0 && isParagraph(block) && beginsPage(document, block));
      if (at < 0) {
        last.parts.push(section);
        warn('Headers, margins and paper of a section that begins in the middle of a page stay those of that page');
      } else {
        last.parts.push({ ...section, blocks: section.blocks.slice(0, at) });
        const { start: _, pageNumbers, ...props } = section.props, { start: __, ...numbers } = pageNumbers ?? {}, own: Section = { ...section, props: { ...props, ...(pageNumbers && { pageNumbers: numbers }) }, blocks: section.blocks.slice(at) };
        pages.push({ like: own, parts: [own] });
      }
    }
  }
  return pages;
}
const beginsPage = (document: WordDocument, block: Extract<Block, { type: 'paragraph' }>): boolean =>
  resolveParagraph(document, block.props).props.pageBreakBefore === true || (block.content.find(({ text }) => text !== undefined)?.text?.startsWith(PAGE_BREAK) ?? false);

// Pages are written one after the other, so a control that goes over several begins anew in each. An index does not, for it
// could not be told from another one: it ends where its first pages do.
interface OpenControl { readonly start: ControlStart; begun: boolean; written: boolean }
class Controls {
  readonly #open: OpenControl[] = [];

  within(blocks: readonly Block[]): readonly Block[] {
    if (!this.#open.length && !blocks.some(({ type }) => type === 'controlStart')) return blocks;
    const out: Block[] = [], end = (control: OpenControl | undefined): void => {
      if (control && !control.written) return;
      if (control && out.at(-1) === (control.start as Block)) out.pop(); // nothing of it is on these pages
      else {
        out.push(CONTROL_END);
        if (control) control.begun = true;
      }
    };
    for (const control of this.#open) {
      control.written = !control.begun || control.start.kind !== 'gallery';
      if (control.written) out.push(control.start as Block);
    }
    for (const block of blocks) {
      if (block.type === 'controlStart') this.#open.push({ start: block as unknown as ControlStart, begun: false, written: true });
      if (block.type === 'controlEnd') end(this.#open.pop());
      else out.push(block);
    }
    for (const control of this.#open.toReversed()) end(control);
    return out;
  }
}
const CONTROL_END = { type: 'controlEnd', block: true } as unknown as Block;

// ---- writing ----

export interface WrittenPages { readonly body: readonly XmlElement[]; readonly masters: readonly XmlElement[]; readonly grid: XmlElement | undefined }

export function writePages(document: WordDocument, target: OdtTarget, master: OdtTarget): WrittenPages {
  const masters = new MasterWriter(document, master), all = pagesOf(document, (message) => { target.out.warn(message); }), controls = new Controls();
  const body = all.flatMap(({ like, parts }, i) => {
    const { props } = like, columns = pageColumns(parts), name = masters.write({ ...like, props: { ...props, columns } as SectionProps }, usageOf(props.start)), number = props.pageNumbers?.start, room = roomOf(props);
    let first: FirstBlock | undefined = i || name !== 'Standard' || number !== undefined ? { attributes: { 'style:master-page-name': name }, paragraph: { 'style:page-number': number === undefined ? (i ? 'auto' : undefined) : String(number) } } : undefined;
    return parts.flatMap((part) => {
      const shell = shellOf(part.props), own = part.props.columns, inner = own?.widths?.[0]?.width ?? (own ? (roomOf(part.props) - (own.count - 1) * own.gap) / own.count : roomOf(part.props));
      const elements = new TextWriter({ ...target, room: inner, section: part.props }).write(controls.within(part.blocks), part.props.start === 'nextColumn' && part !== like && !first ? { paragraph: { 'fo:break-before': 'column' } } : first);
      if (elements.length) first = undefined;
      const [start, end] = [round(part.props.marginLeft - props.marginLeft, 2), round(part.props.marginRight - props.marginRight, 2)];
      return shell || !equal(own, columns) || start || end ? [writeSection(part.props, shell, { start, end }, room, elements, target)] : elements;
    });
  });
  return { body, masters: masters.elements(), grid: masters.grid() };
}

const roomOf = ({ width, marginLeft, marginRight, gutter = 0 }: SectionProps): number => Math.max(width - marginLeft - marginRight - gutter, 10);

// The section of the text that was kept, from its element on.
function shellOf({ extra = '' }: SectionProps): string | undefined {
  const at = extra.indexOf('<text:section');
  return at < 0 ? undefined : extra.slice(at);
}
// The columns are the page's, if all that are not known to be a section's are the same.
function pageColumns(parts: readonly Section[]): SectionProps['columns'] {
  const [first, ...others] = parts.filter(({ props }) => !shellOf(props));
  return first && others.every(({ props }) => equal(props.columns, first.props.columns)) ? first.props.columns : undefined;
}

export function writeColumns(columns: SectionProps['columns'], room: number): XmlElement | undefined {
  if (!columns || columns.count < 2) return undefined;
  const { count, gap, separator, widths } = columns, line = separator && xml('style:column-sep', { 'style:width': '0.5pt', 'style:color': '#000000', 'style:height': '100%', 'style:style': 'solid', 'style:vertical-align': 'top' });
  const each = widths ?? Array.from({ length: count }, () => ({ width: (room - (count - 1) * gap) / count, gap }));
  // Each has half of the gap on its sides, and that counts for its share.
  const own = each.slice(0, count).map(({ width, gap: after }, i) => ({ start: i ? each[i - 1]!.gap / 2 : 0, end: i < count - 1 ? after / 2 : 0, width }));
  return xml('style:columns', { 'fo:column-count': count, 'fo:column-gap': toLength(gap) }, line,
    own.map(({ start, end, width }) => xml('style:column', { 'style:rel-width': `${Math.max(1, Math.round((start + end + width) * 20))}*`, 'fo:start-indent': toLength(round(start, 2)), 'fo:end-indent': toLength(round(end, 2)) })));
}

function writeSection({ columns }: SectionProps, shell: string | undefined, { start, end }: { readonly start: number; readonly end: number }, room: number, content: readonly XmlElement[], { book, shared }: OdtTarget): XmlElement {
  const [kept, ...styles] = parseKept(shell ?? ''), properties = child(styles.find(({ attributes }) => attributes['style:name'] === kept?.attributes['text:style-name']), 'style:section-properties');
  const own = xml('style:section-properties', { ...(!shell && { 'text:dont-balance-text-columns': 'false', 'style:editable': 'false' }), ...properties?.attributes, ...(start && { 'fo:margin-left': toLength(start) }), ...(end && { 'fo:margin-right': toLength(end) }) },
    writeColumns(columns, room - start - end) ?? xml('style:columns', { 'fo:column-count': 1, 'fo:column-gap': '0pt' }), [...elements(properties)].filter(({ name }) => name !== 'style:columns'));
  const element = shell ? restoreElement(shell, book) : undefined;
  return xml('text:section', { ...element?.attributes, 'text:style-name': book.style('section', [own]), 'text:name': shared.uniqueName('section', kept?.attributes['text:name'] ?? 'Section') }, element?.children, content.length ? content : xml('text:p'));
}

type Usage = 'left' | 'right';
const usageOf = (start: SectionProps['start']): Usage | undefined => (start === 'evenPage' ? 'left' : start === 'oddPage' ? 'right' : undefined);

// `guessed`: it was only named as what comes after another. What it is like, a section that begins with it says later.
interface Master { readonly name: string; readonly shown: string | undefined; readonly content: readonly XmlElement[]; layout: (name: string) => XmlElement; next: string | undefined; guessed: boolean }

class MasterWriter {
  readonly #document: WordDocument;
  readonly #target: OdtTarget;
  readonly #masters: Master[] = [];
  readonly #grids = new Set<string>();
  readonly #stories = new Map<string, XmlElement>(); // what is written: a thousand sections can have the same header

  constructor(document: WordDocument, target: OdtTarget) {
    this.#document = document;
    this.#target = target;
  }

  // The name of the page style that a section begins with. The first page may have to be a left or right one: if those after
  // it are not of another style anyway, that takes one more, which has the same look.
  write({ props, stories }: Pick<Section, 'props' | 'stories'>, usage: Usage | undefined): string {
    const kept = parseKept(props.extra ?? ''), { 'style:name': name, 'style:display-name': shown, 'style:next-style-name': next } = kept.find((element) => element.name === 'style:master-page')?.attributes ?? {}, base = name ?? (this.#masters.length ? 'Page_20_Style' : 'Standard');
    const { laterPages, ...first } = props, { extra, ...margins } = laterPages ?? {};
    const later = { props: { ...first, ...margins }, kept: extra === undefined ? kept : [...kept.filter((element) => element.name === 'style:master-page'), ...parseKept(extra)] };
    const add = (wanted: string, of: Stories, more: Partial<Pick<Master, 'shown' | 'next' | 'guessed'>> = {}, side?: Usage, usual = of, { props, kept: known } = { props: first, kept }): string =>
      this.#add({ name: wanted, shown: undefined, next: undefined, guessed: false, ...more, content: this.#storiesOf(of, props), layout: (own) => this.#layout(own, props, known, of, usual, side) });
    // One page style and another for the pages after, if the file had it like that.
    if (next && props.firstPageDiffers && (laterPages || KINDS.some((kind) => 'first' in stories[kind]))) {
      const others = both(({ first: _, ...rest }) => rest, stories), ones = both((of) => (of.first === undefined ? {} : { default: of.first }), stories);
      return add(base, ones, { shown, next: add(next, others, { guessed: true }, undefined, others, later) }, usage, laterPages ? ones : others);
    }
    const main = add(base, stories, { shown, next: next === base ? undefined : next });
    return usage ? add(encodeName(`${decodeName(main)} ${usage}`), stories, { next: main }, usage) : main;
  }

  #storiesOf(stories: Stories, section: SectionProps): XmlElement[] {
    return KINDS.flatMap((kind) => {
      const own = stories[kind];
      if (!Object.keys(own).length) return [];
      return TAGS.flatMap(([variant, tag]) => {
        if (!(variant in own) && variant !== 'default') return [];
        const key = JSON.stringify([kind, tag, own[variant], section]), known = this.#stories.get(key);
        if (known) return [known];
        const changes = new ChangeWriter(() => `ct${this.#target.shared.count('change')}`); // each has a list of its own
        const story = writeStory(entryOf(this.#document.headers, own[variant] ?? '') ?? NOTHING, { ...this.#target, room: roomOf(section), section, changes, numbering: this.#target.numbering.another() });
        const list = changes.element(), element = xml(`style:${kind}${tag}`, null, list, story);
        if (!list) this.#stories.set(key, element);
        return [element];
      });
    });
  }

  #add(master: Master): string {
    const alike = this.#masters.filter(({ name, content }) => name === master.name && equal(content, master.content)), same = ({ layout, next }: Master): boolean => equal(layout(''), master.layout('')) && (next === undefined || master.next === undefined || next === master.next);
    const known = alike.find(same) ?? (master.guessed ? alike[0] : alike.find(({ guessed }) => guessed));
    if (known) {
      if (!master.guessed) Object.assign(known, { layout: master.layout, next: master.next ?? known.next, guessed: false });
      return known.name;
    }
    let { name } = master;
    for (let i = 2; this.#masters.some((other) => other.name === name); i++) name = encodeName(`${decodeName(master.name)} ${i}`);
    this.#masters.push({ ...master, name });
    return name;
  }

  // All of them, once it is known which there are.
  elements(): XmlElement[] {
    return this.#masters.map(({ name, shown = decodeName(name), layout, next, content }) => xml('style:master-page', {
      'style:name': name, 'style:display-name': shown === name ? undefined : shown, 'style:page-layout-name': this.#target.book.add('pm', layout), 'style:next-style-name': this.#masters.some((other) => other.name === next) ? next : undefined,
    }, content));
  }

  // Which kind the grids are of, which is said for all pages: that of Word, unless the file had LibreOffice's own.
  grid(): XmlElement | undefined {
    return this.#grids.size ? xml('style:default-page-layout', null, xml(LAYOUT, { [STANDARD_GRID]: `${!this.#grids.has('false')}` })) : undefined;
  }

  // `usual`: what most pages of the section have. If a first one has no header, its text begins where theirs stands.
  #layout(name: string, props: SectionProps, kept: readonly XmlElement[], stories: Stories, usual: Stories, usage: Usage | undefined): XmlElement {
    const { width, height, landscape, marginTop, marginBottom, marginLeft, marginRight, headerDistance, footerDistance, headerRoom, footerRoom, gutter, gutterSide, borders, pageNumbers, grid, rtl, direction } = props, { out } = this.#target, { background, backgroundFill, settings } = this.#document;
    const own = kept.find((element) => element.name === LAYOUT), attributes: Record<string, string | undefined> = { ...own?.attributes }, children: XmlElement[] = own?.children.filter(isElement) ?? [];
    const edges = { top: Object.keys({ ...stories.header, ...usual.header }).length ? headerDistance : Math.abs(marginTop), bottom: Object.keys({ ...stories.footer, ...usual.footer }).length ? footerDistance : Math.abs(marginBottom), left: marginLeft, right: marginRight };
    edges[settings.gutterAtTop && !settings.mirrorMargins ? 'top' : gutterSide === 'right' || (rtl && !settings.mirrorMargins) ? 'right' : 'left'] += gutter ?? 0; // part of a margin here
    if (grid?.type) this.#grids.add(attributes[STANDARD_GRID] ?? 'true');
    const lines: Partial<Record<Side, BorderLine>> = {};
    for (const side of SIDES) {
      const line = borders?.[side], edge = edges[side];
      // The room is between the line and the text, or between the line and the edge of the page.
      const thick = line && line.style !== 'none' ? line.width : 0, padding = !thick ? 0 : Math.max(0, borders?.offsetFrom === 'page' ? edge - (line!.space ?? 0) - thick : Math.min(line!.space ?? 0, edge - thick));
      attributes[`fo:margin-${side}`] = toLength(Math.max(0, edge - padding - thick));
      if (line && thick) lines[side] = { ...line, space: padding };
    }
    if (Object.keys(lines).length) writeBorders(lines, attributes, out.rgb.bind(out), (element) => children.push(element));
    const ground = props.background ?? { fill: (settings.showBackground && (backgroundFill ?? (background && !('auto' in background) ? { type: 'solid', color: background } : undefined))) || { type: 'none' } };
    writeGround(ground.fill, attributes, out, children, { width, height });
    if (ground.withinMargins) out.warn('Backgrounds of pages go to the edges of the paper, and no longer only to the margins');
    if (!own && !kept.length && !children.some((node) => node.name === 'style:footnote-sep')) children.push(FOOTNOTE_LINE);
    const properties = xml(LAYOUT, {
      ...attributes, 'fo:page-width': toLength(width), 'fo:page-height': toLength(height), 'style:print-orientation': landscape ? 'landscape' : 'portrait', 'style:num-format': writeNumberFormat(pageNumbers?.format), 'loext:margin-gutter': gutter ? toLength(gutter) : undefined,
      'style:writing-mode': direction === 'down' ? 'tb-rl' : rtl ? 'rl-tb' : attributes['style:writing-mode'], ...(grid?.type && { 'style:layout-grid-mode': grid.type === 'lines' ? 'line' : 'both', 'style:layout-grid-lines': grid.lines === undefined ? undefined : `${grid.lines}`,
        'style:layout-grid-base-height': grid.linePitch ? toLength(grid.linePitch - Math.abs(grid.ruby ?? 0)) : undefined, 'style:layout-grid-ruby-height': toLength(Math.abs(grid.ruby ?? 0)),
        'style:layout-grid-ruby-below': grid.ruby && grid.ruby < 0 ? 'true' : undefined }),
    }, children.filter((node) => node.name === 'style:background-image'), writeColumns(props.columns, roomOf(props)), children.filter((node) => node.name !== 'style:background-image'));
    const area = (kind: Kind, margin: number, distance: number, own: HeaderRoom | undefined): XmlElement => {
      const look = child(kept.find((element) => element.name === `style:${kind}-style`), AREA), room = Math.max(round(Math.abs(margin) - distance), 0), toText = kind === 'header' ? 'fo:margin-bottom' : 'fo:margin-top';
      if (!Object.keys(stories[kind]).length) return xml(`style:${kind}-style`);
      const { fill, ...space } = own ?? {}, fillIn: Record<string, string | undefined> = {}, inside: XmlElement[] = [];
      writeGround(fill, fillIn, out, inside);
      if (own && look && equal(readRoom(kind, look.attributes), space)) return xml(`style:${kind}-style`, null, { ...look, attributes: { ...look.attributes, ...defined(fillIn) }, children: [...inside, ...look.children] }); // as it was
      return xml(`style:${kind}-style`, null, xml(AREA, { ...look?.attributes, ...(own ? { [own.exact ? 'svg:height' : 'fo:min-height']: toLength(own.least), [toText]: toLength(own.gap) } : margin < 0 ? { 'svg:height': toLength(room), [toText]: '0pt' }
        : { 'fo:min-height': toLength(room), [toText]: toLength(Math.max(0, room - GAP)), 'style:dynamic-spacing': 'true' }), ...fillIn }, inside, look?.children));
    };
    return xml('style:page-layout', { 'style:name': name, 'style:page-usage': usage ?? (settings.mirrorMargins ? 'mirrored' : undefined) }, properties, area('header', marginTop, headerDistance, headerRoom), area('footer', marginBottom, footerDistance, footerRoom));
  }
}

const FOOTNOTE_LINE = xml('style:footnote-sep', { 'style:width': '0.5pt', 'style:distance-before-sep': '2.8346pt', 'style:distance-after-sep': '2.8346pt', 'style:line-style': 'solid', 'style:adjustment': 'left', 'style:rel-width': '30%', 'style:color': '#000000' });
