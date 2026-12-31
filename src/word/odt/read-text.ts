// The text of an OpenDocument file: paragraphs, headings, lists around them, tables, sections and indexes (§5).
import { entryOf } from '../../core/entries.ts';
import { append } from '../../core/lists.ts';
import { DRAWINGS, framePadding, holdsText } from '../../core/odf/shapes.ts';
import type { OdfInput, ShapeText } from '../../core/odf/context.ts';
import { InlineReader } from '../../core/odf/inline.ts';
import { keepElement } from '../../core/odf/kept.ts';
import { frameGraphicOf, graphicOf, isTextFrame, readBody } from '../../core/odf/look.ts';
import type { OdfStyle } from '../../core/odf/styles.ts';
import { renameTables } from '../../core/odf/tables.ts';
import { characterReader } from '../../core/odf/text.ts';
import { boolean, defined, integer, length, round, type Mutable } from '../../core/odf/values.ts';
import { readCharacter } from '../../core/odf/character.ts';
import { child, elements, isElement, type XmlElement } from '../../core/package/xml.ts';
import { mergeCharacter } from '../resolve/merge.ts';
import type { CharacterProps, ParagraphProps } from '../../core/text/properties.ts';
import { COLUMN_BREAK, isEmpty, isParagraph, paragraph, type Block, type Embed, type Inline, type RichText } from '../../core/text/text.ts';
import type { AnchorPosition, CellMargins, ControlStart, FieldStart, InlineDrawing, Table, TableProps } from '../model.ts';
import type { Area } from './anchors.ts';
import { ChangeReader } from './changes.ts';
import { withDropCap } from './drop-caps.ts';
import { END as LAST } from './ends.ts';
import { placeEquations, readInline } from './read-inline.ts';
import { isHidden, type OdtInput } from './context.ts';
import { fitColumns, readColumns } from './columns.ts';
import type { PageFlow } from './pages.ts';
import { OUTLINE, USUAL_LIST, type ListRun } from './lists.ts';
import { readTable } from './read-table.ts';
import { markScripts } from '../scripts.ts';
import type { ParagraphLook } from './styles.ts';

// The list a paragraph is in. All levels of a list share the `run`, for a number set by hand changes it for what follows.
interface ListPlace { readonly style: XmlElement; readonly run: ListRun; readonly level: number; numbered: boolean }

const END: Embed = { type: 'fieldEnd' }, CONTROL_END = { type: 'controlEnd', block: true } as const;
const COLUMNS: ReadonlySet<string> = new Set(['style:columns']);
const MOST_NESTED = 100;

export class TextReader {
  readonly blocks: Block[] = [];
  readonly input: OdtInput;
  readonly closing: Inline[] = [];         // marks for the end of the paragraph that is being read
  readonly #flow: PageFlow | undefined;
  readonly #base: CharacterProps | undefined;
  readonly #inShape: boolean;              // where no style holds
  readonly area: Area | undefined;         // that a header or footer has on the page
  readonly #room: number | undefined;      // how wide the text is, if that is not the page's
  readonly #inline: InlineReader;
  readonly #changes: ChangeReader;
  #prefix: Inline[] = [];                  // marks for the start of the next paragraph
  #look: ParagraphLook | undefined;        // of the paragraph that is being read
  #character: CharacterProps = {};         // what the last paragraph says for all of its text
  #floats = false;                         // a table may stand before the paragraph that is being read
  #startsSection = false;
  #hidden = 0;
  #depth = 0;

