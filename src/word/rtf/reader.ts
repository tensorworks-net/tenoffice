// The machine that reads RTF. It goes through the tokens and keeps, on a stack of its own, what every open group has:
// the formatting, and what its contents are for (its `Destination`). What the control words mean is in the tables that
// it asks: words.ts for the text, the other files for the tables at the start of the document.
import type { DocumentProperties, ReadOptions } from '../../core/document/document.ts';
import { Allowance } from '../../core/limits.ts';
import type { Hyperlink } from '../../core/text/properties.ts';
import type { Fill } from '../../core/drawing/model.ts';
import type { Theme } from '../../core/drawing/theme.ts';
import type { Inline, RichText } from '../../core/text/text.ts';
import type { Comment, FontInfo, List, ListDefinition, ListLevel, MathEmbed, PageVariants, Style } from '../model.ts';
import { codepageOf, decode, isTwoByte, SYMBOL_PAGE } from './charsets.ts';
import type { RawCharacter } from './character.ts';
import type { Mutable } from './codec.ts';
import type { Font, ReadContext, Side } from './context.ts';
import type { Color } from '../../core/color.ts';
import type { Field } from './fields.ts';
import type { RawList, RawOverride } from './lists.ts';
import type { PendingComment } from './notes.ts';
import { OldLists } from './old-lists.ts';
import type { RawParagraph } from './paragraph.ts';
import { ByteBuffer, CLOSE, END, HEX, OPEN, Scanner, SYMBOL, TEXT, WORD } from './scanner.ts';
import type { Destination, Group } from './destination.ts';
import { RtfPictures, type ObjectHere } from './pictures.ts';
import type { RawShape } from './shapes.ts';
import type { NumberPlace } from './page-number.ts';
import type { RawSection } from './section.ts';
import { NEW_DOCUMENT, type RawDocument } from './settings.ts';
import type { Story } from './story.ts';
import type { RawStyle } from './styles.ts';
import { NEW_ROW, type RawCell, type RawRow } from './table-props.ts';

export type Lookup = (reader: Reader, name: string, value: number | undefined) => boolean;

// What a control word begins; null if it is to be passed over with its group, undefined if it begins nothing.
export type Enter = (reader: Reader, name: string, value: number | undefined) => Destination | null | undefined;

export class Reader implements ReadContext {
  readonly options: ReadOptions;
  readonly room: Allowance;                // for paragraphs: one is a word of four letters
  readonly scanner: Scanner;
  readonly #pending = new ByteBuffer();
  readonly #groups: Group[] = [];
  readonly #enter: Enter;
  group: Group;
  #skip = 0;                               // characters that are still to be passed over
  #isOptional = false;                     // \* was just read

  // What the tables at the start say.
  readonly fonts = new Map<number, Font>();
  readonly colors: Color[] = [];
  readonly styleIds = new Map<string, string>(); // by type and number
  readonly authors: string[] = [];
  document: Mutable<RawDocument> = { ...NEW_DOCUMENT };
  readonly lists: Record<string, List> = {};
  readonly listDefinitions: Record<string, ListDefinition> = {};
  readonly fontInfo: Record<string, FontInfo> = {};
  readonly rawLists = new Map<number, RawList>();
  readonly overrides = new Map<number, RawOverride>();
  readonly listPictures: Pick<ListLevel, 'picture' | 'pictureSize'>[] = [];
  readonly rawStyles: RawStyle[] = [];
  readonly pictures: RtfPictures;
  readonly properties: Mutable<DocumentProperties> = {};
  readonly custom: Record<string, string | number | boolean> = {};
  readonly variables: Record<string, string> = {};
  defaultCharacter: RawCharacter | undefined; // what styles start from
  defaultParagraph: RawParagraph | undefined;
  theme: Theme | undefined;

