// The styles of an OpenDocument text as Word has them. An automatic style stands for formatting done by hand: what is in
// it goes to the paragraphs and runs that name it. The two applications differ in how things add up, which is evened out
// here: tab stops replace those of the style below, and count from the indent; East Asian text has a look of its own;
// and in Word, bold by a character style within a bold paragraph turns it off.
import { entryOf, setEntry } from '../../core/entries.ts';
import { roomIn } from '../../core/odf/borders.ts';
import { eastAsianProps } from '../../core/odf/asian.ts';
import { readCharacter, readPosition } from '../../core/odf/character.ts';
import type { OdfFile } from '../../core/odf/package.ts';
import { readParagraph, readTabs } from '../../core/odf/paragraph.ts';
import type { OdfStyle, OdfStyles } from '../../core/odf/styles.ts';
import { characterReader } from '../../core/odf/text.ts';
import { defined, integer, length, round, type Attributes, type Mutable } from '../../core/odf/values.ts';
import { child, elements, serialize, xml, type XmlElement } from '../../core/package/xml.ts';
import type { CharacterProps, ParagraphProps, TabStop } from '../../core/text/properties.ts';
import { isEmpty } from '../../core/text/text.ts';
import type { Style, WordDocument } from '../model.ts';
import { mergeCharacter, mergeParagraph } from '../resolve/merge.ts';
import { ListBook, OUTLINE } from './lists.ts';
import { numbered, toOdfName, toWordName } from './names.ts';
import { beyond, PLAIN, PLAIN_PARAGRAPH, takenBack } from '../../core/odf/plain.ts';

export const PARAGRAPH = 'style:paragraph-properties', TEXT = 'style:text-properties', STANDARD = 'Standard', NORMAL = 'Normal';

// All that a paragraph's style comes to.
export interface ParagraphLook {
  readonly style: string | undefined;      // the named one
  readonly outline?: number;               // the level of the heading that style is, from 0
  readonly props: ParagraphProps;          // by hand
  readonly character: CharacterProps;      // for all runs in it
  readonly below: CharacterProps;          // what the named style and those under it say
  readonly attributes: Attributes;         // all that hold for it, of its characters
  readonly paragraph: Attributes;          // and of the paragraph
  readonly hard: Attributes;               // those of the paragraph set by hand
  readonly masterPage?: string;
  readonly pageNumber?: number;
  readonly breakBefore?: string;
  readonly breakAfter?: string;
  readonly dropCap?: XmlElement;
  readonly room?: number;                  // that its borders take before the text
  readonly listStyle?: string;             // the list style that its named style goes with
}
interface SpanLook { readonly style?: string; readonly named: CharacterProps; readonly own: CharacterProps; readonly attributes: Attributes }

const TOGGLES = ['bold', 'boldComplex', 'italic', 'italicComplex', 'emboss', 'engrave', 'shadow', 'hidden'] as const;
const DROPPED = new Set(['style:name', 'style:display-name', 'style:family', 'style:parent-style-name', 'style:next-style-name', 'style:linked-style-name', 'style:default-outline-level', 'style:list-style-name', 'style:list-level', 'style:master-page-name', 'loext:linked-style-name', 'loext:hidden', 'style:hidden']);

const BORDERS = ['borderTop', 'borderBottom', 'borderStart', 'borderEnd'] as const, BOX = /^(fo|loext):(border|padding)|^style:border-line-width/;
const isBoxed = (attributes: Attributes): boolean => Object.keys(attributes).some((name) => BOX.test(name));
const readBox = (attributes: Attributes, children: XmlElement['children'] = []): ParagraphProps => readParagraph({ ...xml(PARAGRAPH, attributes), children });

