// Paragraphs that say which list they are in → the lists around them that OpenDocument has. A definition is a list style;
// the headings' is text:outline-style, whose numbers need no list. In Word all lists of a definition count together,
// and one that is to start anew says so for each of its levels.
import { entryOf } from '../../core/entries.ts';
import { xml, type XmlElement, type XmlNode } from '../../core/package/xml.ts';
import type { OdfOutput, StyleBook } from '../../core/odf/output.ts';
import { decodeName, encodeName, isName } from '../../core/odf/values.ts';
import { writeCharacter } from '../../core/odf/character.ts';
import { NO_LIST, type CharacterProps } from '../../core/text/properties.ts';
import type { Paragraph } from '../../core/text/text.ts';
import type { ListDefinition, ListLevel, Style, WordDocument } from '../model.ts';
import { definitionOf, LabelCounter, styleSheet, type Label } from '../resolve/index.ts';
import { OUTLINE, writeListStyle } from './lists.ts';
import type { StyleNames } from './write-context.ts';

type Attributes = Readonly<Record<string, string | undefined>>;
interface ListRef { readonly id: string; readonly level: number }

// A definition as one or more lists have it: a list may replace levels of it.
// All looks of one definition count together.
interface Look { readonly name: string; readonly definition: ListDefinition; readonly outline: boolean; readonly counts: string }

export class ListWriter {
  readonly document: WordDocument;
  readonly #fromOdf: boolean;
  readonly #looks = new Map<string, Look>();            // by definition, or by the list that changes it
  readonly #ids: Map<ListDefinition, string>;
  readonly #names = new Set<string>([OUTLINE]);
  readonly #common = new Set<Look>();                   // used by styles, or on master pages
  readonly #inText = new Set<Look>();
  readonly #outline: string | undefined;                // the id of the definition for headings

  constructor(document: WordDocument, fromOdf: boolean) {
    this.#fromOdf = fromOdf;
    this.document = document;
    this.#ids = new Map(Object.entries(document.listDefinitions).map(([id, definition]) => [definition, id]));
    this.#outline = fromOdf ? (OUTLINE in document.listDefinitions ? OUTLINE : undefined) : this.#findOutline();
    for (const [id, definition] of Object.entries(document.listDefinitions)) {
      if (definition.numberingStyle && !definition.levels.length) continue;
      const outline = id === this.#outline, name = definition.name ?? entryOf(document.styles, definition.styleLink ?? '')?.name;
      this.#looks.set(id, { name: outline ? OUTLINE : this.#nameOf(name ?? `WWNum${id}`, fromOdf ? id : undefined), definition: name === definition.name ? definition : { ...definition, name: name! }, outline, counts: id });
    }
  }

