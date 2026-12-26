// Goes through a page from beginning to end and makes paragraphs, tables and pictures of its elements. What an element looks
// like is in core/html/style.ts and look.ts, what a paragraph is made of in flow.ts.
import { entryOf, setEntry } from '../../core/entries.ts';
import type { HtmlPage } from '../../core/html/page.ts';
import { QUIRKS, Styles, type Styled } from '../../core/html/style.ts';
import { cssLength } from '../../core/html/values.ts';
import { fromLatex } from '../../core/math/latex/index.ts';
import { fromMathML } from '../../core/math/mathml/index.ts';
import { equationText } from '../../core/math/omml.ts';
import { child, elements, serialize, textContent, type XmlElement, type XmlNode } from '../../core/package/xml.ts';
import type { CharacterProps, Hyperlink, ParagraphProps, Spacing } from '../../core/text/properties.ts';
import { isParagraph, type Block, type RichText } from '../../core/text/text.ts';
import type { BookmarkEnd, BookmarkStart, ClearingBreak, Comment, CommentEnd, CommentStart, MathEmbed, Note, Ruby, SectionProps, Table } from '../model.ts';
import { Fields } from './fields.ts';
import { collapse, Flow, spaced, type Around } from './flow.ts';
import { HANG, LEVELS, levelOf, Lists, STEP, type OpenList } from './lists.ts';
import { characterOf, isForced, languageOf, lineOf, marginOf, paragraphOf, shadingOf, type Mutable } from './look.ts';
import { nameOfLink } from './links.ts';
import { PageNotes } from './notes.ts';
import { Pictures } from './pictures.ts';
import { Sections } from './sections.ts';
import { DEFAULTS, NamedStyles } from './styles.ts';
import { readTable } from './tables.ts';
import { isWebMark, webItem, webParagraph } from './web-word.ts';

const names = (text: string): ReadonlySet<string> => new Set(text.split(' '));
const SKIPPED = names('head script style template noscript title meta link audio video iframe canvas object embed applet datalist map frameset noframes colgroup col xml rp select optgroup');
const BLOCKS = names('html body address article aside blockquote center dd details dialog dir div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup legend li listing main menu nav ol p plaintext pre search section summary tbody td tfoot th thead tr ul xmp caption');
const LISTS = names('ul ol menu dir'), CODE = names('code kbd samp tt'), PREFORMATTED = names('pre listing xmp plaintext'), SPACED = names('p h1 h2 h3 h4 h5 h6 blockquote pre listing xmp plaintext ul ol menu dir dl figure');
const INLINE_DISPLAY = /^(?:inline|contents|ruby)/, BLOCK_DISPLAY = /^(?:block|flex|grid|list-item|table|flow-root)/, BOX = /^(?:background|border|mso-border|vertical-align|display|mso-shading)/;

// What is around a piece of the page.
export interface State {
  readonly styled?: Styled;
  readonly character: CharacterProps;
  readonly around: Around;
  readonly list?: OpenList;
  readonly width: number;                  // of the column
  readonly isQuote?: boolean;
}

const START: ParagraphProps = { spaceBefore: 0, spaceAfter: 0 };
export const around = (character: CharacterProps, width: number, paragraph: ParagraphProps = {}): State => ({ character, around: { props: { ...START, ...paragraph }, space: 'collapse' }, width });

export class PageWalker {
  readonly styles: Styles;
  readonly pictures: Pictures;
  readonly lists: Lists;
  readonly named: NamedStyles;
  readonly notes: PageNotes;
  readonly sections: Sections;
  readonly headers: Record<string, RichText> = {};
  readonly comments: Record<string, Comment> = {};
  readonly isWords: boolean;
  #isDocs = false;                         // copied from Google Docs, whose items have the margin of their list once more
  flow = new Flow(around({}, 0).around);
  readonly #linkColor: string | undefined; // that the page has for all of them
  readonly #fields = new Fields();
  readonly #called = new Set<string>();    // the names on the page that links lead to
  #bookmarks = 0;
  #note: XmlElement | undefined;           // whose text is being read
  #hasFloats = false;
  #usual = around({}, 0);                  // of the page: what notes and headers begin with
  #page: string | undefined;               // Word: the section that the text is in

  constructor({ root, quirks, resource }: HtmlPage, isWords: boolean) {
    this.isWords = isWords;
    this.styles = new Styles(root, quirks ? DEFAULTS + QUIRKS : DEFAULTS);
    this.#linkColor = child(root, 'body')?.attributes.link;
    const head = child(root, 'head'), base = child(head, 'base')?.attributes.href;
    this.pictures = new Pictures(resource, base);
    this.lists = new Lists(this.styles.at);
    this.named = new NamedStyles(this.styles, isWords);
    this.notes = new PageNotes(root);
    this.sections = new Sections(this.styles.at, root, resource);
    const collect = (element: XmlElement): void => {
      for (const inner of elements(element)) {
        const { href, id, class: names } = inner.attributes;
        // For browsers Word says with a class of its own where no space is, between paragraphs of the same style.
        if (isWords && names?.includes('CxSp')) (inner.attributes as Record<string, string>).class = names.replace(/CxSp(?:First|Middle|Last)\b/, '');
        if (id?.startsWith('docs-internal-guid')) this.#isDocs = true;
        if (href?.startsWith('#')) this.#called.add(nameOfLink(href));
        collect(inner);
      }
    };
    collect(root);
  }