  // What is not undone at the end of a group.
  readonly oldLists = new OldLists(this);
  // The words for it are left out where it is not so, which only means something in files that use them.
  usesSpacing = false;
  sectionBegun = false;
  isBody = true;                           // what is read now is the document's own text
  row: Mutable<RawRow> = { ...NEW_ROW, cells: [] };
  cell: Mutable<RawCell> = {};
  headers: PageVariants = {};
  footers: PageVariants = {};
  numberPlaces: readonly NumberPlace[] = []; // that hold until a section has a header of its own
  readonly numbered = new Map<string, readonly NumberPlace[]>(); // the headers with such a number
  side: Side | undefined;
  inNote = false;
  nested = false;                          // in the definition of a row in a cell
  number: readonly Inline[] | undefined;   // what the file shows as the number of the paragraph
  leader: string | undefined;              // of the tab that comes next
  breakSide: 'left' | 'right' | 'all' | undefined; // of the line break that comes next, which goes on below what floats there

  takePicture: ((media: string, size: { readonly width: number; readonly height: number }) => void) | undefined; // where the next picture goes, if not in the text
  object: ObjectHere | undefined;          // that what is read now shows
  shape: RawShape | undefined;             // that is being read
  readonly themeColors: Color[] = [];      // of shapes
  readonly chains: { readonly drawing: string; readonly id: number; readonly next: number }[] = []; // shapes with text, and in which it goes on
  fieldIn: Field | undefined;              // the field whose code or result comes next

  formulasAt: MathEmbed['display'];        // where in the line the formulas are that come next, if on lines of their own

  // The texts beside the body.
  readonly stories: Record<string, RichText> = {};
  readonly comments: Record<string, Comment> = {};
  readonly commentIds = new Map<string, string>(); // by the numbers that the file gives them
  readonly commentOrder: string[] = [];
  readonly endedComments = new Set<string>();
  readonly parents = new Map<string, string>();
  comment: PendingComment = {};            // what has been said of the one that comes next
  commentCount = 0;
  readonly openMarks = new Map<string, string>(); // ids of the bookmarks and other ranges that have begun
  readonly users: string[] = [];           // who may be allowed to change parts of the document
  readonly separators: Record<string, Record<string, RichText>> = {};
  background: { readonly color?: Color; readonly fill?: Fill } | undefined;
  last: Group | undefined;                 // the one that the whole file is in, when it has ended
  #drawings = 0;
  #markers = 0;

  constructor(data: Uint8Array, options: ReadOptions, story: Story, root: (reader: Reader) => Destination, enter: Enter) {
    this.options = options;
    this.room = new Allowance('elements', options);
    this.pictures = new RtfPictures(undefined, undefined, options.onWarning);
    this.scanner = new Scanner(data);
    this.#enter = enter;
    this.group = { destination: {}, own: false, character: {}, paragraph: {}, section: {}, ownsCharacter: true, ownsParagraph: true, ownsSection: true, story, fallback: 1 };
    this.group.destination = root(this);
  }

  // ---- tokens ----