  // `base` is formatting that all of the text has from around it: that of a shape.
  constructor(input: OdtInput, options: { readonly flow?: (blocks: Block[]) => PageFlow; readonly base?: CharacterProps | undefined; readonly inShape?: boolean; readonly room?: number; readonly area?: Area } = {}) {
    this.input = input;
    this.#flow = options.flow?.(this.blocks);
    this.#base = options.base;
    this.#inShape = options.inShape ?? false;
    this.area = options.area;
    this.#room = options.room;
    this.#changes = new ChangeReader(input.shared.changes, (content) => { const reader = new TextReader(input); return { ...reader.read(content), character: reader.#character }; });
    this.#inline = new InlineReader({
      span: (name, props) => input.look.span(name, props, this.#look?.below ?? {}),
      eastAsian: (props) => input.look.eastAsian(props),
      element: (element, props, reader) => readInline(element, props, reader, this),
    });
  }

  // What drawings are placed in the paragraph by. In the first one of a section the space above it never counts.
  get countsFrom(): AnchorPosition['above'] {
    return this.#startsSection ? undefined : this.input.shared.countsFrom;
  }

  read(parent: XmlElement): RichText {
    this.#blocks(parent, undefined);
    return this.finish();
  }

  // A text ends with a paragraph, behind which only controls may end.
  finish(): RichText {
    const last = this.blocks.findLastIndex(({ type }) => type !== 'controlEnd');
    if (this.#prefix.length || !isParagraph(this.blocks[last])) this.blocks.splice(last + 1, 0, last >= 0 && !this.#prefix.length && !this.#hidden ? LAST : paragraph(this.#prefix, {}, this.#hidden ? { hidden: true } : undefined));
    this.#prefix = [];
    return { blocks: this.blocks };
  }

  // ---- blocks ----

  #blocks(parent: XmlElement, list: ListPlace | undefined): void {
    if (this.#depth > MOST_NESTED) return;
    this.#depth++;
    for (const element of elements(parent)) this.#block(element, list);
    this.#depth--;
  }

  #block(element: XmlElement, list: ListPlace | undefined): void {
    const { name, attributes } = element;
    if (name === 'text:p' || name === 'text:h') this.#paragraph(element, list);
    else if (name === 'text:list') this.#list(element, list);
    else if (name === 'table:table') this.#table(element);
    else if (name === 'loext:table') this.#table(renameTables(element, 'table'));
    else if (name === 'text:section') this.#section(element, list);
    else if (Object.hasOwn(INDEXES, name)) this.#index(element);
    else if (name === 'text:index-title') this.#blocks(element, list);
    else if (name === 'text:numbered-paragraph') this.#numbered(element);
    else if (name === 'text:change') append(this.blocks, this.#changes.between(attributes['text:change-id'] ?? ''));
    else if (name === 'text:change-start' || name === 'text:change-end') this.#changes.mark(name === 'text:change-start' ? 'start' : 'end', attributes['text:change-id'] ?? '');
    else if (DRAWINGS.has(name)) this.#onPage(element);
  }

  #paragraph(element: XmlElement, list: ListPlace | undefined): void {
    const { attributes } = element, { look: styles } = this.input, name = attributes['text:style-name'] ?? attributes['text:cond-style-name'], look = this.#inShape ? styles.inShape(name, this.#base) : styles.look(name);
    const props: Mutable<ParagraphProps> = { ...(look.style !== undefined && { style: look.style }), ...look.props }, before = this.#flow?.enter(look, this.#hidden > 0), outer = this.#look;
    if (before === 'page') props.pageBreakBefore = true;
    this.#number(element, look, list, props);
    let character: CharacterProps = this.#inShape ? look.character : { ...mergeCharacter(this.#base ?? {}, look.character) };
    if (this.#hidden) character = { ...character, hidden: true };
    this.#look = look;
    this.#character = character;
    this.#floats = !this.#inShape && !props.pageBreakBefore;
    styles.begin(character, look);
    const prefix = this.#prefix;
    this.#prefix = [];
    this.#inline.take();
    this.#inline.read(element, character);
    let content = placeEquations(this.#inline.take(), look.paragraph['fo:text-align']);
    if (this.closing.length) append(content, this.closing.splice(0));
    if (before === 'column') content.unshift({ text: COLUMN_BREAK, props: {} });
    if (prefix.length) content = [...prefix, ...content];
    const mark = this.#markOf(element, look, character, content.length > 0, Boolean(list || element.name === 'text:h' || styles.listOf(look.style)));
    this.#look = outer;
    this.#startsSection = false;
    const way = look.paragraph['style:writing-mode'], runsLeft = way && way !== 'page' ? way.startsWith('rl') : this.input.shared.runsLeft();
    const blocks = this.#changes.apply(paragraph(markScripts(content, runsLeft ? 'rtl' : 'ltr'), props, mark), character);
    append(this.blocks, look.dropCap && blocks.length === 1 ? withDropCap(blocks[0]!, look, styles) : blocks);
  }

  // How the end of a paragraph is formatted. Numbers go by that if the settings say so. Else they are as the paragraph is,
  // or as a single span around all of it, which LibreOffice takes for the end's too.
  #markOf(element: XmlElement, { below }: ParagraphLook, character: CharacterProps, isFilled: boolean, inList: boolean): CharacterProps {
    const { look: styles, shared: { marksNumbers } } = this.input, marker = element.attributes['loext:marker-style-name'], isNumbered = inList && !this.#inShape;
    if (marker && (marksNumbers || !isFilled || !isNumbered)) return styles.span(marker, character, below);
    if (!isFilled) return styles.span([...elements(element, 'text:span')][0]?.attributes['text:style-name'], character, below);
    if (marker || !isNumbered) return character;
    const [whole, ...more] = element.children.filter((node) => typeof node === 'string' || (isElement(node) && !/^text:(bookmark|soft-page-break)/.test(node.name)));
    const own = !more.length && isElement(whole) && whole.name === 'text:span' && !child(whole, 'text:span') ? styles.ownOf(whole.attributes['text:style-name'] ?? '') : {};
    return mergeCharacter(character, own);
  }

  // Where it stands in lists, and what is different from what its style says about that.
  #number(element: XmlElement, look: ParagraphLook, list: ListPlace | undefined, props: Mutable<ParagraphProps>): void {
    const { attributes } = element, { look: styles, shared: { lists } } = this.input, isHeading = element.name === 'text:h', said = styles.listOf(look.style);
    const level = Math.min(Math.max((integer(attributes['text:outline-level']) ?? 1) - 1, 0), 9), isTitled = isHeading && attributes['text:is-list-header'] !== 'true';
    if (isHeading && level < 9 && look.outline !== level) props.outlineLevel = level;
    else if (!isHeading && look.outline !== undefined) props.outlineLevel = 9; // it looks like a heading and is none
    if (list?.numbered) {
      list.numbered = false;
      const { run, level: at } = list, id = lists.use(run, at);
      if (said?.id !== id || said.level !== at) props.list = { id, level: at };
      if (lists.isAdded(id)) this.#indents(id, at, look, props);
      else if (look.room && look.hard['fo:margin-left'] === undefined) props.indentStart = round((lists.level(id, at)?.paragraph?.indentStart ?? 0) + look.room);
      return;
    }
    if (list) {
      // The other paragraphs of an item stand below its text.
      if (said) props.list = null;
      const { paragraph: own } = lists.level(list.run.definition, list.level) ?? {}, added = lists.isAdded(list.run.definition) ? length(look.paragraph['fo:margin-left']) ?? 0 : 0;
      if (look.hard['fo:margin-left'] === undefined || added) props.indentStart = round((own?.indentStart ?? 0) + added + (look.room ?? 0));
      if (look.hard['fo:text-indent'] === undefined) props.indentFirst = 0;
      return;
    }
    if (!isTitled) {
      if (said) props.list = null;
      return;
    }
    if (attributes['text:restart-numbering'] === 'true' && lists.level(OUTLINE, level)) props.list = { id: lists.startAt({ definition: OUTLINE }, level, integer(attributes['text:start-value']) ?? 1), level };
    else if (said?.id === OUTLINE ? said.level !== level : said === undefined && look.listStyle === undefined && lists.level(OUTLINE, level)?.text) props.list = { id: OUTLINE, level };
    const at = props.list ?? said;
    if (at && lists.isAdded(at.id)) this.#indents(at.id, at.level, look, props);
  }

  // Lists of older files add their indents to those of the paragraph.
  #indents(id: string, level: number, { paragraph: own, room = 0 }: ParagraphLook, props: Mutable<ParagraphProps>): void {
    const margin = length(own['fo:margin-left']) ?? 0, first = length(own['fo:text-indent']) ?? 0, { paragraph: ours } = this.input.shared.lists.level(id, level) ?? {};
    delete props.indentStart;
    delete props.indentFirst;
    if (margin || room) props.indentStart = round((ours?.indentStart ?? 0) + margin + room);
    if (first) props.indentFirst = round((ours?.indentFirst ?? 0) + first);
  }

  // ---- lists ----

  #list(element: XmlElement, outer: ListPlace | undefined): void {
    const { styles, shared: { lists } } = this.input, name = element.attributes['text:style-name'], level = Math.min(outer ? outer.level + 1 : 0, 9);
    const style = (name === OUTLINE ? styles.default('text:outline-style') : styles.named('text:list-style', name)) ?? outer?.style ?? this.#styleWithin(element) ?? USUAL_LIST, definition = lists.define(style)!;
    this.#items(element, { style, level, numbered: false, run: outer?.run.definition === definition ? outer.run : name === OUTLINE ? { definition, list: OUTLINE } : lists.open(definition, element) });
  }

  #items(list: XmlElement, place: ListPlace): void {
    const { styles, shared: { lists } } = this.input;
    for (const item of elements(list)) {
      if (item.name !== 'text:list-item' && item.name !== 'text:list-header') continue;
      const start = integer(item.attributes['text:start-value']), own = lists.define(styles.named('text:list-style', item.attributes['text:style-override']));
      const run = own === undefined ? place.run : lists.continue(own);
      // LibreOffice pays no heed to one that has no text of its own.
      if (start !== undefined && [...elements(item)][0]?.name !== 'text:list') lists.startAt(run, place.level, start);
      this.#blocks(item, { ...place, run, numbered: item.name === 'text:list-item' });
    }
  }

  // The list style of a list that names none is that of the first paragraph in it.
  #styleWithin(element: XmlElement, depth = 0): XmlElement | undefined {
    for (const inner of elements(element)) {
      if (inner.name === 'text:p' || inner.name === 'text:h') return this.input.styles.named('text:list-style', this.input.styles.chain(this.input.styles.find('paragraph', inner.attributes['text:style-name'])).map(({ element: own }) => own.attributes['style:list-style-name']).findLast(Boolean));
      const found = depth < 20 ? this.#styleWithin(inner, depth + 1) : undefined;
      if (found) return found;
    }
    return undefined;
  }

  #numbered(element: XmlElement): void {
    const { attributes } = element, { styles, shared: { lists } } = this.input, style = styles.named('text:list-style', attributes['text:style-name']) ?? USUAL_LIST, definition = lists.define(style)!, start = integer(attributes['text:start-value']);
    const level = Math.min(Math.max((integer(attributes['text:level']) ?? 1) - 1, 0), 9);
    const run = lists.continue(definition);
    if (start !== undefined) lists.startAt(run, level, start);
    this.#blocks(element, { style, level, numbered: true, run });
  }

  // ---- tables ----

  #table(element: XmlElement): void {
    const { styles } = this.input, style = styles.find('table', element.attributes['table:style-name']), attributes = styles.attributes(style, 'style:table-properties'), masterPage = style?.element.attributes['style:master-page-name'];
    const number = integer(attributes['style:page-number']);
    const before = this.#flow?.enter(defined({ masterPage: masterPage || undefined, pageNumber: number, breakBefore: attributes['fo:break-before'], breakAfter: attributes['fo:break-after'] }), this.#hidden > 0);
    append(this.blocks, this.#prefix.flatMap(({ embed }) => (embed ? [{ ...embed, block: true } as const] : [])));
    this.#prefix = [];
    this.#startsSection = false;
    const table = readTable(element, this.input, (cell, width) => this.nested(undefined, width).read(cell), before === 'page', this.#flow?.room ?? this.#room ?? this.input.shared.room());
    if (table.rows.length) this.blocks.push(this.#hidden ? { ...table, rows: table.rows.map((row) => ({ ...row, props: { ...row.props, hidden: true } })) } : table);
  }

  nested(base = this.#base, room?: number): TextReader {
    const reader = new TextReader(this.input, { base, inShape: this.#inShape, ...(room && { room }) });
    reader.#hidden = this.#hidden;
    reader.#depth = this.#depth + 1;
    return reader;
  }

  // ---- sections ----

  // One with columns is a section in Word too. Others are a content control around their paragraphs.
  #section(element: XmlElement, list: ListPlace | undefined): void {
    const { styles } = this.input, { attributes } = element, style = styles.find('section', attributes['text:style-name']), columns = readColumns(child(child(style?.element, 'style:section-properties'), 'style:columns'));
    const hidden = isHidden(attributes), shell = keepElement({ ...element, children: [...elements(element, 'text:section-source')] }, styles, COLUMNS);
    if (hidden) this.#hidden++;
    this.#startsSection = true;
    if (columns && this.#flow && !list && !hidden) {
      const outer = this.#flow.current;
      this.#flow.columns(columns, shell);
      this.#blocks(element, list);
      this.#flow.columns(outer);
    } else {
      this.blocks.push(defined<ControlStart>({
        type: 'controlStart', block: true, kind: 'richText', alias: attributes['text:name'], lock: attributes['text:protected'] === 'true' ? 'content' : undefined,
        columns: columns && fitColumns(columns, this.#room ?? this.input.shared.room()), extra: shell,
      }) as ControlStart & { readonly block: true });
      this.#blocks(element, list);
      if (this.blocks.at(-1)?.type === 'controlStart') this.blocks.push(paragraph());
      this.blocks.push(CONTROL_END);
    }
    this.#startsSection = false;
    if (hidden) this.#hidden--;
  }

  // An index is a field that goes over its paragraphs, below a title that is not part of it.
  #index(element: XmlElement): void {
    const source = [...elements(element)].find(({ name }) => name.endsWith('-source')), body = child(element, 'text:index-body');
    this.blocks.push({ type: 'controlStart', block: true, kind: 'gallery', ...(element.attributes['text:name'] && { alias: element.attributes['text:name'] }) } as ControlStart & { readonly block: true });
    const start: FieldStart = { type: 'fieldStart', instruction: ` ${entryOf(INDEXES, element.name)!(source)} `, extra: keepElement({ ...element, children: source ? [source] : [] }, this.input.styles) };
    let begun = false;
    for (const inner of elements(body)) {
      if (!begun && inner.name !== 'text:index-title') {
        begun = true;
        this.#prefix.push({ embed: start, props: {} });
      }
      this.#block(inner, undefined);
    }
    // A title alone has no line below it. The marks still need a paragraph to hold the updatable field.
    if (!begun) this.blocks.push(paragraph([{ embed: start, props: {} }, { embed: END, props: {} }], {}, { hidden: true }));
    else if (!this.append(END)) this.blocks.push(paragraph([...this.#takePrefix(), { embed: END, props: {} }]));
    this.blocks.push(CONTROL_END);
  }
  #takePrefix(): Inline[] {
    const prefix = this.#prefix;
    this.#prefix = [];
    return prefix;
  }

  // Puts a mark at the end of the last paragraph, if that is the last thing there is.
  append(embed: Embed): boolean {
    const last = this.blocks.at(-1);
    if (!isParagraph(last) || this.#prefix.length) return false;
    this.blocks[this.blocks.length - 1] = { ...last, content: [...last.content, { embed, props: {} }] };
    return true;
  }

  // ---- drawings ----

  // What is anchored to a page stands before the text. It goes with the first paragraph, or the first after a break.
  #onPage(element: XmlElement): void {
    const content: Inline[] = [], reader = new InlineReader({ span: (_, props) => props, element: () => true });
    readInline(element, {}, reader, this);
    append(content, reader.take());
    const page = integer(element.attributes['text:anchor-page-number'] ?? child(element, 'draw:frame')?.attributes['text:anchor-page-number']) ?? 1;
    if (this.#flow) for (const { embed } of content) if (embed) this.input.shared.onPages.push({ page, embed });
    if (!this.#flow) append(this.#prefix, content);
  }

  // A box that goes on on the next page with nothing but a table in it is a table that floats, which stands before the
  // paragraph. Returns whether it is one.
  float({ drawing, anchor, margin }: InlineDrawing): boolean {
    if (!this.#floats || drawing.type !== 'shape' || !drawing.textBox || !drawing.frame || !anchor || anchor.wrap !== 'square' || [drawing.fill, drawing.line?.fill].some((fill) => fill && fill.type !== 'none')) return false;
    const [table, last, ...others] = drawing.text?.blocks ?? [];
    if (table?.type !== 'table' || last !== LAST || others.length) return false;
    const { props } = table as Table, { indent, width, ...rest } = props, { x, y, overlap, width: share } = anchor, { width: whole } = drawing.frame, part = typeof width === 'object' ? width.percent : undefined;
    const said = part === undefined ? width : share?.relativeTo === 'margin' ? { percent: round(share.percent * part, 4) } : round(whole * part), { top, right, bottom, left } = margin ?? {};
    const floating = defined<NonNullable<TableProps['floating']>>({ x: indent && !x.align ? { ...x, offset: round((x.offset ?? 0) + indent) } : x, y, margin: margin && defined<CellMargins>({ top, bottom, start: left, end: right }), overlap });
    this.blocks.push({ ...table, props: { ...rest, ...(said !== undefined && { width: said }), floating } } as Table);
    return true;
  }

  // The text in a shape or a frame, for core/odf.
  shapeText = (element: XmlElement, style: OdfStyle | undefined, input: OdfInput, width = 0): ShapeText => {
    const isBox = element.name === 'draw:text-box', graphic = isTextFrame(element, input) ? frameGraphicOf(style, input) : graphicOf(style, input), columns = input.styles.properties(style, 'style:graphic-properties').flatMap((layer) => [...elements(layer, 'style:columns')]).at(-1);
    const { extra: _, ...own } = isBox ? {} as CharacterProps : readCharacter(input.styles.merged(style, 'style:text-properties'), characterReader(input, undefined, false));
    const base = isBox || holdsText(element, style, input.styles) || isEmpty(own) ? undefined : own, body = readBody(graphic, input.styles.attributes(style, 'style:paragraph-properties'), columns);
    const inset = isBox && framePadding(graphic) === undefined ? { insetTop: 0, insetRight: 0, insetBottom: 0, insetLeft: 0 } : {};
    const chain = input.styles.chain(style), inFrame = isBox ? !chain.length || chain.some(({ automatic }) => !automatic) : holdsText(element, style, input.styles);
    const said = { ...inset, ...body }, count = body.columns ?? 1;
    const room = (width - (said.insetLeft ?? 0) - (said.insetRight ?? 0) - (count - 1) * (body.columnGap ?? 0)) / count;
    return { text: new TextReader(this.input, { base, inShape: !inFrame, ...(room > 0 && { room }) }).read(element), body: said };
  };
}

// ---- indexes ----

const switches = (source: XmlElement | undefined): string => {
  const { attributes = {} } = source ?? {}, depth = Math.min(integer(attributes['text:outline-level']) ?? 9, 9), own: string[] = [];
  if (boolean(attributes['text:use-outline-level']) ?? true) own.push(`\\o "1-${depth}"`);
  if (attributes['text:use-index-source-styles'] === 'true') {
    const styles = [...elements(source, 'text:index-source-styles')].flatMap((level) => [...elements(level, 'text:index-source-style')].map(({ attributes: style }) => `${style['text:style-name'] ?? ''},${level.attributes['text:outline-level'] ?? 1}`));
    if (styles.length) own.push(`\\t "${styles.join(',')}"`);
  }
  if (boolean(attributes['text:use-index-marks']) ?? true) own.push('\\f');
  for (const template of elements(source, 'text:table-of-content-entry-template')) if (child(template, 'text:index-entry-link-start')) return [...own, '\\h'].join(' ');
  return own.join(' ');
};
const caption = (source: XmlElement | undefined): string => `TOC \\h \\c "${source?.attributes['text:caption-sequence-name'] ?? 'Figure'}"`;
const INDEXES: Readonly<Record<string, (source: XmlElement | undefined) => string>> = {
  'text:table-of-content': (source) => `TOC ${switches(source)}`, 'text:illustration-index': caption, 'text:table-index': caption, 'text:object-index': () => 'TOC \\h \\f O', 'text:user-index': () => 'TOC \\h \\f U',
  'text:alphabetical-index': () => 'INDEX', 'text:bibliography': () => 'BIBLIOGRAPHY',
};

