// HTML as a tree, in the shape of xml.ts so that its helpers work on it: names in small letters, prefixes as written
// (`o:p`). It follows the standard's rules for what is not nested as it should be (§13.2.6): which tags end which
// others, formatting that overlaps, what does not belong in a table. So the tree is the one a browser makes, but for
// frames, templates and forms, which are nothing to a document.
import { entryOf, setEntry } from '../entries.ts';
import { Allowance } from '../limits.ts';
import { append } from '../lists.ts';
import type { XmlElement, XmlNode } from '../package/xml.ts';
import { scanHtml, type HtmlHandler } from './tokens.ts';

export type HtmlElement = XmlElement;

// The root: html, with a head and a body in it whatever the source says.
export const parseHtml = (source: string): HtmlElement => parsePage(source).root;

// Also whether browsers show it the way they did before there were standards, as a page without a doctype.
// `isXml`: it is written as XML, as in books, where <a id="x"/> ends where it begins.
export function parsePage(source: string, isXml = false): { readonly root: HtmlElement; readonly quirks: boolean } {
  const builder = new TreeBuilder(isXml);
  scanHtml(source, builder);
  return { root: builder.html, quirks: builder.quirks };
}

export const VOID = new Set(['area', 'base', 'basefont', 'bgsound', 'br', 'col', 'embed', 'frame', 'hr', 'img', 'input', 'keygen', 'link', 'meta', 'param', 'source', 'track', 'wbr']);

const set = (names: string): ReadonlySet<string> => new Set(names.split(' '));
const RAW = set('script style xmp iframe noembed noframes');
const ESCAPABLE = set('title textarea');
const HEAD = set('base basefont bgsound link meta title style script noscript template');
const FORMATTING = set('a b big code em font i nobr s small strike strong tt u');
const HEADINGS = set('h1 h2 h3 h4 h5 h6');
const BLOCKS = set('address article aside blockquote center details dialog dir div dl fieldset figcaption figure footer header hgroup main menu nav ol p '
  + 'search section summary ul pre listing form plaintext xmp hr h1 h2 h3 h4 h5 h6 table');
const SPECIAL = set(`${[...BLOCKS].join(' ')} applet area base basefont bgsound body br button caption col colgroup dd dt embed frame frameset head html `
  + 'iframe img input keygen li link marquee meta noembed noframes noscript object param script select source style tbody td template textarea tfoot th thead title tr track wbr');
const IMPLIED_END = set('dd dt li optgroup option p rb rp rt rtc');
const SCOPE_ENDS = set('applet caption html table td th marquee object template');
const LIST_ENDS = set('ol ul');
const TABLE_ENDS = set('table html template');
const MARKED = set('applet marquee object td th caption');
const IN_TABLE = set('table tbody thead tfoot tr');
const TABLE_PARTS = set('caption colgroup col tbody thead tfoot tr td th');
const SECTIONS = set('tbody thead tfoot');
const CELLS = set('td th');
const BREAKS_OUT = set('b big blockquote body br center code dd div dl dt em embed h1 h2 h3 h4 h5 h6 head hr i img li listing menu meta nobr ol p pre ruby s small span strong strike sub sup table tt u ul var');

const DEEPEST = 512;                       // as in browsers: what is nested deeper goes beside instead
const MOST_FORMATTING = 64;
const MOST_REOPENED = 500_000;             // elements that nobody wrote: for each paragraph all that was not closed before it

interface Building {
  readonly name: string;
  readonly attributes: Record<string, string>;
  readonly children: XmlNode[];
}
const make = (name: string, attributes: Record<string, string> = {}): Building => ({ name, attributes, children: [] });

const isSpace = (text: string): boolean => /^[ \t\n\f\r]*$/.test(text);

class TreeBuilder implements HtmlHandler {
  readonly html = make('html');
  readonly #head = make('head');
  readonly #body = make('body');
  readonly #parents = new Map<Building, Building>();
  #open: Building[] = [this.html];          // the elements that are not closed, outermost first
  #formatting: (Building | undefined)[] = []; // formatting to open again in the next block; undefined where a cell or an object began
  #reopened = 0;
  #drawing: Building | undefined;          // the svg or math that was opened last
  #inBody = false;
  quirks = true;                           // no doctype, as in all of Word's HTML: a table may be in a paragraph
  #skipNewline = false;
  readonly #isXml: boolean;
  readonly #room = new Allowance('elements');

