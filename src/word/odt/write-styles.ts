// Word's styles and formatting → the styles of OpenDocument. All formatting done by hand is an automatic style there. The
// two cascades differ in what tables and lists have to say, and in what character styles switch; where they come to
// something else, that is said outright.
import { entryOf, setEntry } from '../../core/entries.ts';
import { equal } from '../../core/equal.ts';
import { roomIn } from '../../core/odf/borders.ts';
import { writeCharacter, type CharacterWriter } from '../../core/odf/character.ts';
import { keptElement } from '../../core/odf/codec.ts';
import type { OdfOutput, StyleBook } from '../../core/odf/output.ts';
import { writeParagraph } from '../../core/odf/paragraph.ts';
import { defined, round, type Mutable } from '../../core/odf/values.ts';
import { xml, type XmlElement } from '../../core/package/xml.ts';
import type { CharacterProps, ParagraphProps, TabStop } from '../../core/text/properties.ts';
import { isEmpty, isParagraph, type Block, type Embed, type Inline, type Paragraph } from '../../core/text/text.ts';
import type { InlineDrawing, Settings, WordDocument } from '../model.ts';
import { isOn, resolveParagraph, resolveRun, styleSheet, type Place, type ResolvedParagraph } from '../resolve/index.ts';
import type { SharedOutput } from './write-context.ts';
import { beyond, PLAIN, PLAIN_PARAGRAPH } from '../../core/odf/plain.ts';
import { PARAGRAPH, TEXT } from './styles.ts';

type Attributes = Readonly<Record<string, string | undefined>>;

// How a paragraph's automatic style says it all: what its runs still have to say is up to `run`.
export interface WrittenParagraph {
  readonly style: string | undefined;      // the name of its style
  readonly common: CharacterProps;         // what that style says for all of the text
  readonly resolved: ResolvedParagraph;
  readonly inShape: boolean;               // where no style holds
}
export interface ParagraphExtras {
  readonly inShape?: boolean | undefined;
  readonly place?: Place | undefined;      // in a table
  readonly attributes?: Attributes;        // of the style: the master page
  readonly paragraph?: Attributes;         // of its paragraph properties: breaks, page numbers
  readonly dropCap?: XmlElement | undefined;
  readonly tabs?: readonly TabStop[] | undefined;       // instead of its own
  readonly beside?: readonly [before: Block | undefined, after: Block | undefined] | undefined; // in the text
}

const TOGGLES = ['bold', 'boldComplex', 'italic', 'italicComplex', 'emboss', 'engrave', 'shadow', 'hidden', 'caps', 'strike'] as const;
// What is not formatting, or not of a paragraph's style.
const APART: ReadonlySet<string> = new Set(['style', 'link', 'inserted', 'deleted', 'movedFrom', 'movedTo', 'formatChange']);
const NOWHERE: Place = Object.freeze({});
const SIDES = [{ indent: 'indentStart', border: 'borderStart' }, { indent: 'indentEnd', border: 'borderEnd' }] as const;
const INDENTS = ['indentStart', 'indentFirst'] as const;

export class StyleWriter {
  readonly #shared: SharedOutput;
  readonly #out: OdfOutput;
  readonly #book: StyleBook;
  readonly #writer: CharacterWriter;
  readonly #places = new WeakMap<Place, Map<string | undefined, { readonly paragraph: ParagraphProps; readonly character: CharacterProps }>>();
  readonly #tabs = new Map<string | undefined, readonly TabStop[]>();

  constructor(shared: SharedOutput, out: OdfOutput, book: StyleBook) {
    this.#shared = shared;
    this.#out = out;
    this.#book = book;
    this.#writer = { font: (family) => out.font(family), rgb: out.rgb.bind(out) };
  }

  // ---- paragraphs ----