  // Until the end of the file, which is that of its outermost group: some have other things after it, which nobody is shown.
  run(): void {
    const { scanner } = this;
    for (let token = scanner.next(); token !== END; token = scanner.next()) {
      switch (token) {
        case OPEN: this.#open(); break;
        case CLOSE: if (!this.#close()) return; break;
        case TEXT: this.#text(); break;
        case HEX: this.#byte(scanner.value!); break;
        case SYMBOL: this.#symbol(scanner.value!); break;
        case WORD: this.#word(scanner.name, scanner.value); break;
      }
    }
    this.#flush();
    while (this.#groups.length) this.#close();
  }

  #open(): void {
    this.#flush();
    this.#skip = 0;
    const { group } = this;
    group.ownsCharacter = group.ownsParagraph = group.ownsSection = false;
    this.#groups.push(group);
    this.group = { ...group, own: false };
    const inner = group.destination.open?.();
    if (inner) this.enter(inner);
  }

  #close(): boolean {
    this.#flush();
    this.#skip = 0;
    this.#isOptional = false;
    const closed = this.group, outer = this.#groups.pop();
    if (!outer) return false;
    this.group = outer;
    if (closed.own) closed.destination.close?.(closed);
    this.#syncBytes();
    if (this.#groups.length) return true;
    this.last = closed;
    return false;
  }

  #text(): void {
    const { scanner, group } = this;
    if (group.destination.data) { scanner.readHex(group.destination.data); return; }
    const { data, at } = scanner;
    let from = scanner.start;
    for (; this.#skip > 0 && from < at; from++, this.#skip--);
    if (from < at) this.#pending.append(data.subarray(from, at));
    this.#isOptional = false;
  }

  #byte(byte: number): void {
    if (this.#skip > 0) this.#skip--;
    else if (this.group.destination.symbols && (byte === 10 || byte === 13)) this.#word('par', undefined);
    else if (this.group.destination.symbols && byte === 9) this.#pending.push(0x5f);
    else this.#pending.push(byte);
  }

  #symbol(code: number): void {
    if (this.#skip > 0) { this.#skip--; return; }
    switch (code) {
      case 0x5c: case 0x7b: case 0x7d: this.#pending.push(code); return; // may be the second half of a character
      case 0x2a: this.#flush(); this.#isOptional = true; return;
      case 0x0a: case 0x0d: this.#word('par', undefined); return;
      case 0x09: this.#word('tab', undefined); return;
      case 0x7e: this.characters('\u00a0'); return;
      case 0x2d: this.characters('\u00ad'); return;
      case 0x5f: this.characters('\u2011'); return;
      case 0x3a: this.characters(':'); return;
    }
  }

  #word(name: string, value: number | undefined): void {
    const { group } = this;
    if (this.#skip > 0 && name !== 'bin') { this.#skip--; return; }
    if (name === 'u' && value !== undefined) {
      this.characters(String.fromCharCode(value & 0xffff));
      this.#skip = group.fallback;
      return;
    }
    this.#flush();
    if (name === 'bin') {
      const bytes = this.scanner.binary(value ?? 0);
      if (this.#skip > 0) this.#skip--;
      else group.destination.data?.append(bytes);
      return;
    }
    if (name === 'uc') { group.fallback = Math.max(0, value ?? 1); return; }
    const isOptional = this.#isOptional;
    this.#isOptional = false;
    const destination = this.#enter(this, name, value);
    if (destination) this.enter(destination);
    else if (destination === null || (group.destination.word?.(name, value) === false && isOptional && !this.isOutermost)) this.scanner.skipGroup();
    this.#syncBytes();
  }

  // In the group that is the whole document. A destination has one of its own, or else all that follows would be part of it.
  get isOutermost(): boolean { return this.#groups.length < 2; }

  enter(destination: Destination): void {
    this.group.destination = destination;
    this.group.own = true;
    if (destination.codepage || destination.isName) this.#syncBytes();
  }

  #syncBytes(): void { this.scanner.twoByte = isTwoByte(this.#codepage()); }

  // ---- text ----

  #flush(): void {
    if (!this.#pending.length) return;
    const text = decode(this.#pending.take(), this.#codepage());
    // In text Word shows stray control bytes as underscores. A literal tab remains a tab,
    // unlike \'09. This does not apply to Unicode escapes or bytes in a list template.
    this.#say(this.group.destination.symbols ? text.replace(/[\0-\x08\x0a-\x1f]/g, '_') : text);
  }

  // Characters that were not given as bytes.
  characters(text: string): void {
    this.#flush();
    this.#say(text);
  }

  #say(text: string): void { this.group.destination.text?.(text); }

  get fontNumber(): number | undefined {
    const { slot, textScript, fontScript, fonts } = this.group.character;
    return fonts?.[slot && slot !== 'ltr' ? 'complex' : fontScript ?? textScript ?? 'latin'] ?? fonts?.latin ?? this.document.defaultFont;
  }

  #codepage(): number {
    const { destination: { codepage, symbols, isName }, character: { charset } } = this.group, own = codepage?.();
    if (own === undefined && isName && isTwoByte(this.codepage)) return this.codepage;
    const page = own ?? (charset === undefined ? undefined : codepageOf(charset, '', this.codepage)) ?? this.fonts.get(this.fontNumber ?? NaN)?.codepage ?? this.codepage;
    return page === SYMBOL_PAGE && !symbols ? this.codepage : page;
  }
  get codepage(): number { return this.document.ansiCodepage ?? 1252; }

  // The formatting of the text here, and the name of its font if that is one of symbols.
  get symbolFont(): string | undefined {
    const number = this.fontNumber;
    return number === undefined ? undefined : this.symbolFontOf(number);
  }
  symbolFontOf(number: number): string | undefined {
    const font = this.fonts.get(number);
    return font?.codepage === SYMBOL_PAGE ? font.name : undefined;
  }

  // What text gets here: its formatting, with the link it is in and the font it takes its symbols from.
  get look(): RawCharacter {
    const from = this.useCharacter(), { link } = this.group, symbol = this.symbolFont;
    if (!link && symbol === undefined) return from;
    const last = this.#look;
    if (last?.from === from && last.link === link && last.symbol === symbol) return last.props;
    const props: RawCharacter = { ...from, ...(link && { link }), ...(symbol !== undefined && { font: { ...from.font, symbol } }) };
    this.#look = { from, link, symbol, props };
    return props;
  }
  #look: { readonly from: RawCharacter; readonly link: Hyperlink | undefined; readonly symbol: string | undefined; readonly props: RawCharacter } | undefined;

  // ---- formatting ----

  // An object that may be changed. Text that was given the one before keeps it.
  editCharacter(): Mutable<RawCharacter> {
    const { group } = this;
    if (!group.ownsCharacter) {
      group.character = { ...group.character };
      group.ownsCharacter = true;
    }
    return group.character;
  }
  editParagraph(): Mutable<RawParagraph> {
    const { group } = this;
    if (!group.ownsParagraph) {
      group.paragraph = { ...group.paragraph };
      group.ownsParagraph = true;
    }
    return group.paragraph;
  }
  // What a group says of a section ends with it too, though a section may go on: Word then has it as it was before (asked of Word 2021).
  editSection(): Mutable<Partial<RawSection>> {
    const { group } = this;
    if (!group.ownsSection) {
      group.section = { ...group.section };
      group.ownsSection = true;
    }
    return group.section;
  }
  useCharacter(): RawCharacter {
    this.group.ownsCharacter = false;
    return this.group.character;
  }
  useParagraph(): RawParagraph {
    this.group.ownsParagraph = false;
    return this.group.paragraph;
  }
  setCharacter(character: RawCharacter): void {
    this.group.character = character;
    this.group.ownsCharacter = false;
  }
  setParagraph(paragraph: RawParagraph): void {
    this.group.paragraph = paragraph;
    this.group.ownsParagraph = false;
  }
  newSection(): void {
    this.group.section = {};
    this.group.ownsSection = true;
  }

  // ---- what numbers refer to ----

  color(index: number): Color { return this.colors[index] ?? { auto: true }; }
  font(number: number): Font | undefined { return this.fonts.get(number); }
  style(number: number, type: Style['type'] = 'paragraph'): string | undefined { return this.styleIds.get(`${type} ${number}`); }
  author(number: number): string | undefined { return this.authors[number]; }
  // 0 is none, and one whose definition is missing is none either.
  hasList(number: number | undefined): number is number { return !!number && this.rawLists.has(this.overrides.get(number)?.list ?? NaN); }

  // ---- ids ----

  nextDrawing(): string { return String(++this.#drawings); }
  nextMarker(): string { return String(this.#markers++); }

  warn(message: string): void { this.options.onWarning?.({ message }); }
}