  constructor(isXml: boolean) {
    this.#isXml = isXml;
    this.#append(this.html, this.#head);
    this.#append(this.html, this.#body);
  }

  get #current(): Building { return this.#open.at(-1)!; }

  get foreign(): boolean { return this.#drawing !== undefined && this.#open.includes(this.#drawing); }

  doctype(text: string): void {
    this.quirks = !/^html\s*(?:$|system|public(?!.*(?:3\.2|4\.0 |4\.01 (?:transitional|frameset)\/\/en"$)))/i.test(text);
  }

  text(text: string): void {
    if (this.#skipNewline && text.startsWith('\n')) text = text.slice(1);
    this.#skipNewline = false;
    if (!text) return;
    const { name } = this.#current;
    if (!this.#inBody && !RAW.has(name) && !ESCAPABLE.has(name)) {
      if (isSpace(text)) return;
      this.#enterBody();
    }
    if (!isSpace(text)) this.#reopenFormatting();
    else if (IN_TABLE.has(this.#current.name)) return;
    this.#place(text);
  }

  open(name: string, attributes: Record<string, string>, selfClosing: boolean): 'raw' | 'escapable' | undefined {
    this.#skipNewline = false;
    if (this.foreign) {
      const lower = name.toLowerCase();
      if (!BREAKS_OUT.has(lower) && !(lower === 'font' && ('color' in attributes || 'face' in attributes || 'size' in attributes))) {
        // HTML may stand in these again, but what it holds is of no use to a document.
        this.#insert(name, attributes);
        if (selfClosing) this.#open.pop();
        return lower === 'style' || lower === 'script' ? 'raw' : undefined;
      }
      while (this.foreign) this.#open.pop();
      name = lower;
    }
    // Even in HTML, Office puts XML in its conditional comments. A group's <o:lock/> and its
    // shapes are siblings, as are the entries of a VML path or an Excel control.
    if (selfClosing && (this.#isXml || /^(?:[ovwx]|w10):/.test(name)) && !VOID.has(name)) {
      this.open(name, attributes, false);
      this.close(name);
      return undefined;
    }
    if (name === 'html' || name === 'body') {
      const element = name === 'html' ? this.html : this.#body;
      for (const key in attributes) if (!(Object.hasOwn(element.attributes, key))) setEntry(element.attributes, key, entryOf(attributes, key)!);
      if (name === 'body') this.#enterBody();
      return undefined;
    }
    if (name === 'head') return undefined;
    if (!this.#inBody) {
      if (HEAD.has(name)) {
        this.#open = [this.html, this.#head];
        return this.#insertPlain(name, attributes);
      }
      this.#enterBody();
    }
    if (TABLE_PARTS.has(name)) { this.#openTablePart(name, attributes); return undefined; }
    if (HEAD.has(name) || name === 'param' || name === 'source' || name === 'track') return this.#insertPlain(name, attributes);
    if (IN_TABLE.has(this.#current.name) && (name === 'form' || (name === 'input' && attributes.type?.toLowerCase() === 'hidden'))) return undefined;

    if (BLOCKS.has(name)) {
      if (name === 'table' && IN_TABLE.has(this.#current.name)) this.#closeTable();
      if ((name !== 'table' || !this.quirks) && this.#inScope('p', 'button')) this.#closeParagraph();
      if (HEADINGS.has(name) && HEADINGS.has(this.#current.name)) this.#open.pop();
      this.#insert(name, attributes);
      if (name === 'hr') this.#open.pop();
      this.#skipNewline = name === 'pre' || name === 'listing';
      return name === 'xmp' || name === 'plaintext' ? 'raw' : undefined;
    }
    if (name === 'li' || name === 'dd' || name === 'dt') {
      this.#closeItem(name);
      if (this.#inScope('p', 'button')) this.#closeParagraph();
      this.#insert(name, attributes);
      return undefined;
    }
    if (name === 'option' || name === 'optgroup') {
      if (this.#current.name === 'option') this.#open.pop();
      if (name === 'optgroup' && this.#current.name === 'optgroup') this.#open.pop();
    } else if (/^r(?:b|tc|t|p)$/.test(name)) {
      if (this.#inScope('ruby')) this.#closeImplied(name === 'rt' || name === 'rp' ? 'rtc' : undefined);
      this.#insert(name, attributes);
      return undefined;
    } else if (name === 'a' || name === 'nobr') {
      const from = this.#formatting.lastIndexOf(undefined), last = this.#formatting.findLastIndex((entry) => entry?.name === name);
      if (last > from && (name === 'a' || this.#inScope('nobr'))) {
        const old = this.#formatting[last]!;
        this.#closeFormatting(name);
        this.#formatting = this.#formatting.filter((entry) => entry !== old);
        this.#open = this.#open.filter((entry) => entry !== old);
      }
    } else if (name === 'button' && this.#inScope('button')) this.#closeUpTo('button');

    this.#reopenFormatting();
    const element = this.#insert(name === 'image' ? 'img' : name, attributes);
    if (FORMATTING.has(name)) this.#rememberFormatting(element);
    else if (VOID.has(element.name)) this.#open.pop();
    else if (name === 'svg' || name === 'math') {
      if (selfClosing) this.#open.pop();
      else this.#drawing = element;
    }
    else if (MARKED.has(name)) this.#formatting.push(undefined);
    this.#skipNewline = name === 'textarea';
    return RAW.has(name) ? 'raw' : ESCAPABLE.has(name) ? 'escapable' : undefined;
  }

  close(name: string): void {
    this.#skipNewline = false;
    if (this.foreign) {
      name = name.toLowerCase();
      const at = this.#open.findLastIndex((element) => element.name.toLowerCase() === name);
      if (at >= this.#open.indexOf(this.#drawing!)) { this.#open.length = at; return; }
      if (name !== 'p' && name !== 'br' && !SPECIAL.has(name)) return;
    }
    if (name === 'head' && !this.#inBody) { this.#open = [this.html]; return; }
    if (RAW.has(name) || ESCAPABLE.has(name)) {
      if (this.#current.name === name) this.#open.pop();
      return;
    }
    if (name === 'body' || name === 'html' || (!this.#inBody && name !== 'br' && name !== 'p')) return;
    this.#enterBody();
    if (name === 'br') { this.open('br', {}, false); return; }
    if (name === 'p') {
      if (!this.#inScope('p', 'button')) this.open('p', {}, false);
      this.#closeParagraph();
      return;
    }
    if (name === 'table') { if (this.#inTable('table')) this.#closeTable(); return; }
    if (TABLE_PARTS.has(name)) { this.#closeTablePart(name); return; }
    if (FORMATTING.has(name)) { this.#closeFormatting(name); return; }
    if (HEADINGS.has(name)) {
      const at = this.#scoped((element) => HEADINGS.has(element.name));
      if (at > 0) this.#open.length = at;
      return;
    }
    if (name === 'li' || SPECIAL.has(name)) {
      if (this.#inScope(name, name === 'li' ? 'list' : undefined)) this.#closeUpTo(name);
      this.#forgetClosed();
      return;
    }
    for (let i = this.#open.length - 1; i > 1; i--) {
      if (this.#open[i]!.name === name) { this.#open.length = i; return; }
      if (SPECIAL.has(this.#open[i]!.name)) return;
    }
  }

  // ---- inserting ----

  #enterBody(): void {
    if (this.#inBody) return;
    this.#inBody = true;
    this.#open = [this.html, this.#body];
  }

  #insertPlain(name: string, attributes: Record<string, string>): 'raw' | 'escapable' | undefined {
    this.#insert(name, attributes);
    if (VOID.has(name)) this.#open.pop();
    return RAW.has(name) ? 'raw' : ESCAPABLE.has(name) ? 'escapable' : undefined;
  }

  #insert(name: string, attributes: Record<string, string>): Building {
    if (this.#open.length >= DEEPEST) this.#open.pop();
    const element = make(name, attributes);
    this.#room.take();
    this.#place(element);
    this.#open.push(element);
    return element;
  }

  // What does not belong in a table goes before it.
  #place(node: Building | string): void {
    const parent = this.#current;
    if (!IN_TABLE.has(parent.name) || (typeof node !== 'string' && (TABLE_PARTS.has(node.name) || HEAD.has(node.name)))) this.#append(parent, node);
    else this.#placeBeforeTable(node);
  }

  #placeBeforeTable(node: Building | string): void {
    const at = this.#open.findLastIndex(({ name }) => name === 'table');
    const table = this.#open[at]!, parent = this.#parents.get(table)!;
    this.#append(parent, node, parent.children.lastIndexOf(table));
  }

  #append(parent: Building, node: Building | string, at = parent.children.length): void {
    if (typeof node !== 'string') {
      this.#parents.set(node, parent);
      parent.children.splice(at, 0, node);
    } else if (typeof parent.children[at - 1] === 'string') parent.children[at - 1] += node;
    else parent.children.splice(at, 0, node);
  }

  #detach(node: Building): void {
    const siblings = this.#parents.get(node)?.children, at = siblings?.lastIndexOf(node) ?? -1;
    if (at >= 0) siblings!.splice(at, 1);
  }

  // ---- closing ----

  // Where the innermost such element is, looking no further out than tables, cells and the like.
  #scoped(test: (element: Building) => boolean, ends: ReadonlySet<string> = SCOPE_ENDS, more?: ReadonlySet<string>): number {
    for (let i = this.#open.length - 1; i > 0; i--) {
      const element = this.#open[i]!;
      if (test(element)) return i;
      if (ends.has(element.name) || more?.has(element.name)) return -1;
    }
    return -1;
  }

  #inScope(name: string, kind?: 'button' | 'list'): boolean {
    return this.#scoped((element) => element.name === name, SCOPE_ENDS, kind === 'button' ? BUTTON : kind === 'list' ? LIST_ENDS : undefined) > 0;
  }

  #inTable(name: string): boolean { return this.#scoped((element) => element.name === name, TABLE_ENDS) > 0; }

  #closeImplied(except?: string): void {
    while (IMPLIED_END.has(this.#current.name) && this.#current.name !== except) this.#open.pop();
  }

  #closeUpTo(name: string): void {
    const at = this.#open.findLastIndex((element) => element.name === name);
    if (at > 1) this.#open.length = at;
  }

  #closeParagraph(): void { this.#closeUpTo('p'); }

  #closeItem(name: string): void {
    for (let i = this.#open.length - 1; i > 1; i--) {
      const element = this.#open[i]!;
      if (element.name === name || (name !== 'li' && (element.name === 'dd' || element.name === 'dt'))) { this.#open.length = i; return; }
      if (SPECIAL.has(element.name) && element.name !== 'address' && element.name !== 'div' && element.name !== 'p') return;
    }
  }

  // ---- tables ----

  #openTablePart(name: string, attributes: Record<string, string>): void {
    if (!this.#inTable('table')) return;   // cells without a table are only what is in them
    if (name === 'caption' || name === 'colgroup' || SECTIONS.has(name)) this.#backTo(TABLE);
    else if (name === 'col') {
      if (this.#current.name !== 'colgroup') { this.#backTo(TABLE); this.#insert('colgroup', {}); }
    } else if (name === 'tr') this.#toSection();
    else {
      const row = this.#scoped((element) => element.name === 'tr', TABLE_ENDS);
      if (row > 0) this.#open.length = row + 1;
      else { this.#toSection(); this.#insert('tr', {}); }
      this.#forgetClosed();
    }
    this.#insert(name, attributes);
    if (name === 'col') this.#open.pop();
    if (MARKED.has(name)) this.#formatting.push(undefined);
  }

  #toSection(): void {
    this.#backTo(SECTIONS_OR_TABLE);
    if (this.#current.name === 'table') this.#insert('tbody', {});
  }

  // Closes everything within the innermost of these.
  #backTo(names: ReadonlySet<string>): void {
    while (!names.has(this.#current.name) && this.#open.length > 2) this.#open.pop();
    this.#forgetClosed();
  }

  #closeTable(): void {
    this.#backTo(TABLE);
    this.#open.pop();
  }

  #closeTablePart(name: string): void {
    if (!this.#inTable(name)) return;
    this.#backTo(new Set([name]));
    this.#open.pop();
    this.#forgetClosed();
  }

  // ---- formatting ----

  #rememberFormatting(element: Building): void {
    // Of the same formatting, browsers remember three at most.
    const same: number[] = [];
    for (let i = this.#formatting.length - 1; i >= 0 && this.#formatting[i]; i--) if (alike(this.#formatting[i]!, element)) same.push(i);
    if (same.length >= 3) this.#formatting.splice(same.at(-1)!, 1);
    if (this.#formatting.length >= MOST_FORMATTING && this.#formatting[0]) this.#formatting.shift();
    this.#formatting.push(element);
  }

  // What was opened in a cell or an object does not go on after it.
  #forgetClosed(): void {
    let within = this.#open.filter(({ name }) => MARKED.has(name)).length;
    const end = this.#formatting.findIndex((entry) => !entry && within-- === 0);
    if (end >= 0) this.#formatting.length = end;
  }

  #reopenFormatting(): void {
    const list = this.#formatting;
    let from = list.length;
    while (from > 0 && list[from - 1] && !this.#open.includes(list[from - 1]!)) from--;
    this.#reopened += list.length - from;
    if (this.#reopened > MOST_REOPENED) list.length = from;
    for (let i = from; i < list.length; i++) list[i] = this.#insert(list[i]!.name, { ...list[i]!.attributes });
  }

  // The standard's adoption agency (§13.2.6.4.7): <b>1<p>2</b>3</p> has bold in the paragraph as well as before it.
  #closeFormatting(name: string): void {
    if (this.#current.name === name && !this.#formatting.includes(this.#current)) { this.#open.pop(); return; }
    for (let round = 0; round < 8; round++) {
      const last = this.#formatting.lastIndexOf(undefined);
      const listed = this.#formatting.findLastIndex((entry, i) => i > last && entry?.name === name);
      const element = this.#formatting[listed];
      if (!element) {
        if (round === 0) this.#closeUnknown(name);
        return;
      }
      const at = this.#open.lastIndexOf(element);
      if (at < 0) { this.#formatting.splice(listed, 1); return; }
      if (this.#scoped((entry) => entry === element) < 0) return;
      const furthest = this.#open.findIndex((entry, i) => i > at && SPECIAL.has(entry.name));
      if (furthest < 0) {
        this.#open.length = at;
        this.#formatting.splice(listed, 1);
        return;
      }
      const ancestor = this.#open[at - 1]!, block = this.#open[furthest]!;
      let bookmark = listed, lastNode = block;
      for (let i = furthest - 1, inner = 1; i > at; i--, inner++) {
        const node = this.#open[i]!;
        const place = this.#formatting.indexOf(node);
        if (place < 0 || inner > 3) {
          if (place >= 0) { this.#formatting.splice(place, 1); if (place < bookmark) bookmark--; }
          this.#open.splice(i, 1);
          continue;
        }
        const copy = make(node.name, { ...node.attributes });
        this.#open[i] = this.#formatting[place] = copy;
        if (lastNode === block) bookmark = place + 1;
        this.#detach(lastNode);
        this.#append(copy, lastNode);
        lastNode = copy;
      }
      this.#detach(lastNode);
      if (IN_TABLE.has(ancestor.name)) this.#placeBeforeTable(lastNode);
      else this.#append(ancestor, lastNode);
      const copy = make(element.name, { ...element.attributes });
      for (const child of block.children) if (typeof child !== 'string') this.#parents.set(child as Building, copy);
      append(copy.children, block.children.splice(0));
      this.#append(block, copy);
      const old = this.#formatting.indexOf(element);
      this.#formatting.splice(old, 1);
      this.#formatting.splice(old < bookmark ? bookmark - 1 : bookmark, 0, copy);
      this.#open.splice(this.#open.indexOf(element), 1);
      this.#open.splice(this.#open.indexOf(block) + 1, 0, copy);
    }
  }

  #closeUnknown(name: string): void {
    for (let i = this.#open.length - 1; i > 1; i--) {
      if (this.#open[i]!.name === name) { this.#open.length = i; return; }
      if (SPECIAL.has(this.#open[i]!.name)) return;
    }
  }
}
const BUTTON = set('button'), TABLE = set('table'), SECTIONS_OR_TABLE = set('tbody thead tfoot table');

const alike = (a: Building, b: Building): boolean => {
  const names = Object.keys(a.attributes);
  return a.name === b.name && names.length === Object.keys(b.attributes).length && names.every((key) => entryOf(a.attributes, key) === entryOf(b.attributes, key));
};