export class StyleReader {
  readonly lists: ListBook;
  readonly #styles: OdfStyles;             // of this part of the file
  readonly #standard: typeof STANDARD | typeof NORMAL; // what paragraphs have that name no style. Word's own files have no Standard, but Normal
  readonly #file: OdfFile;
  readonly #relative: boolean;             // tab stops count from the indent
  readonly #hyphenates: boolean;
  readonly #bordersOutside: boolean;       // of the margins, as in Word
  readonly #looks = new Map<OdfStyle | undefined, ParagraphLook>();
  readonly #spans = new Map<string, SpanLook>();
  #known: Readonly<Record<string, Style>> = {};

  constructor(file: OdfFile, styles: OdfStyles, lists: ListBook, options: { readonly relativeTabs: boolean; readonly hyphenates: boolean; readonly bordersOutside: boolean }) {
    this.#file = file;
    this.#styles = styles;
    const normal = styles.find('paragraph', NORMAL);
    this.#standard = normal && normal.parent === undefined && !styles.find('paragraph', STANDARD) ? NORMAL : STANDARD;
    this.lists = lists;
    this.#relative = options.relativeTabs;
    this.#hyphenates = options.hyphenates;
    this.#bordersOutside = options.bordersOutside;
  }

  // The ids of named styles: their names in the file. Paragraph and character styles may have the same one there.
  idOf(family: 'paragraph' | 'text', name: string | undefined): string | undefined {
    const style = this.#named(this.#styles.find(family, name));
    return style && characterId(family, style.name, this.#styles);
  }
  #named(style: OdfStyle | undefined): OdfStyle | undefined {
    return this.#styles.chain(style).findLast(({ automatic }) => !automatic);
  }