  // ---- texts ----

  body(body: Styled, state: State): RichText {
    this.#usual = state;
    this.flow = new Flow(state.around);
    this.#children(body.element, { ...state, styled: body });
    this.#fields.finish(this.flow);
    return this.#finish();
  }
  get lastPage(): string | undefined { return this.#page; }

  #finish(): RichText {
    const blocks = apart(this.flow.finish());
    return { blocks: this.isWords ? blocks : collapse(blocks) };
  }

  // A text of its own, such as that of a cell.
  #within(state: State, read: () => void): RichText {
    const before = this.flow;
    this.flow = new Flow(state.around);
    read();
    const text = this.#finish();
    this.flow = before;
    return text;
  }
  #story(element: XmlElement, styled: Styled | undefined, width: number): RichText {
    const state = { ...this.#usual, width, ...(styled && { styled }) };
    return this.#within(state, () => this.#children(element, state));
  }

  // ---- elements ----

  #children(element: XmlElement, state: State): void {
    const { children } = element;
    for (let i = 0; i < children.length; i++) {
      const node = children[i]!, isItem = (node: XmlNode | undefined): boolean => typeof node === 'object' && 'name' in node && node.name === 'li';
      if (!isItem(node) || LISTS.has(element.name)) { this.#node(node, state); continue; }
      // Items that are in no list. Browsers show them with a bullet.
      const from = i;
      while (isItem(children[i + 1]) || (isItem(children[i + 2]) && typeof children[i + 1] === 'string' && !(children[i + 1] as string).trim())) i++;
      this.list(this.styles.of({ name: 'ul', attributes: {}, children: children.slice(from, i + 1) }, state.styled), state);
    }
  }

  #node(node: XmlNode, state: State): void {
    if (typeof node === 'string') { this.#characters(node, state); return; }
    if ('raw' in node || SKIPPED.has(node.name) || this.notes.isElsewhere(node)) {
      if ('name' in node && node.name === 'select') this.#characters(textContent([...options(node)].find(({ attributes }) => 'selected' in attributes) ?? [...options(node)][0]).trim(), state);
      return;
    }
    const styled = this.styles.of(node, state.styled), { own } = styled;
    if ((own.display === 'none' || 'hidden' in node.attributes) && own['mso-hide'] !== 'all') return;
    if (/^ignore$/i.test(own['mso-list'] ?? '') || isWebMark(node) || /\b(?:katex-html|MathJax_Preview)\b/.test(node.attributes.class ?? '') || SLIDE_SIGN.test(own['mso-special-format'] ?? '')) return;
    const mso = own['mso-element'];
    if (mso?.startsWith('field-')) { this.#fields.mark(mso, this.flow); return; }
    if (mso === 'header' || mso === 'footer' || mso === 'comment-list' || mso === 'comment') return;

    // MathJax draws formulas, and has them beside that for those who listen.
    const spoken = node.name === 'mjx-container' || /(?:^|\s)MathJax(?:_\w+)?(?:\s|$)/.test(node.attributes.class ?? '') ? within(node, 'math').next().value as XmlElement | undefined : undefined;
    if (spoken) { this.#node(spoken, state); return; }
    const special = entryOf(ELEMENTS, node.name);
    if (special) special(this, styled, state);
    else if (own.display ? BLOCK_DISPLAY.test(own.display) || (BLOCKS.has(node.name) && !INLINE_DISPLAY.test(own.display)) : BLOCKS.has(node.name)) this.block(styled, state);
    else this.inline(styled, state);
  }

  #characters(text: string, { character, around, styled }: State): void {
    if (this.#fields.take(text)) return;
    this.flow.around = around;
    const { style } = styled ?? {}, said = style?.['white-space'];
    this.flow.text(text, character, said === undefined ? around.space : entryOf(SPACES, said) ?? 'collapse');
  }

  #character(styled: Styled, character: CharacterProps): CharacterProps {
    const { own, size, element: { attributes } } = styled, props = characterOf(own, size, character), lang = languageOf(attributes.lang ?? attributes['xml:lang']);
    return Object.keys(props).length || Object.keys(lang).length ? { ...character, ...props, ...lang } : character;
  }

  inline(styled: Styled, state: State): void {
    const { element, own } = styled, { attributes, name } = element, { flow } = this;
    const latex = latexIn(element);
    if (latex) { this.formula(equationText(fromLatex(latex.text)), latex.isDisplay, state); return; }
    const { 'mso-tab-count': tabs, 'mso-spacerun': spaces, 'mso-special-character': special } = own;
    let character = this.#character(styled, state.character);
    const style = CODE.has(name) && !state.around.splits ? this.named.use('HTMLCode') : this.named.word(styled);
    if (style !== undefined && entryOf(this.named.styles, style)?.type === 'character') {
      // A text has one such style. What that of the link around it says, it goes on to say itself.
      const outer = character.style !== undefined && character.style !== style ? entryOf(this.named.styles, character.style)?.character : undefined;
      character = { ...outer, ...character, style };
    }
    if ((name === 'ins' || name === 'del') && (attributes.datetime || /^mailto:/i.test(attributes.cite ?? ''))) character = { ...state.character, [name === 'ins' ? 'inserted' : 'deleted']: revisionOf(attributes) };
    const inner = { ...state, styled, character }, isSeen = !this.#fields.isTaking;
    if (tabs && isSeen) { flow.around = state.around; flow.characters('\t'.repeat(Math.max(1, Math.min(20, Number.parseInt(tabs, 10) || 1))), character); return; }
    if (spaces === 'yes' && isSeen) { flow.around = state.around; flow.characters(textContent(element).replace(/[\u00a0\s]/g, ' '), character); return; }
    if (special === 'footnote' || special === 'line-break') return;
    this.#name(attributes.id, 'id');
    this.#children(element, inner);
  }

  // A place that links can lead to.
  #name(name: string | undefined, kind: 'id' | 'name'): (() => void) | undefined {
    if (!name || (kind === 'id' && !this.#called.has(name)) || name === '_GoBack') return undefined;
    const id = String(this.#bookmarks++);
    this.flow.marker({ type: 'bookmarkStart', id, name } as BookmarkStart);
    const end = (): void => this.flow.marker({ type: 'bookmarkEnd', id } as BookmarkEnd);
    if (kind === 'name') return end;
    end();
    return undefined;
  }

  // ---- blocks ----

  block(styled: Styled, state: State): void {
    const { element, own } = styled, { name, attributes } = element, { flow } = this;
    flow.end();
    const from = flow.blocks.length, page = own.page, startsPage = this.sections.has(page);
    if (startsPage) this.#turn(page);
    const isRoot = name === 'body' || name === 'html', style = this.#styleOf(styled, state), character = this.#character({ ...styled, own: withoutBox(own) }, state.character);
    const props = isRoot ? state.around.props : this.#inside(styled, state), isCode = PREFORMATTED.has(name);
    const kept: Mutable<ParagraphProps> = { ...props };
    if (style) kept.style = style;
    else if (style === '') delete kept.style;
    const isWord = this.named.word(styled) !== undefined;
    // In Word's own styles is what the paragraph does not say.
    if (isWord && marginOf(own, 'top') === undefined) delete kept.spaceBefore;
    if (isWord && marginOf(own, 'bottom') === undefined) delete kept.spaceAfter;
    const next: State = {
      ...state, styled, character, around: { ...state.around, props: kept, character: props.list && own['mso-list'] !== undefined ? this.#lookOfSign(styled, character) ?? character : character, ...(isCode && { space: 'keep', splits: true }) }, isQuote: state.isQuote || name === 'blockquote',
    };
    flow.around = next.around;
    this.#name(attributes.id, 'id');
    this.#children((isCode && onlyCode(element)) || element, next);
    flow.around = next.around;
    // An item of a list has its number even if there is nothing else.
    flow.end(name === 'li' && next.around.item?.used === false);
    if (!isRoot) this.#space(styled, state, from, isWord);
    flow.around = state.around;
  }

  #space({ element: { name }, own }: Styled, state: State, from: number, isWord = false): void {
    const { flow: { blocks, breaks } } = this, usual: Spacing | undefined = !isWord && SPACED.has(name) && !(LISTS.has(name) && state.list) ? 'auto' : undefined, hasLine = (side: 'top' | 'bottom'): boolean => { const line = lineOf(own, side); return line !== undefined && line.style !== 'none'; };
    const padding = (side: 'top' | 'bottom'): number => (hasLine(side) ? 0 : Math.round(Math.max(0, cssLength(own[`padding-${side}`]) ?? 0) * 20) / 20);
    spaced(blocks, from, [marginOf(own, 'top') ?? usual, marginOf(own, 'bottom') ?? usual], [padding('top'), padding('bottom')]);
    if (blocks.length > from && isForced(own['page-break-before'] ?? own['break-before'])) breaks.add(from);
    if (isForced(own['page-break-after'] ?? own['break-after'])) breaks.add(blocks.length);
  }

  // The style that its paragraphs have: '' for the usual one, undefined if this element has no say in it.
  #styleOf(styled: Styled, { isQuote }: State): string | undefined {
    const { element: { name, attributes }, own } = styled, word = this.named.word(styled);
    if (word !== undefined && entryOf(this.named.styles, word)?.type === 'paragraph') return word === 'Normal' ? '' : word;
    if (/^h[1-6]$/.test(name)) return this.named.use(`Heading${name[1]}`);
    if (attributes.role === 'heading' && /^[1-9]$/.test(attributes['aria-level'] ?? '')) return this.named.use(`Heading${attributes['aria-level']}`);
    if (PREFORMATTED.has(name)) return this.named.use('HTMLPreformatted');
    if (name === 'blockquote') return this.named.use('BlockText');
    if (name === 'caption' || name === 'figcaption') return this.named.use('Caption');
    if (name === 'p') return isQuote ? this.named.use('BlockText') : marginOf(own, 'top') !== undefined && marginOf(own, 'bottom') !== undefined ? '' : this.named.use('NormalWeb');
    if (name === 'li' && isQuote) return this.named.use('BlockText');
    return name === 'li' || name === 'dt' || name === 'dd' || name === 'td' || name === 'th' ? '' : undefined;
  }

  // What a block adds to its paragraphs. In a document only they can be indented and have borders, so what is around
  // several of them each of them has, which looks the same.
  #inside(styled: Styled, state: State): ParagraphProps {
    const { around, width } = state, { own, size, element: { name } } = styled, { pageBreakBefore: _, ...before } = around.props, { pageBreakBefore: _1, keepWithNext, ...said } = paragraphOf(own, before.rtl ?? false);
    const props: Mutable<ParagraphProps> = { ...before, ...START, ...said, ...webParagraph(styled.element) }, isRtl = props.rtl ?? false, isItem = LISTS.has(name), [near, far] = isRtl ? ['right', 'left'] as const : ['left', 'right'] as const;
    const inset = (side: 'left' | 'right'): number => {
      if (isItem && side === near) return 0; // see `list`
      const length = (what: string): number => cssLength(own[`${what}-${side}`], { em: size, whole: width }) ?? 0;
      // The borders of Word's paragraphs stand outside of the text, though not in the pages it writes.
      const isOutside = this.isWords && (own['mso-element'] === 'para-border-div' || /^(?:p|h[1-6])$/.test(name));
      const all = length('margin') + (isOutside ? 0 : length('padding') + (lineOf(own, side)?.width ?? 0));
      return this.isWords || name === 'li' || all > -FARTHEST ? Math.round(all * 20) / 20 : 0;
    };
    const quote = name === 'blockquote' ? QUOTE : 0, isPlaced = (name === 'li' && (this.#isDocs || webItem(styled.element) !== undefined)) || /\blst-kix/.test(styled.parent?.element.attributes.class ?? '');
    const isSaid = (side: 'left' | 'right'): boolean => own[`margin-${side}`] !== undefined;
    const start = (before.indentStart ?? 0) + (isPlaced ? 0 : inset(near) + (isSaid(near) ? 0 : quote)), end = (before.indentEnd ?? 0) + inset(far) + (isSaid(far) ? 0 : quote);
    // Pages made of columns are not what paragraphs are indented for. Those that Word has written are, and those whose first line hangs.
    const hang = Math.min(0, props.indentFirst ?? 0);
    if (this.isWords || start + hang + end <= width * (/^(?:p|h[1-6])$/.test(name) ? 0.8 : 0.7)) {
      // The style of quotations has its own, and so have those of Word, against which what begins at the margin says so.
      if (start || before.indentStart || state.isQuote || quote || (this.isWords && isSaid(near))) props.indentStart = start;
      if (end || before.indentEnd || state.isQuote || quote) props.indentEnd = end;
    } else if (hang) delete props.indentFirst;
    for (const [side, key] of [['top', 'borderTop'], ['bottom', 'borderBottom'], [near, 'borderStart'], [far, 'borderEnd']] as const) {
      const line = lineOf(own, side);
      if (line) { if (line.style === 'none') delete props[key]; else props[key] = line; }
    }
    const shading = shadingOf(own, before.shading), list = this.#wordList(styled);
    if (shading) props.shading = shading;
    if (list) props.list = list;
    if (keepWithNext && /^(?:p|h[1-6]|li|caption|figcaption|dt)$/.test(name)) props.keepWithNext = true;
    else delete props.keepWithNext;
    if (name !== 'p' && said.outlineLevel === undefined) delete props.outlineLevel;
    return props;
  }

  #wordList({ element, own }: Styled): ParagraphProps['list'] | undefined {
    const said = own['mso-list'];
    if (own['mso-line-break-override'] !== undefined) return this.#slideList(element);
    if (said === undefined || element.name === 'li' || LISTS.has(element.name)) return undefined;
    if (/^none$/i.test(said)) return undefined;
    const { sign, font } = signOf(element);
    return this.lists.word(said, sign, font);
  }

  // In Word a number looks like the mark of its paragraph.
  #lookOfSign(styled: Styled, character: CharacterProps): CharacterProps | undefined {
    for (const inner of elements(styled.element)) {
      const own = this.styles.of(inner, styled), look = this.#character(own, character);
      if (/ignore/i.test(own.own['mso-list'] ?? '')) return { ...character, ...Object.fromEntries((['color', 'bold', 'italic'] as const).filter((key) => look[key] !== undefined).map((key) => [key, look[key]])) };
      const found = this.#lookOfSign(own, look);
      if (found) return found;
    }
    return undefined;
  }

  // A paragraph of PowerPoint, of which the first letters are its sign.
  #slideList(element: XmlElement): ParagraphProps['list'] | undefined {
    let size: number | undefined;
    for (let inner = [...elements(element)][0]; inner; inner = [...elements(inner)][0]) {
      const { style = '' } = inner.attributes, kind = /mso-special-format:\s*"?((?:num)?bullet[^;"]*)/i.exec(style)?.[1];
      size = cssLength(/(?:^|;)\s*font-size:([^;]+)/i.exec(style)?.[1]?.trim() ?? '') ?? size;
      if (kind) return this.lists.slide(kind.replace('\\', ''), textContent(inner).trim(), fontIn(style), size);
    }
    return undefined;
  }

  // ---- lists ----

  list(styled: Styled, state: State): void {
    const { element, own } = styled, { flow } = this, isOrdered = element.name === 'ol', level = state.list ? state.list.level + 1 : 0;
    const items = [...elements(element, 'li')], first = items[0] && this.styles.of(items[0], styled), type = first?.own['list-style-type'] ?? own['list-style-type'];
    // Without signs, it is only text one below the other.
    if (type === 'none' && !items.some(({ attributes }) => /mso-list/.test(attributes.style ?? '')) && !/\blst-kix/.test(element.attributes.class ?? '')) { this.block(styled, state); return; }
    flow.end(state.around.item?.used === false);
    const from = flow.blocks.length, props = this.#inside(styled, state), { pageBreakBefore: _, style: _1, ...plain } = props, numbers = element.attributes;
    // Its text is as far in as the page says, with room for the number before it.
    const side = props.rtl ? 'right' : 'left', [margin, padding] = [`margin-${side}`, `padding-${side}`].map((name) => cssLength(entryOf(own, name), { em: styled.size, whole: state.width })), outer = state.list ? this.lists.indentOf(state.list) : 0;
    const look = levelOf(/^["']/.test(type ?? '') ? type : type?.toLowerCase(), Math.min(LEVELS - 1, level), isOrdered, Number.parseInt(items[0]?.attributes.value ?? element.attributes.start ?? '1', 10)), said = (margin ?? 0) + (padding ?? 0), step = said < HANG / 2 ? HANG : said;
    const placed = margin === undefined && padding === undefined ? look : { ...look, paragraph: { indentStart: Math.round((outer + step) * 20) / 20, indentFirst: -Math.min(HANG, step) } };
    const web = items[0] && webItem(items[0]);
    let list = web ? this.lists.web(web) : this.lists.open(element, placed, isOrdered, state.list, state.around.item?.lists === true);
    if (state.around.item) state.around.item.lists = true;
    const character = this.#character({ ...styled, own: withoutBox(own) }, state.character);
    let countdown = 'reversed' in numbers ? Number.parseInt(numbers.start ?? '', 10) || items.length : undefined;
    for (const node of element.children) {
      const inner: State = { ...state, styled, character, list, around: { ...state.around, props: plain } };
      if (typeof node === 'string' || !('name' in node) || node.name !== 'li') { this.#node(node, inner); continue; }
      const item = this.styles.of(node, styled), value = Number.parseInt(node.attributes.value ?? '', 10), number = Number.isNaN(value) ? countdown : value;
      if (item.own.display === 'none' || 'hidden' in node.attributes) continue;
      if (number !== undefined && isOrdered && !web) list = this.lists.restart(list, number);
      if (countdown !== undefined) countdown = (number ?? countdown) - 1;
      const said = item.own['mso-list'], onWeb = webItem(node), word = said !== undefined ? this.lists.word(said, '', undefined) : onWeb && this.lists.web(onWeb), { id, level } = word ?? list;
      const place = { id, level, indent: this.lists.indentOf({ id, level }), used: false };
      this.block(item, { ...inner, list: { ...list, id, level }, around: { ...inner.around, item: place } });
    }
    flow.end();
    this.#space(styled, state, from);
    flow.around = state.around;
  }

  // ---- tables ----

  table(styled: Styled, state: State): void {
    const { element, own } = styled, { flow } = this, { props, item } = state.around, start = (props.indentStart ?? 0) + (item?.indent ?? 0);
    flow.end(item?.used === false);
    const caption = child(element, 'caption'), isBelow = caption && this.styles.of(caption, styled).own['caption-side'] === 'bottom';
    const captioned = (): void => { if (caption) this.block(this.styles.of(caption, styled), { ...state, character: this.#character({ ...styled, own: withoutBox(own) }, state.character) }); };
    if (!isBelow) captioned();
    const from = flow.blocks.length, width = Math.max(STEP, state.width - start - (props.indentEnd ?? 0)), isMoved = styled.parent?.style['text-align']?.startsWith('-') ?? false; // the table, and not what is in it
    const table = readTable(styled, {
      styles: this.styles, width, isWords: this.isWords, isRtl: props.rtl ?? false,
      styleOf: (table) => { const id = this.named.word(table); return id !== undefined && entryOf(this.named.styles, id)?.type === 'table' ? id : undefined; },
      content: (cell, width, row) => this.#cell(cell, row, state, width, isMoved),
    });
    if (table) {
      const { indent = 0, align } = table.props;
      flow.block((start && !align ? { ...table, props: { ...table.props, indent: indent + start } } : table) as Table as Block);
      if (isForced(own['page-break-before'] ?? own['break-before'])) flow.breaks.add(from);
      if (isForced(own['page-break-after'] ?? own['break-after'])) flow.breaks.add(flow.blocks.length);
    }
    if (isBelow) captioned();
    flow.around = state.around;
  }

  #cell(cell: Styled, row: Styled, { character: outer, around: { props: before } }: State, width: number, isMoved: boolean): RichText {
    const chain: Styled[] = [cell];
    for (let each: Styled | undefined = row; each; each = each.parent) { chain.unshift(each); if (each.element.name === 'table') break; }
    const character = chain.reduce((props, each) => this.#character({ ...each, own: withoutBox(each.own) }, props), outer);
    const { rtl, align, lineSpacing } = before, inherited = { ...START, ...(rtl !== undefined && { rtl }), ...(align !== undefined && !isMoved && { align }), ...(lineSpacing && { lineSpacing }) };
    const props = chain.reduce<ParagraphProps>((all, { own }) => { const { pageBreakBefore: _, keepLines: _1, keepWithNext: _2, ...said } = paragraphOf(own, all.rtl ?? false); return { ...all, ...said }; }, inherited);
    const state: State = { styled: cell, character, around: { props, space: 'collapse', character }, width };
    return this.#within(state, () => { this.#name(cell.element.attributes.id, 'id'); this.#children(cell.element, state); });
  }

  // ---- in the line ----

  link(styled: Styled, state: State): void {
    const { element, own } = styled, { attributes: { href, name, title, target, id } } = element, { flow, notes } = this;
    if (notes.isMark(element) && this.#note) { flow.around = state.around; flow.embed({ type: 'noteMark' }, { ...state.character, ...this.#referenceStyle(styled) }); return; }
    if (this.#note && notes.isWayBack(element, this.#note)) return;
    const note = notes.called(element);
    if (note && note.element !== this.#note) { this.#reference(note, styled, state); return; }
    if (/\bmsocomanchor\b/.test(element.attributes.class ?? '')) return;
    const comment = notes.commentOf(own['mso-comment-reference']?.split(';')[0]);
    if (comment !== undefined) flow.marker({ type: 'commentStart', id: comment } as CommentStart);
    // One that would run something leads nowhere, but looks like the others.
    const isShown = href !== undefined && href.trim() !== '', isLink = isShown && !/^(?:javascript|vbscript|data):/i.test(href.replace(/[\0-\x20]/g, '')), { color: _, underline: _1, underlineColor: _2, ...plain } = state.character;
    const url = isLink && !href.startsWith('#') ? this.pictures.url(href.trim()) : undefined, link: Hyperlink = {
      ...(url === undefined ? { anchor: nameOfLink(href ?? '') } : { url }), ...(title && { tooltip: title }), ...(target && target !== '_self' && { target }),
    };
    const colored = this.#linkColor && own.color === undefined ? { ...styled, own: { ...own, color: this.#linkColor } } : styled;
    const character = isShown ? { ...this.#character(colored, plain), ...(isLink && { link }), style: this.named.link() } : this.#character(styled, state.character), end = this.#name(name, 'name');
    if (id !== name) this.#name(id, 'id');
    this.#children(element, { ...state, styled, character });
    end?.();
    if (comment !== undefined) this.#comment(comment, element.attributes.style);
  }

  #reference({ element, kind }: { readonly element: XmlElement; readonly kind: Note['type'] }, styled: Styled, state: State): void {
    const { flow } = this, note = this.#note, text = textContent(styled.element).replace(/[\s[\]()\u00a0]/g, ''), mark = /^(?:\d+|[ivxlc]+|[a-z])?$/i.test(text) ? undefined : text;
    this.#note = element;
    const { blocks } = this.#story(element, undefined, state.width);
    this.#note = note;
    flow.around = state.around;
    const style = this.named.use(kind === 'footnote' ? 'FootnoteReference' : 'EndnoteReference'), { link: _, script: _1, color: _2, underline: _3, ...character } = state.character;
    flow.embed({ type: kind, content: { blocks: this.#noteBlocks(blocks, kind) }, ...(mark && { mark }) } as Note, { ...character, style });
  }

  // Notes begin with their number, which the web leaves to the list that they are in.
  #noteBlocks(blocks: readonly Block[], kind: Note['type']): readonly Block[] {
    const style = this.named.use(kind === 'footnote' ? 'FootnoteText' : 'EndnoteText'), [first, ...others] = blocks.map((block) => {
      if (!isParagraph(block)) return block;
      const { style: own, spaceBefore, spaceAfter, ...props } = block.props, isUsual = own === undefined || own === 'NormalWeb';
      return isUsual ? { ...block, props: { ...props, style } } : block;
    });
    if (!isParagraph(first) || first.content.some(({ embed }) => embed?.type === 'noteMark')) return first ? [first, ...others] : [];
    const mark = { embed: { type: 'noteMark' }, props: { style: this.named.use(kind === 'footnote' ? 'FootnoteReference' : 'EndnoteReference') } };
    return [{ ...first, content: [mark, { text: ' ', props: {} }, ...first.content] }, ...others];
  }
  #referenceStyle({ element }: Styled): CharacterProps {
    return /ftn|sdfoot/i.test(`${element.attributes.href} ${element.attributes.class}`) ? { style: this.named.use('FootnoteReference') } : { style: this.named.use('EndnoteReference') };
  }

  #comment(id: string, style = ''): void {
    const { element, ...known } = this.notes.comments.get(id)!, [, year, month, day, hour, minute] = /mso-comment-date:\s*(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)/.exec(style) ?? [];
    setEntry(this.comments, id, entryOf(this.comments, id) ?? { ...known, ...(year && { date: `${year}-${month}-${day}T${hour}:${minute}:00Z` }), content: this.#story(element, undefined, 300) });
    this.flow.marker({ type: 'commentEnd', id } as CommentEnd);
  }

  break(styled: Styled, state: State): void {
    const { own, element: { attributes } } = styled, { flow } = this, before = own['page-break-before'] ?? own['break-before'], clear = attributes.clear?.toLowerCase() ?? own.clear;
    if (attributes.class === 'Apple-interchange-newline' || this.#fields.isTaking) return;
    flow.around = state.around;
    if (own['mso-break-type'] === 'section-break') { this.#break = isForced(before) ? 'nextPage' : 'continuous'; return; }
    if (own['mso-column-break-before'] === 'always') { flow.characters('\x0e', state.character); return; }
    if (isForced(before)) { flow.characters('\f', state.character); return; }
    if (clear && clear !== 'none' && this.#hasFloats) flow.embed({ type: 'clearingBreak', side: clear === 'left' || clear === 'right' ? clear : 'all' } as ClearingBreak, state.character);
    else flow.lineBreak(state.character);
  }
  #break: 'nextPage' | 'continuous' | undefined;

  // Another section begins, so the paragraph before it is the last of its own.
  #turn(page: string): void {
    const { flow: { blocks } } = this, before = this.#page;
    this.#page = page;
    if (before === undefined || !blocks.length) return;
    const section = { ...this.section(before), ...(this.#start === 'continuous' && { start: this.#start }) }, last = blocks.at(-1);
    if (isParagraph(last)) blocks[blocks.length - 1] = { ...last, props: { ...last.props, section } };
    else blocks.push({ type: 'paragraph', props: { section }, content: [] });
    this.#start = this.#break;
    this.#break = undefined;
  }
  #start: 'nextPage' | 'continuous' | undefined;
  section(page: string): SectionProps {
    return this.sections.section(page, (element, width) => {
      const { id = '' } = element.attributes;
      setEntry(this.headers, id, entryOf(this.headers, id) ?? this.#story(element, undefined, width));
      return id;
    });
  }
  // Of the last one.
  get start(): 'nextPage' | 'continuous' | undefined { return this.#start; }

  rule(styled: Styled, state: State): void {
    const { flow } = this, { own, element: { attributes } } = styled;
    flow.end(state.around.item?.used === false);
    const from = flow.blocks.length, line = lineOf(own, 'top') ?? lineOf(own, 'bottom'), color = shadingOf({ 'background-color': attributes.color ?? own.color ?? '' })?.fill, height = cssLength(own.height ?? (attributes.size && `${attributes.size}px`));
    const border = line && line.style !== 'none' ? line : { style: 'single', width: Math.min(6, Math.max(0.5, height ?? 0.75)), color: color ?? { rgb: '808080' } };
    flow.around = { ...state.around, props: { ...this.#inside({ ...styled, own: withoutBox(own) }, state), style: undefined, borderBottom: border } as unknown as ParagraphProps };
    flow.end(true);
    this.#space(styled, state, from);
    if (!SPACE_SAID.test(attributes.style ?? '')) spaced(flow.blocks, from, ['auto', 'auto']);
    flow.around = state.around;
  }

  picture(styled: Styled, state: State): void {
    const { flow } = this, { element } = styled, drawing = element.name === 'svg' ? this.pictures.svg(styled, state.width) : this.pictures.image(styled, state.width);
    flow.around = state.around;
    if (!drawing) { if (element.attributes.alt) this.#characters(element.attributes.alt, state); return; }
    if (drawing.anchor) this.#hasFloats = true;
    const { link, inserted, deleted } = state.character;
    flow.embed(drawing, { ...(link && { link }), ...(inserted && { inserted }), ...(deleted && { deleted }) });
  }

  math({ element }: Styled, state: State): void {
    this.formula(serialize(fromMathML(element)), element.attributes.display === 'block' || element.attributes.mode === 'display', state);
  }
  formula(omml: string, isDisplay: boolean, state: State): void {
    const { flow } = this, embed: MathEmbed = { type: 'math', omml, ...(isDisplay && { display: 'center' }) };
    flow.around = state.around;
    if (isDisplay) flow.end();
    flow.embed(embed, state.character);
    if (isDisplay) flow.end();
  }

  ruby(styled: Styled, state: State): void {
    let base: XmlNode[] = [];
    const piece = (nodes: readonly XmlNode[], size = 1): RichText => {
      const { character } = state, inner: State = { ...state, styled, character: size === 1 ? character : { ...character, size: Math.round(styled.size) / 2, sizeComplex: Math.round(styled.size) / 2 }, around: { props: {}, space: state.around.space } };
      const { blocks } = this.#within(inner, () => this.#children({ name: 'ruby', attributes: {}, children: [...nodes] }, inner)), [first] = blocks;
      return { blocks: isParagraph(first) ? [{ ...first, props: {}, open: true }] : [] };
    };
    const add = (text: XmlElement): void => {
      if (!base.some((node) => typeof node !== 'string' || node.trim())) return;
      this.flow.around = state.around;
      this.flow.embed({ type: 'ruby', base: piece(base), text: piece(text.children, 0.5), align: 'distributeSpace', size: Math.round(styled.size) / 2, raise: Math.round(styled.size) - 1, baseSize: styled.size } as Ruby, state.character);
      base = [];
    };
    // <rb>s one after another have their <rt>s after them, in the old way.
    const rbs = [...elements(styled.element, 'rb')], rtc = child(styled.element, 'rtc'), rts = [...elements(rtc ?? styled.element, 'rt')];
    if (rbs.length > 1 && rbs.length === rts.length) rbs.forEach((rb, i) => { base = [...rb.children]; add(rts[i]!); });
    else for (const node of styled.element.children) {
      if (typeof node === 'string' || !('name' in node) || !/^(?:rt|rp|rtc)$/.test(node.name)) base.push(...(typeof node === 'object' && 'name' in node && node.name === 'rb' ? node.children : [node]));
      else if (node.name === 'rt') add(node);
      else if (node.name === 'rtc') for (const rt of elements(node, 'rt')) add(rt);
    }
    for (const node of base) this.#node(node, state);
  }

  // A text field and a button as they are, ticked or not.
  input({ element: { attributes: { type = 'text', value = '', placeholder, checked } } }: Styled, state: State): void {
    const kind = type.toLowerCase();
    if (kind === 'checkbox') this.write(checked === undefined ? '☐' : '☒', state);
    else if (kind === 'radio') this.write(checked === undefined ? '○' : '◉', state);
    else if (!/^(?:hidden|image|file|password|color|range)$/.test(kind)) this.write(value || (placeholder ?? ''), state);
  }
  write(text: string, state: State): void { this.#characters(text, state); }
}

// Formulas that a script is to show, as Pandoc and Markdown write them.
function latexIn({ name, attributes: { class: classes = '' }, children }: XmlElement): { readonly text: string; readonly isDisplay: boolean } | undefined {
  const [, kind] = name === 'span' ? /^math (inline|display)$/.exec(classes) ?? [] : [], [only] = children;
  return kind && children.length === 1 && typeof only === 'string' ? { text: only.replace(/^\s*\\[([]|\\[)\]]\s*$/g, ''), isDisplay: kind === 'display' } : undefined;
}

// Those of this name within another, but not in each other.
function* within(element: XmlElement, name: string): Generator<XmlElement> {
  for (const inner of elements(element)) if (inner.name === name) yield inner; else yield* within(inner, name);
}
const has = (element: XmlElement, name: string): boolean => !within(element, name).next().done;

// Chats and handbooks put bars into their blocks of code, with the name of the language and buttons.
const onlyCode = (element: XmlElement): XmlElement | undefined => {
  const code = has(element, 'button') ? [...within(element, 'code')] : [];
  return code.length ? { ...element, children: code } : undefined;
};

// ---- elements that are more than their text ----

type Reader = (walker: PageWalker, styled: Styled, state: State) => void;
const list: Reader = (walker, styled, state) => walker.list(styled, state);
const picture: Reader = (walker, styled, state) => walker.picture(styled, state);
const ELEMENTS: Readonly<Record<string, Reader>> = {
  ul: list, ol: list, menu: list, dir: list, img: picture, svg: picture, image: picture,
  table: (walker, styled, state) => (INLINE_DISPLAY.test(styled.own.display ?? '') && !child(styled.element, 'tbody') ? walker.inline(styled, state) : walker.table(styled, state)),
  a: (walker, styled, state) => walker.link(styled, state),
  br: (walker, styled, state) => walker.break(styled, state),
  hr: (walker, styled, state) => walker.rule(styled, state),
  math: (walker, styled, state) => walker.math(styled, state),
  ruby: (walker, styled, state) => walker.ruby(styled, state),
  input: (walker, styled, state) => walker.input(styled, state),
  wbr: (walker, _, state) => walker.write('\u200b', state),
  q: (walker, styled, state) => { walker.write('\u201c', state); walker.inline(styled, state); walker.write('\u201d', state); },
};

const QUOTE = 30, FARTHEST = 72, SPACE_SAID = /margin/i; // what is further out of its place is out of sight
const SPACES: Readonly<Record<string, Around['space']>> = { pre: 'keep', 'pre-wrap': 'keep', 'break-spaces': 'keep', 'pre-line': 'lines' };
const withoutBox = (own: Styled['own']): Styled['own'] => Object.fromEntries(Object.entries(own).filter(([name]) => !BOX.test(name)));
function* options(element: XmlElement): Generator<XmlElement> {
  for (const inner of elements(element)) if (inner.name === 'option') yield inner; else yield* options(inner);
}


const revisionOf = ({ cite = '', datetime }: XmlElement['attributes']): { readonly author?: string; readonly date?: string } => {
  const author = decodeURIComponent_(cite.replace(/^mailto:/i, '')), date = datetime && /^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(datetime) ? datetime.replace(/^(.{16})(?!:)/, '$1:00').replace(/(?<!Z)$/, 'Z') : undefined;
  return { ...(author && /^mailto:/i.test(cite) && { author }), ...(date && { date }) };
};
const decodeURIComponent_ = (text: string): string => { try { return decodeURIComponent(text); } catch { return text; } };

const SLIDE_SIGN = /^"?(?:num)?bullet/i;
const fontIn = (style: string): string | undefined => /(?:^|;)\s*font-family:\s*"?([^";,]+)/i.exec(style)?.[1]?.trim();

// Word has the number of a list as text in the paragraph, for those that know no lists: '1.', or '·' in Symbol.
function signOf(element: XmlElement): { readonly sign: string; readonly font: string | undefined } {
  const find = (outer: XmlElement, font: string | undefined): { readonly sign: string; readonly font: string | undefined } | undefined => {
    for (const inner of elements(outer)) {
      const style = inner.attributes.style ?? '', own = fontIn(style) ?? font;
      if (/mso-list:\s*ignore/i.test(style)) return { sign: textContent(inner), font: own };
      const found = find(inner, own);
      if (found) return found;
    }
    return undefined;
  };
  return find(element, undefined) ?? { sign: '', font: undefined };
}

// Two tables one after the other would become one in Word.
function apart(blocks: readonly Block[]): Block[] {
  return blocks.flatMap((block, i): Block[] => (block.type === 'table' && blocks[i - 1]?.type === 'table' ? [{ type: 'paragraph', props: {}, content: [] }, block] : [block]));
}