  #findOutline(): string | undefined {
    const { styles } = this.document, sheet = styleSheet(this.document);
    for (let level = 0; level < 9; level++) {
      const id = Object.keys(styles).find((one) => entryOf(styles, one)!.type === 'paragraph' && entryOf(styles, one)!.name.toLowerCase() === `heading ${level + 1}`), list = id === undefined ? undefined : sheet.chain(id).findLast(({ paragraph }) => paragraph?.list !== undefined)?.paragraph?.list;
      const definition = list?.id ? definitionOf(this.document, list.id) : undefined;
      if (definition && list!.level === level) return this.#ids.get(definition);
    }
    return undefined;
  }
  #nameOf(wanted: string, own?: string): string {
    const name = own !== undefined && isName(own) ? own : encodeName(wanted);
    let free = name;
    for (let i = 2; this.#names.has(free); i++) free = `${name}_${i}`;
    this.#names.add(free);
    return free;
  }

  look(list: string | undefined): Look | undefined {
    if (!list || list === NO_LIST.id && !(list in this.document.lists)) return undefined;
    const definition = definitionOf(this.document, list), id = definition && this.#idOf(definition), look = id === undefined ? undefined : this.#looks.get(id);
    const { overrides = {} } = entryOf(this.document.lists, list) ?? {};
    if (!look || !Object.values(overrides).some(({ level }) => level)) return look;
    const key = `${id} ${list}`;
    let own = this.#looks.get(key);
    if (!own) {
      const levels = look.definition.levels.map((level, i): ListLevel => {
        const above = overrides[i]?.level;
        return above ? { ...above, ...(level.start !== undefined && { start: level.start }) } : level;
      });
      this.#looks.set(key, (own = { name: this.#nameOf(`${look.name}_${list}`), definition: { ...look.definition, levels }, outline: false, counts: look.counts }));
    }
    return own;
  }
  // Word has definitions for lists that the document says nothing of. Here they need one, too.
  #idOf(definition: ListDefinition): string {
    const known = this.#ids.get(definition);
    if (known !== undefined) return known;
    const id = `own ${this.#ids.size}`;
    this.#ids.set(definition, id);
    this.#looks.set(id, { name: this.#nameOf('List'), definition, outline: false, counts: id });
    return id;
  }
  use(look: Look, inText: boolean): void {
    (inText ? this.#inText : this.#common).add(look);
  }

  isOutline = (definition: string): boolean => definition === this.#outline;

  // Whether headings of this level have numbers by themselves.
  numbersHeadings = (level: number): boolean => Boolean(this.#outline !== undefined && this.#looks.get(this.#outline)?.definition.levels[level]?.text);

  // What a paragraph style says of its list.
  ofStyle(style: Style, outline: number | undefined): Attributes {
    const list = style.paragraph?.list;
    if (list === undefined) return outline !== undefined && outline < 9 && this.numbersHeadings(outline) && !this.#inherits(style) ? { 'style:list-style-name': '' } : {};
    const look = this.look(list?.id || this.#inherits(style));
    if (!list || !look) return list === null || list.id === NO_LIST.id ? { 'style:list-style-name': '' } : {};
    this.#common.add(look);
    if (look.outline && (outline === undefined || outline === list.level)) return { 'style:default-outline-level': String(list.level + 1) };
    return { 'style:list-style-name': look.name, 'style:list-level': list.level ? String(list.level + 1) : undefined };
  }
  // The list of the styles below it
  #inherits({ basedOn }: Style): string | undefined {
    return styleSheet(this.document).chain(basedOn).findLast(({ paragraph }) => paragraph?.list !== undefined)?.paragraph?.list?.id;
  }

  // The list styles: those of the document, and what goes with its other automatic styles. What the numbers look like
  // LibreOffice only knows from common styles.
  styles(out: OdfOutput, book: StyleBook, names: StyleNames): XmlElement[] {
    const common: XmlElement[] = [], writer = { font: (family: string) => out.font(family), rgb: out.rgb.bind(out) }, known = new Map<string, string>();
    const label = ({ style: id, ...look }: CharacterProps): string | undefined => {
      const parent = names.of('character', id), looks = this.#fromOdf ? undefined : writeCharacter(look, writer), key = JSON.stringify([parent, looks]);
      if (!looks) return parent;
      let name = known.get(key);
      if (name === undefined) {
        known.set(key, (name = names.free('character', `ListLabel_20_${known.size + 1}`)));
        common.push(xml('style:style', { 'style:name': name, 'style:display-name': decodeName(name), 'style:family': 'text', 'style:parent-style-name': parent }, looks));
      }
      return name;
    };
    for (const look of this.#looks.values()) {
      const { name, definition, outline } = look, element = writeListStyle(definition, outline ? undefined : name, out, label);
      if (!outline && this.#inText.has(look) && !this.#common.has(look) && definition.name === undefined) book.elements.push(element);
      else common.push(element);
    }
    return common;
  }
}

// ---- the lists in a text ----

export interface ListPlace { readonly look: Look; readonly level: number; readonly start?: number; readonly fresh: boolean }

// The last list of those that count together: what its levels are at in a program that reads the file. Undefined: before their start.
interface Run { id?: string; readonly list: string; readonly numbers: readonly (number | undefined)[] }

// Where the lists of one text are with their counting. The numbers are to be those that they have here (`LabelCounter`): where
// the format would come to others, as levels always begin anew there below another number, and lists that share a count
// only do so if they say it, the place in the list says its number.
export class Numbering {
  readonly #lists: ListWriter;
  readonly #inText: boolean;
  readonly #counter: LabelCounter;
  readonly #runs = new Map<string, Run>();

  constructor(lists: ListWriter, inText: boolean) {
    this.#lists = lists;
    this.#inText = inText;
    this.#counter = new LabelCounter(lists.document);
  }

  // For another text: notes, headers and text boxes count by themselves.
  another = (): Numbering => new Numbering(this.#lists, this.#inText);

  // All paragraphs of the text go by here, one after the other.
  labelOf = (block: Paragraph): Label | undefined => this.#counter.next(block).label;

  // Undefined if it is in no list that there is, or has no say in it.
  place(list: ListRef | null | undefined, label: Label | undefined): ListPlace | undefined {
    const look = this.#lists.look(list?.id), levels = look?.definition.levels ?? [];
    if (!list || !label || !look || !levels[list.level]) return undefined;
    this.#lists.use(look, this.#inText);
    const { level } = list, { numbers } = label, known = this.#runs.get(look.counts), startOf = (at: number): number => levels[at]?.start ?? 0;
    const counted = (at: number): boolean => !/^(bullet|none)$/.test(levels[at]?.format ?? 'none');
    const after = (before: readonly (number | undefined)[]): readonly number[] => numbers.map((_, at) => { const own = before[at]; return own === undefined ? startOf(at) : at === level ? own + 1 : own; });
    const isSame = (others: readonly number[], until: number): boolean => numbers.every((number, at) => at > until || number === others[at] || !counted(at));
    const goesOn = after(known?.numbers ?? []), anew = after([]);
    // Bullets need not go on: each list of them is one by itself.
    const isOther = known !== undefined && known.list !== list.id && level === 0 && !counted(0);
    const fresh = !known || (!look.outline && (isOther || (!isSame(goesOn, level) && (isSame(anew, level) || (!isSame(goesOn, level - 1) && isSame(anew, level - 1))))));
    const start = isSame(fresh ? anew : goesOn, level) ? undefined : numbers[level]!;
    this.#runs.set(look.counts, { ...(known?.id !== undefined && { id: known.id }), list: list.id, numbers });
    return { look, level, fresh, ...(start !== undefined && { start }) };
  }

  // Behind deleted paragraphs, which have a numbering for themselves. LibreOffice counts those of the outline among the others.
  passOver(deleted: Numbering): void {
    for (const [counts, { list }] of deleted.#runs) if (this.#lists.isOutline(counts)) this.#runs.set(counts, { ...this.#runs.get(counts), list, numbers: Array<number>(9).fill(Number.NaN) });
  }

  last = ({ counts }: Look): string | undefined => this.#runs.get(counts)?.id;
  opened({ counts }: Look, id: string): void {
    this.#runs.get(counts)!.id = id;
  }
}

interface Item { readonly attributes: Attributes; readonly children: XmlNode[]; inner?: Level | undefined }
interface Level { readonly attributes: Attributes; readonly items: Item[] }

// Puts paragraphs one after the other into lists within lists.
export class ListNest {
  readonly #numbering: Numbering;
  readonly #id: () => string;
  #look: Look | undefined;
  #top: Level | undefined;

  constructor(numbering: Numbering, id: () => string) {
    this.#numbering = numbering;
    this.#id = id;
  }

  // The finished list before it, if it cannot go on with this paragraph.
  add({ look, level, start, fresh }: ListPlace, element: XmlElement): XmlElement | undefined {
    const done = look !== this.#look || fresh ? this.end() : undefined;
    if (!this.#top) {
      // In LibreOffice the first list of the outline counts with the headings, and others only if they go on after it.
      const id = this.#id();
      this.#top = { attributes: { 'xml:id': id, 'text:style-name': look.name, 'text:continue-list': fresh ? undefined : this.#numbering.last(look) }, items: [] };
      this.#look = look;
      this.#numbering.opened(look, id);
    }
    let list = this.#top;
    for (let i = 0; i < level; i++) {
      if (!list.items.length) list.items.push({ attributes: {}, children: [] });
      const item = list.items.at(-1)!;
      list = item.inner ??= { attributes: {}, items: [] };
    }
    list.items.push({ attributes: { 'text:start-value': start === undefined ? undefined : String(start) }, children: [element] });
    return done;
  }

  end(): XmlElement | undefined {
    const top = this.#top;
    this.#top = this.#look = undefined;
    return top && build(top);
  }
}

const build = ({ attributes, items }: Level): XmlElement =>
  xml('text:list', attributes, items.map((item) => xml('text:list-item', item.attributes, item.children, item.inner && build(item.inner))));