  paragraph({ props, mark = {}, content }: Paragraph, { place = NOWHERE, attributes, paragraph = {}, dropCap, tabs, inShape = false, beside }: ParagraphExtras = {}): WrittenParagraph {
    const { document, names, fromOdf } = this.#shared, resolved = resolveParagraph(document, props, place), { style: id } = resolved;
    const around = inShape ? this.#inShape(resolved) : place === NOWHERE ? undefined : this.#fromTable(id, place), shared = sharedBy([mark, ...content.flatMap(({ embed, props: own }) => (embed && ((isMarker(embed.type) && isEmpty(own)) || (!fromOdf && isFloating(embed))) ? [] : [own]))]);
    const { style: _, list: __, section: ___, frame: ____, formatChange: _____, conditional: ______, pageBreakBefore: _______, tabs: own, ...direct } = props;
    const all: Mutable<ParagraphProps> = { ...around?.paragraph, ...direct, ...this.#indents(props, resolved) };
    Object.assign(all, this.#together(all, resolved), beside && this.#automatic(resolved, beside));
    const stops = tabs ?? mergeTabs(this.#tabsOf(id), own ?? []), indent = this.#indentOf(id, all);
    if (tabs || own || (stops.length && (inShape || indent !== this.#indentOf(id)))) all.tabs = fromIndent(stops, indent);
    Object.assign(all, this.#within(all, resolved, id));
    const common = around ? { ...around.character, ...shared } : shared;
    const properties = withMore(this.#paragraphOf(all), paragraph, dropCap);
    const style = this.#book.style('paragraph', [properties, this.#text(common, props.suppressHyphens)], { parent: inShape && isDefault(document, id) ? undefined : names.of('paragraph', id), ...attributes });
    return { style, common, resolved, inShape };
  }

  // All that the styles say, by hand.
  #inShape({ props, text, level }: ResolvedParagraph): { readonly paragraph: ParagraphProps; readonly character: CharacterProps } {
    const { defaults } = this.#shared.document, { list: _, tabs: __, style: ___, indentStart, indentFirst, ...paragraph } = props, { style: ____, ...character } = text.props;
    return { paragraph: beyond({ ...paragraph, ...(!level && defined({ indentStart, indentFirst })) }, { ...PLAIN_PARAGRAPH, ...defaults.paragraph }), character: beyond(character, { ...PLAIN, ...defaults.character }) };
  }

  // What the style of a table says for the text in its cells, where that comes to something else than without it.
  #fromTable(style: string | undefined, place: Place): { readonly paragraph: ParagraphProps; readonly character: CharacterProps } {
    let styles = this.#places.get(place);
    if (!styles) this.#places.set(place, (styles = new Map()));
    let found = styles.get(style);
    if (!found) {
      const { document } = this.#shared, props = style === undefined ? {} : { style }, here = resolveParagraph(document, props, place), else_ = resolveParagraph(document, props);
      const differing = <T extends object>(keys: T | undefined, a: T, b: T): T => Object.fromEntries((Object.keys(keys ?? {}) as (keyof T & string)[]).filter((key) => key !== 'style' && a[key] !== undefined && !equal(a[key], b[key])).map((key) => [key, a[key]])) as T;
      styles.set(style, (found = { paragraph: differing(place.paragraph, here.props, else_.props), character: differing(place.character, here.text.props, else_.text.props) }));
    }
    return found;
  }

  // From Word 2013 on the spaces of justified lines may get narrower, too, for one more word to fit. LibreOffice has how
  // much with the paragraph.
  #paragraphOf(props: ParagraphProps): XmlElement | undefined {
    const element = writeParagraph(props, this.#writer), { document: { settings }, fromOdf } = this.#shared;
    const shrinks = !fromOdf && element?.attributes['fo:text-align'] === 'justify' && (settings.shrinkSpaces ?? Number(settings.compatibility.compatibilityMode ?? 12) >= 15);
    return shrinks ? withMore(element, { 'loext:word-spacing-minimum': '75%', 'loext:word-spacing-maximum': '133%' }) : element;
  }

  // Some things are one to LibreOffice: a style that says one of them takes the others back if it does not say them too.
  #together(own: ParagraphProps, { props }: ResolvedParagraph): ParagraphProps {
    if (this.#shared.fromOdf) return {};
    return Object.fromEntries(TOGETHER.filter((keys) => keys.some((key) => own[key] !== undefined))
      .flatMap((keys) => keys.filter((key) => own[key] === undefined && props[key]).map((key) => [key, props[key]]))) as ParagraphProps;
  }

  // Borders and the room inside them are beyond the margins in Word, and within them in OpenDocument.
  #within(own: ParagraphProps, { props }: ResolvedParagraph, below: string | undefined): ParagraphProps {
    const { document } = this.#shared;
    if (!document.settings.olderSpacing?.emptySides || !SIDES.some((side) => own[side.border] || (own[side.indent] !== undefined && props[side.border]))) return {};
    const all = { ...props, ...own }, inherited = resolveParagraph(document, { style: below }).props, result: Mutable<ParagraphProps> = {};
    for (const { indent, border } of SIDES) {
      const room = roomIn(all[border]);
      if (own[indent] !== undefined || room !== roomIn(inherited[border])) result[indent] = round((all[indent] ?? 0) - room);
    }
    return result;
  }

  // Automatic space is none at the edges of a text and between the items of a list, and else as much as in HTML.
  #automatic({ props: { spaceBefore, spaceAfter, list } }: ResolvedParagraph, [before, after]: NonNullable<ParagraphExtras['beside']>): ParagraphProps {
    if (spaceBefore !== 'auto' && spaceAfter !== 'auto') return {};
    const { document } = this.#shared, usual = document.settings.compatibility.doNotUseHTMLParagraphAutoSpacing === true ? 5 : 14;
    const space = (other: Block | undefined): number => (!other || (list && isParagraph(other) && resolveParagraph(document, other.props).props.list?.id === list.id) ? 0 : usual);
    return { ...(spaceBefore === 'auto' && { spaceBefore: space(before) }), ...(spaceAfter === 'auto' && { spaceAfter: space(after) }) };
  }

  // In a list that its style is in already a paragraph has the indents of the style there, but in Word those of the list.
  #indents(props: ParagraphProps, resolved: ResolvedParagraph): ParagraphProps {
    if (!props.list || !resolved.level) return {};
    const { document } = this.#shared, { list: _, ...others } = props, plain = resolveParagraph(document, others);
    if (plain.props.list?.id !== resolved.props.list?.id || plain.props.list?.level !== resolved.props.list?.level) return {};
    const result: Mutable<ParagraphProps> = {};
    for (const key of INDENTS) if (props[key] === undefined && !equal(plain.props[key], resolved.props[key])) result[key] = resolved.props[key] ?? 0;
    return result;
  }

  // All stops that hold in a style, for a list of them replaces that of the style below.
  #tabsOf(id: string | undefined): readonly TabStop[] {
    let tabs = this.#tabs.get(id);
    if (!tabs) {
      const { document } = this.#shared;
      tabs = styleSheet(document).chain(id).reduce((below, { paragraph }) => (paragraph?.tabs ? mergeTabs(below, paragraph.tabs) : below), document.defaults.paragraph.tabs ?? []);
      this.#tabs.set(id, tabs);
    }
    return tabs;
  }

  // What LibreOffice counts tab stops from, where a list does not say it.
  #indentOf(id: string | undefined, own?: ParagraphProps): number {
    const { document } = this.#shared, { settings: { tabsFromIndent, olderSpacing }, defaults } = document;
    if (!tabsFromIndent) return 0;
    const { indentStart = 0, borderStart }: ParagraphProps = Object.assign({}, defaults.paragraph, ...styleSheet(document).chain(id).map(({ paragraph }) => paragraph), own);
    return indentStart - (olderSpacing?.emptySides ? roomIn(borderStart) : 0);
  }

  #text(props: CharacterProps, suppressHyphens?: boolean): XmlElement | undefined {
    const element = writeCharacter(props, this.#writer);
    if (suppressHyphens === undefined || !this.#shared.document.settings.hyphenation?.auto) return element;
    return withMore(element ?? xml(TEXT), { 'fo:hyphenate': suppressHyphens ? 'false' : 'true', ...(!suppressHyphens && hyphensOf(this.#shared.document.settings)) });
  }

  // ---- runs ----

  // The styles of a run, from the outside: its character style, and one for the rest.
  run(props: CharacterProps, written: WrittenParagraph): readonly string[] {
    const { named, own } = this.#split(props, written);
    return [named, isEmpty(own) ? undefined : this.character(own)].filter((name) => name !== undefined);
  }
  // The same as one style, for the end of a paragraph, by which its number goes. Undefined if that is the text's.
  // LibreOffice takes it from a span around the whole text, if nothing else is said.
  mark(props: CharacterProps, written: WrittenParagraph, content: readonly Inline[]): string | undefined {
    const { document } = this.#shared, { resolved } = written, { named, own: said } = this.#split(props, written);
    const text = resolved.level && named === undefined && isEmpty(said) ? content.find((inline) => inline.text !== undefined) : undefined, { own: others } = text ? this.#split(text.props, written) : { own: {} };
    const all: CharacterProps = isEmpty(others) ? {} : { ...PLAIN, ...document.defaults.character, ...resolveRun(document, props, resolved).props };
    const own: CharacterProps = isEmpty(others) ? said : Object.fromEntries(Object.keys(others).map((key) => [key, all[key as keyof CharacterProps]]));
    return isEmpty(own) ? named : this.#book.style('text', [writeCharacter(own, this.#writer)], { parent: named });
  }
  #split(props: CharacterProps, { common, resolved, inShape }: WrittenParagraph): { readonly named: string | undefined; readonly own: CharacterProps } {
    const { document, names } = this.#shared, named = names.of('character', props.style), style = named === undefined ? {} : styleSheet(document).character(props.style!);
    const own: Record<string, unknown> = {};
    for (const key in props) if (!APART.has(key) && (Object.hasOwn(style, key) || !equal(common[key as keyof CharacterProps], props[key as keyof CharacterProps]))) setEntry(own, key, props[key as keyof CharacterProps]);
    if (named !== undefined) {
      const { props: all } = resolveRun(document, props, resolved);
      if (inShape) for (const key in style) if (!APART.has(key)) setEntry(own, key, all[key as keyof CharacterProps]);
      for (const key of TOGGLES) if (style[key] !== undefined && props[key] === undefined && (all[key] ?? false) !== style[key]) own[key] = all[key] ?? false;
    }
    return { named, own };
  }
  character = (props: CharacterProps): string | undefined => this.#book.style('text', [writeCharacter(props, this.#writer)]);

  // ---- the named ones ----

  common(): XmlElement[] {
    const { document, names, lists, fromOdf } = this.#shared, { styles, defaults, settings } = document, result: XmlElement[] = [];
    const usual: CharacterProps = { size: 10, ...(!fromOdf && { font: { latin: 'Times New Roman' }, color: { auto: true } }), ...defaults.character }; // none is black for LibreOffice, on black as well
    const hyphens = settings.hyphenation?.auto ? { 'fo:hyphenate': defaults.paragraph.suppressHyphens ? 'false' : 'true', ...hyphensOf(settings) } : {};
    const paragraph = withMore(writeParagraph({ widowControl: true, ...defaults.paragraph }, this.#writer) ?? xml(PARAGRAPH), { 'style:tab-stop-distance': `${settings.defaultTabSize}pt`,
      ...(settings.hyphenation?.auto && isOn(settings.compatibility.useWord2013TrackBottomHyphenation) && {
        'fo:hyphenation-keep': isOn(settings.compatibility.allowHyphenationAtTrackBottom) ? 'auto' : 'page',
      }),
      ...(settings.hyphenation?.consecutive && { 'fo:hyphenation-ladder-count': `${settings.hyphenation.consecutive}` }) });
    result.push(xml('style:default-style', { 'style:family': 'graphic' }, xml(PARAGRAPH, { 'style:text-autospace': 'ideograph-alpha', 'style:line-break': 'strict', 'style:font-independent-line-spacing': 'false' }), writeCharacter(usual, this.#writer)));
    result.push(xml('style:default-style', { 'style:family': 'paragraph' }, paragraph, withMore(writeCharacter(usual, this.#writer) ?? xml(TEXT), hyphens)));
    result.push(xml('style:default-style', { 'style:family': 'table' }, xml('style:table-properties', { 'table:border-model': 'collapsing' })), xml('style:default-style', { 'style:family': 'table-row' }, xml('style:table-row-properties', { 'fo:keep-together': 'auto' })));

    const sheet = styleSheet(document);
    if (!names.has('paragraph', 'Standard')) result.push(xml('style:style', { 'style:name': 'Standard', 'style:family': 'paragraph' }));
    for (const [id, style] of Object.entries(styles)) {
      const type = style.type === 'paragraph' || style.type === 'character' ? style.type : undefined, name = type && names.of(type, id);
      if (!type || name === undefined) continue;
      const shown = names.shown(id), kept = keptElement(style.extra, 'style:style'), chained = sheet.chain(id).length > 1;
      const { list, tabs, ...props } = style.paragraph ?? {}, outline = type === 'paragraph' ? props.outlineLevel ?? (fromOdf ? undefined : headingOf(style.name)) : undefined, numbered = type === 'paragraph' ? lists.ofStyle(style, outline) : undefined;
      const indent = type === 'paragraph' ? this.#indentOf(id) : 0, stops = tabs || indent !== this.#indentOf(chained ? style.basedOn : undefined) ? fromIndent(this.#tabsOf(id), indent) : [];
      result.push(xml('style:style', {
        ...kept?.attributes, 'style:name': name, 'style:display-name': shown === name ? undefined : shown, 'style:family': type === 'character' ? 'text' : 'paragraph', 'style:parent-style-name': chained ? names.of(type, style.basedOn) : undefined,
        'style:next-style-name': type === 'paragraph' ? names.of('paragraph', style.next) : undefined, 'loext:linked-style-name': names.of(type === 'paragraph' ? 'character' : 'paragraph', style.linked),
        'style:default-outline-level': outline === undefined ? undefined : outline < 9 ? outline + 1 : '', ...numbered, 'loext:hidden': style.hidden ? 'true' : undefined,
      },
      type === 'paragraph' && this.#paragraphOf({ ...props, ...this.#together(props, resolveParagraph(document, { style: id })), ...this.#within(props, resolveParagraph(document, { style: id }), chained ? style.basedOn : undefined), ...((tabs || stops.length) && { tabs: stops }) }), this.#text(style.character ?? {}, props.suppressHyphens), kept?.children));
    }
    return result;
  }
}

const hyphensOf = ({ hyphenation: { zone, caps, before = 2, after = 2, word, lastWord } = {} }: Settings): Record<string, string> => ({ 'fo:hyphenation-remain-char-count': `${before}`, 'fo:hyphenation-push-char-count': `${after}`,
  ...(word && { 'loext:hyphenation-word-char-count': `${word}` }),
  ...(zone && { 'loext:hyphenation-zone': `${zone}pt` }), ...(caps === false && { 'loext:hyphenation-no-caps': 'true' }), ...(lastWord === false && { 'loext:hyphenation-no-last-word': 'true' }) });
const fromIndent = (tabs: readonly TabStop[], indent: number): readonly TabStop[] => (indent ? tabs.map((tab) => ({ ...tab, at: round(tab.at - indent) })) : tabs);
const headingOf = (name: string): number | undefined => {
  const level = /^heading ([1-9])$/i.exec(name)?.[1];
  return level === undefined ? undefined : Number(level) - 1;
};

const TOGETHER = [['spaceBefore', 'spaceAfter', 'contextualSpacing'], ['indentStart', 'indentEnd', 'indentFirst']] as const;
const isMarker = (type: string): boolean => /(Start|End)$/.test(type);

function withMore(element: XmlElement | undefined, more: Attributes, child?: XmlElement): XmlElement | undefined {
  const attributes = defined(more) as Record<string, string>;
  if (isEmpty(attributes) && !child) return element;
  const { children = [], attributes: own = {} } = element ?? {};
  return { ...(element ?? xml(PARAGRAPH)), attributes: { ...own, ...attributes }, children: child ? [...children, child] : children };
}

// What all of them say alike
// Of a drawing beside the text it says nothing what the text is like where it is anchored.
export const isFloating = (embed: Embed): boolean => embed.type === 'drawing' && Boolean((embed as InlineDrawing).anchor);

function sharedBy(all: readonly CharacterProps[]): CharacterProps {
  const [first = {}, ...others] = all, result: Record<string, unknown> = {};
  for (const key in first) {
    const value = first[key as keyof CharacterProps];
    if (!APART.has(key) && others.every((props) => props === first || equal(props[key as keyof CharacterProps], value))) setEntry(result, key, value);
  }
  return result;
}

function mergeTabs(below: readonly TabStop[], above: readonly TabStop[]): readonly TabStop[] {
  const places = new Set(above.map(({ at }) => at));
  return [...below.filter(({ at }) => !places.has(at)), ...above].filter(({ align }) => align !== 'clear').sort((a, b) => a.at - b.at);
}

export const isDefault = (document: WordDocument, id: string | undefined): boolean => id === undefined || entryOf(document.styles, id)?.default === true;