  character(element: XmlElement | undefined, size?: number): CharacterProps {
    return readCharacter(element, characterReader({ styles: this.#styles }, size, false));
  }

  // ---- paragraphs ----

  look(name: string | undefined): ParagraphLook {
    const style = this.#styles.find('paragraph', name) ?? this.#styles.find('paragraph', this.#standard);
    let look = this.#looks.get(style);
    if (!look) this.#looks.set(style, (look = this.#read(style)));
    return look;
  }

  // The same for text in shapes. `base` is what the shape says for it.
  inShape(name: string | undefined, base: CharacterProps | undefined): ParagraphLook {
    const look = this.look(name), named = this.#named(this.#styles.find('paragraph', name)), list = named ? undefined : this.listOf(undefined);
    let below = this.#plain.get(look);
    if (!below) {
      const element = child(this.#styles.default('graphic'), TEXT), defaults = { ...PLAIN, ...this.character(element), ...this.character(child(this.#styles.default('paragraph'), TEXT)) }, standard = named ?? this.#styles.find('paragraph', this.#standard);
      const usual = mergeParagraph(PLAIN_PARAGRAPH, readParagraph(child(this.#styles.default('paragraph'), PARAGRAPH)));
      const paragraph = this.#styles.chain(standard).reduce((props, { element }) => mergeParagraph(props, readParagraph(child(element, PARAGRAPH))), usual);
      const character = { ...defaults, ...look.below };
      this.#plain.set(look, (below = { character, paragraph, taken: named ? {} : takenBack(character, defaults), takenParagraph: named ? {} : { ...takenBack(paragraph, usual), ...(list && { list: null }) } }));
    }
    const { tabs, ...props } = { ...below.takenParagraph, ...look.props };
    return { ...look, props: { ...beyond(props, below.paragraph), ...(tabs && { tabs }) }, character: beyond([base ?? {}, look.character].reduce(mergeCharacter, below.taken), below.character) };
  }
  readonly #plain = new WeakMap<ParagraphLook, { readonly character: CharacterProps; readonly paragraph: ParagraphProps; readonly taken: CharacterProps; readonly takenParagraph: ParagraphProps }>();

  #read(style: OdfStyle | undefined): ParagraphLook {
    const styles = this.#styles, chain = styles.chain(style), named = this.#named(style), byHand = chain.filter(({ automatic }) => automatic);
    const size = length(styles.attributes(named, TEXT, 'paragraph')['fo:font-size']);
    const own = byHand.map(({ element }) => child(element, PARAGRAPH)), props: Mutable<ParagraphProps> = own.map(readParagraph).reduce(mergeParagraph, {});
    const character = byHand.map(({ element }) => this.character(child(element, TEXT), size)).reduce(mergeCharacter, {});
    const { hard, last } = { hard: Object.assign({}, ...own.map((element) => element?.attributes)) as Attributes, last: chain.findLast(({ element }) => element.attributes['style:master-page-name'] !== undefined) };
    delete props.pageBreakBefore;          // breaks are up to the text
    const tabs = byHand.length ? this.#tabs(style, named) : undefined, hyphens = this.#hyphens(byHand);
    if (tabs) props.tabs = tabs;
    else delete props.tabs;
    if (hyphens !== undefined) props.suppressHyphens = hyphens;
    const paragraph = styles.attributes(style, PARAGRAPH, 'paragraph'), room = byHand.length ? this.#box(props, style, named, hard, own.at(-1)) : this.#roomOf(readBox(paragraph)).indentStart, number = integer(paragraph['style:page-number']), outline = this.#outlineOf(named);
    const cap = styles.properties(style, PARAGRAPH, 'paragraph').map((element) => child(element, 'style:drop-cap')).findLast((element) => element !== undefined);
    const listStyle = styles.chain(named).map(({ element }) => element.attributes['style:list-style-name']).findLast((list) => list !== undefined);
    const masterPage = last?.element.attributes['style:master-page-name'];
    return {
      style: named && named.name !== this.#standard ? named.name : undefined, ...(outline !== undefined && { outline }), props, character, below: this.#below(named), attributes: styles.attributes(style, TEXT, 'paragraph'), paragraph, hard,
      ...(masterPage && { masterPage }), ...(number !== undefined && { pageNumber: number }), ...(paragraph['fo:break-before'] && { breakBefore: paragraph['fo:break-before'] }), ...(paragraph['fo:break-after'] && { breakAfter: paragraph['fo:break-after'] }),
      ...(cap && (integer(cap.attributes['style:lines']) ?? 1) > 1 && { dropCap: cap }), ...(listStyle && { listStyle }), ...(room && { room }),
    };
  }

  // What the borders come to: each of their attributes is inherited for itself. They and the room inside them are within the
  // margins, and in Word beyond them.
  #box(props: Mutable<ParagraphProps>, style: OdfStyle | undefined, below: OdfStyle | undefined, hard: Attributes, element: XmlElement | undefined): number {
    const [own, inherited] = [style, below].map((one) => this.#styles.attributes(one, PARAGRAPH, 'paragraph')) as [Attributes, Attributes];
    if (!isBoxed(own) && !isBoxed(inherited)) return 0;
    const box = readBox(own, element?.children), room = this.#roomOf(box), before = readBox(inherited), taken = this.#roomOf(before);
    if (isBoxed(hard)) for (const side of BORDERS) if (box[side]) props[side] = box[side];
    for (const side of ['indentStart', 'indentEnd'] as const) {
      const all = round((box[side] ?? 0) + room[side]), other = round((before[side] ?? 0) + taken[side]);
      if (all !== other || (props[side] !== undefined && room[side] === taken[side])) props[side] = all;
      else delete props[side];
    }
    return room.indentStart;
  }
  #roomOf = ({ borderStart, borderEnd }: ParagraphProps): Record<'indentStart' | 'indentEnd', number> => (this.#bordersOutside ? { indentStart: 0, indentEnd: 0 } : { indentStart: roomIn(borderStart), indentEnd: roomIn(borderEnd) });

  #below(named: OdfStyle | undefined): CharacterProps {
    return [this.#styles.default('paragraph'), ...this.#styles.chain(named).map(({ element }) => element)].map((element) => this.character(child(element, TEXT))).reduce(mergeCharacter, {});
  }

  #hyphens(layers: readonly OdfStyle[]): boolean | undefined {
    const said = this.#hyphenates ? layers.map(({ element }) => child(element, TEXT)?.attributes['fo:hyphenate']).findLast((value) => value !== undefined) : undefined;
    return said === undefined ? undefined : said !== 'true';
  }

  // The stops that this style has over those of the one below it, counted from the margin.
  #tabs(style: OdfStyle | undefined, below: OdfStyle | undefined): readonly TabStop[] | undefined {
    const [all, inherited] = [this.#allTabs(style), this.#allTabs(below)], same = (a: TabStop, b: TabStop): boolean => a.at === b.at && a.align === b.align && a.leader === b.leader;
    const cleared = inherited.filter(({ at }) => !all.some((tab) => tab.at === at)).map(({ at }): TabStop => ({ at, align: 'clear' }));
    const added = all.filter((tab) => !inherited.some((one) => same(one, tab)));
    return cleared.length || added.length ? [...cleared, ...added].sort((a, b) => a.at - b.at) : undefined;
  }
  #allTabs(style: OdfStyle | undefined): readonly TabStop[] {
    const tabs = this.#styles.properties(style, PARAGRAPH, 'paragraph').map(readTabs).findLast((found) => found !== undefined) ?? [];
    const indent = this.#relative ? length(this.#styles.attributes(style, PARAGRAPH, 'paragraph')['fo:margin-left']) ?? 0 : 0;
    return indent ? tabs.map((tab) => ({ ...tab, at: round(tab.at + indent) })) : tabs;
  }

  // ---- runs ----

  #span(name: string): SpanLook {
    let look = this.#spans.get(name);
    if (!look) {
      const styles = this.#styles, style = styles.find('text', name), named = this.#named(style), id = named && characterId('text', named.name, styles), chain = styles.chain(style);
      const of = (layers: readonly OdfStyle[]): CharacterProps => layers.map(({ element }) => this.character(child(element, TEXT))).reduce(mergeCharacter, {});
      look = {
        ...(id && { style: id }), named: of(chain.filter(({ automatic }) => !automatic)), own: of(chain.filter(({ automatic }) => automatic)), attributes: Object.assign({}, ...chain.map(({ element }) => child(element, TEXT)?.attributes)),
      };
      this.#spans.set(name, look);
    }
    return look;
  }

  // The formatting in a span: that around it, the span's named style over that, and what was done by hand on top. `outer`
  // are the named styles of the spans around it.
  span(name: string | undefined, props: CharacterProps, below: CharacterProps): CharacterProps {
    if (!name) return props;
    const { style, named, own, attributes: { 'style:text-position': position } } = this.#span(name);
    let result = props;
    if (style !== undefined && style !== props.style) {
      const outer = props.style === undefined ? undefined : this.#namedById(props.style), kept: Mutable<CharacterProps> = { ...outer, ...props };
      // What the named style says holds over what is around it, so that must not be there as if done by hand.
      for (const key in named) delete kept[key as keyof CharacterProps];
      const fonts = props.font && named.font && Object.fromEntries(Object.entries({ ...outer?.font, ...props.font }).filter(([script]) => !Object.hasOwn(named.font!, script)));
      if (fonts && !isEmpty(fonts)) kept.font = fonts;
      delete kept.extra;
      if (props.extra) kept.extra = props.extra;
      // There what the style says is switched by the paragraph's own style, not set.
      for (const key of TOGGLES) if (named[key] !== undefined && below[key] === true) kept[key] = named[key];
      if (named.caps && below.caps === named.caps) kept.caps = named.caps;
      if (named.strike === 'single' && below.strike === 'single') kept.strike = 'single';
      result = { ...kept, style };
    }
    if (!isEmpty(own)) {
      const { script, raise, ...others } = own, isRaised = (raise ?? script) !== undefined;
      const at = isRaised && own.size === undefined && position ? readPosition(position, named.size ?? props.size ?? below.size) : { ...(script && { script }), ...(raise !== undefined && { raise }) };
      result = { ...mergeCharacter(result, { ...others, ...at }) };  // one of its own, for `origins`
    }
    if (result !== props) this.#origins.set(result, { below: props, attributes: () => this.#span(name).attributes });
    return result;
  }
  // What an automatic style of a span says itself
  ownOf = (name: string): CharacterProps => this.#span(name).own;
  #namedById(id: string): CharacterProps | undefined {
    for (const { style, named } of this.#spans.values()) if (style === id) return named;
    return undefined;
  }

  // What East Asian text has instead of the size and weight of these properties, which are of a paragraph or came from
  // `span`. Only few files have such text, so the attributes are put together when they are asked for.
  readonly #origins = new WeakMap<CharacterProps, { readonly below?: CharacterProps; readonly attributes: () => Attributes }>();
  readonly #others = new WeakMap<CharacterProps, { readonly props: CharacterProps | undefined }>();

  begin(props: CharacterProps, { attributes }: ParagraphLook): void {
    this.#origins.set(props, { attributes: () => attributes });
  }
  eastAsian(props: CharacterProps): CharacterProps | undefined {
    let known = this.#others.get(props);
    if (!known) {
      const layers: Attributes[] = [];
      for (let origin = this.#origins.get(props); origin; origin = origin.below && this.#origins.get(origin.below)) layers.unshift(origin.attributes());
      this.#others.set(props, (known = { props: eastAsianProps(Object.assign({}, ...layers)) }));
    }
    return known.props;
  }

  // ---- all of the named ones ----

  // The level of the headings that a style is for, from 0. The old files leave it out for those that every application has.
  #outlineOf(style: OdfStyle | undefined): number | undefined {
    const said = this.#styles.chain(style).map(({ element }) => element.attributes['style:default-outline-level']).findLast((value) => value !== undefined);
    const level = integer(said ?? /^heading (\d+)$/i.exec(style?.displayName ?? '')?.[1]) ?? 0;
    return level > 0 && level < 10 ? level - 1 : undefined;
  }

  read(): Pick<WordDocument, 'styles' | 'defaults'> {
    const styles = this.#styles, result: Record<string, Style> = {}, outline = this.lists.define(withNumbers(styles.default('text:outline-style')), true);
    const fallback = styles.default('paragraph'), base = readParagraph(child(fallback, PARAGRAPH)), hyphens = this.#hyphenates ? child(fallback, TEXT)?.attributes['fo:hyphenate'] !== 'true' : undefined;
    for (const style of styles.common('paragraph')) {
      const { attributes } = style.element, own = readParagraph(child(style.element, PARAGRAPH)), below = this.#styles.find('paragraph', style.parent), props: Mutable<ParagraphProps> = own;
      const tabs = this.#tabs(style, below), level = integer(attributes['style:default-outline-level']), list = attributes['style:list-style-name'], suppressed = this.#hyphens([style]);
      this.#box(props, style, below, child(style.element, PARAGRAPH)?.attributes ?? {}, child(style.element, PARAGRAPH));
      if (tabs) props.tabs = tabs;
      else delete props.tabs;
      if (suppressed !== undefined) props.suppressHyphens = suppressed;
      if (level && level > 0 && level < 10) props.outlineLevel = level - 1;
      else if (attributes['style:default-outline-level'] !== undefined && this.#outlineOf(below) !== undefined) props.outlineLevel = 9;
      const definition = list === OUTLINE ? outline : list ? this.lists.define(styles.named('text:list-style', list), true) : undefined;
      if (definition) props.list = { id: definition, level: Math.max(0, (integer(attributes['style:list-level']) ?? level ?? 1) - 1) };
      else if (list === '') props.list = null;
      else if (level && outline && level <= 10 && this.lists.level(outline, level - 1)) props.list = { id: outline, level: level - 1 };
      setEntry(result, style.name, this.#style(style, 'paragraph', props));
    }
    result[this.#standard] = { ...(result[this.#standard] ?? { type: 'paragraph', name: 'Normal' }), default: true };
    for (const style of styles.common('text')) setEntry(result, characterId('text', style.name, styles), this.#style(style, 'text'));
    for (const list of styles.commonLists) this.lists.define(list, true);
    const { pageBreakBefore: _, defaultTabSize: __, ...paragraph } = { ...base, ...(hyphens && { suppressHyphens: true }) };
    this.#known = result;
    // What an application has where a file says nothing is something else in Word.
    return { styles: result, defaults: { character: { size: 12, ...this.character(child(fallback, TEXT)) }, paragraph: mergeParagraph({ widowControl: false }, paragraph) } };
  }

  // The list that a style puts its paragraphs in, if any.
  listOf(id: string | undefined): NonNullable<ParagraphProps['list']> | undefined {
    for (let style = entryOf(this.#known, id ?? this.#standard), depth = 0; style && depth < 100; style = entryOf(this.#known, style.basedOn ?? ''), depth++) {
      const list = style.paragraph?.list;
      if (list !== undefined) return list ?? undefined;
    }
    return undefined;
  }

  // The named ones, as the reader of the other part of the file found them.
  know(styles: Readonly<Record<string, Style>>): void {
    this.#known = styles;
  }

  // A file may have a style of its own that is called like one that every application has, but by the name it has in Word:
  // Normal, beside Standard. Then it has another name here, for in Word they would be one.
  #nameOfOwn(family: string, name: string): string {
    const names = new Set([...this.#styles.common(family)].map(({ displayName }) => displayName)), theirs = toOdfName(family, name);
    if (!names.has(theirs) && theirs !== this.#standard) return name;
    for (let n = 2; ; n++) if (!names.has(numbered(name, n))) return numbered(name, n);
  }

  #style(style: OdfStyle, family: 'paragraph' | 'text', paragraph?: ParagraphProps): Style {
    const { attributes } = style.element, { 'style:next-style-name': next, 'style:linked-style-name': linked = attributes['loext:linked-style-name'] } = attributes, below = this.#styles.find(family, style.parent);
    const character = this.character(child(style.element, TEXT), length(this.#styles.attributes(below, TEXT, family)['fo:font-size'])), other = family === 'text' ? 'paragraph' : 'text';
    const given = toWordName(family, style.displayName), isOwn = style.name !== this.#standard && toOdfName(family, given) !== style.displayName;
    const rest = Object.fromEntries([...Object.entries(attributes).filter(([name]) => !DROPPED.has(name) && !name.startsWith('xmlns')), ...(isOwn ? [['style:display-name', style.displayName]] : [])]), maps = [...elements(style.element, 'style:map')];
    return defined<Style>({
      type: family === 'text' ? 'character' : 'paragraph', name: isOwn ? this.#nameOfOwn(family, given) : given, basedOn: below && characterId(family, below.name, this.#styles), next: next && next !== style.name && this.#styles.find('paragraph', next) ? next : undefined,
      linked: linked && this.#styles.find(other, linked) ? characterId(other, linked, this.#styles) : undefined, hidden: (attributes['loext:hidden'] ?? attributes['style:hidden']) === 'true' ? true : undefined,
      character: isEmpty(character) ? undefined : character, paragraph: paragraph && !isEmpty(paragraph) ? paragraph : undefined,
      extra: Object.keys(rest).length || maps.length ? serialize(xml('style:style', rest, maps)) : undefined,
    });
  }
}

const characterId = (family: string, name: string, styles: OdfStyles): string => (family === 'text' && styles.find('paragraph', name) ? `${name}-text` : name);

// The outline's list style, if headings have numbers at all.
function withNumbers(style: XmlElement | undefined): XmlElement | undefined {
  for (const { attributes } of elements(style)) if (attributes['style:num-format'] || attributes['style:num-prefix'] || attributes['style:num-suffix'] || attributes['loext:num-list-format']) return style;
  return undefined;
}
