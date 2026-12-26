// What a file or a document says, counted, so that two of them can be compared: for test/losses.corpus.ts.
import { createHash } from 'node:crypto';
import { chooseAlternates, Package } from '../src/core/package/opc.ts';
import { elements, parseXml, type XmlElement } from '../src/core/package/xml.ts';
import { readZip } from '../src/core/package/zip.ts';
import { isParagraph, type RichText } from '../src/core/text/text.ts';
import { Grid } from '../src/sheets/grid.ts';
import type { Table, WordDocument } from '../src/word/model.ts';
import { labelsOf, type TextLabels } from '../src/word/resolve/index.ts';

export type Counts = Map<string, number>;
type Values = Map<string, Counts>;
export const add = (counts: Counts, key: string, times = 1): void => void counts.set(key, (counts.get(key) ?? 0) + times);

// Not all of them, for some have a value of their own for each thing
const note = (all: Values, of: string, value: string): void => {
  const values = all.get(of) ?? new Map<string, number>(), brief = value.slice(0, 30);
  add(values, values.has(brief) || values.size < 200 ? brief : '…');
  all.set(of, values);
};

// ---- packages ----

export interface Part {
  readonly name: string;
  readonly kind: string;                   // the relationship that leads to it, or its name without numbers
  readonly isXml: boolean;
  readonly size: number;
  readonly hash: string;
  readonly by: readonly string[];          // the elements that name it, with what they are in
}

export interface Contents {
  readonly parts: readonly Part[];
  readonly said: Counts;                   // 'styles w:style > w:name', 'styles w:name@w:val'
  readonly values: ReadonlyMap<string, Counts>; // of the attributes, and the texts of elements, or that they are empty
  readonly elements: ReadonlySet<string>;  // 'styles w:style'
  readonly dangling: readonly string[];    // what names a part that is not there
  readonly words: ReadonlySet<string>;     // of its texts, also where our readers do not look
}

const hashOf = (data: Uint8Array): string => createHash('sha1').update(data).digest('hex');
const withoutNumbers = (name: string): string => name.replace(/^\//, '').replace(/(^|\/)[^/]*\.(png|jpe?g|gif|wmf|emf|svm|svg|bmp|tiff?|webp|bin|pdf)$/i, '$1*.$2').replace(/ ?\d+/g, '#');

// What says nothing about a document: ids of editing sessions, and which namespaces a reader may pass over.
const IDLE = /^(xmlns|mc:|w:rsid|w14:(paraId|textId)|xr\d*:|xsi:)/;
// The same as elements, and what a program has counted
const IDLE_ELEMENTS = /^(w:rsid|w1[45]:docId$|ep:(Pages|Words|Characters|CharactersWithSpaces|Lines|Paragraphs|Slides|Notes|HiddenSlides|MMClips|TotalTime|AppVersion|HyperlinksChanged|LinksUpToDate|SharedDoc|ScaleCrop|DocSecurity)$)/;

// Texts for people: what they are in, for a word may be cut between runs, and what has them. Of values in cells only the
// words count, for numbers are also places in lists.
const LINES = /^([wa]:p|m:oMath|x:(si|is|text|v)|c:v|cx:pt|xltc:text|text:[ph])$/, TEXTS = /^([wamx]:t|w:delText|[xc]:v|cx:pt|xltc:text|text:.*)$/;
const GAP = /^(w:(tab|br|cr)|a:br|text:(tab|s|line-break))$/;
const lineOf = ({ name: own, children }: XmlElement): string => children.map((child) => (typeof child === 'string' ? TEXTS.test(own) ? child : '' : !('name' in child) ? '' : LINES.test(child.name) || GAP.test(child.name) ? ' ' : lineOf(child))).join('');

class Teller {
  readonly words = new Set<string>();
  readonly said: Counts = new Map();
  readonly values: Values = new Map();
  readonly elements = new Set<string>();

  tell(root: XmlElement, kind: string, seen: (element: XmlElement, above: string) => void = () => {}): void {
    const left: [element: XmlElement, above: string][] = [[root, '']];
    for (let next = left.pop(); next; next = left.pop()) {
      const [element, above] = next, { name, attributes } = element;
      if (IDLE_ELEMENTS.test(name)) continue;
      const own = `${kind} ${above ? `${above} > ` : ''}${name}`, [first] = element.children, text = !element.children.length && !Object.keys(attributes).length ? 'empty' : typeof first === 'string' && first.trim() ? first : undefined;
      add(this.said, own);
      if (text) this.#value(own, text);
      if (LINES.test(name)) for (const [word] of lineOf(element).matchAll(/\p{L}{2,}/gu)) this.words.add(word);
      this.elements.add(`${kind} ${name}`);
      for (const [attribute, value] of Object.entries(attributes)) {
        if (IDLE.test(attribute)) continue;
        const key = `${kind} ${name}@${attribute}`;
        add(this.said, key);
        this.#value(key, value);
      }
      seen(element, above);
      for (const inner of elements(element)) left.push([inner, name]);
    }
  }
  #value = (of: string, value: string): void => note(this.values, of, value);
}

// Of the ways in which something is said for programs of different ages, the newest.
const NEWER: ReadonlySet<string> = new Set(['w14', 'w15', 'wps', 'wpg', 'wpc', 'wpi', 'wp14', 'w16se', 'x14', 'x14ac', 'x15', 'xdr14', 'a14', 'a16', 'p14', 'p15', 'p16', 'p159', 'cx', 'cx1', 'cx2', 'cx4', 'am3d', 'aink', 'sle15', 'tsle', 'c14', 'c16r2', 'c16r3', 'v']);

function ofOoxml(data: Uint8Array): Contents {
  const file = Package.read(data), teller = new Teller(), dangling: string[] = [], kinds = new Map<string, string>(), by = new Map<string, Set<string>>(), sources = ['/'];
  const nameIt = (target: string, who: string): void => void by.set(target, (by.get(target) ?? new Set()).add(who));
  for (const source of sources) {
    const relationships = file.relationships(source).filter(({ external }) => !external), kind = kinds.get(source) ?? 'package', namedBy = new Map<string, Set<string>>();
    if (source !== '/' && /\.(xml|vml|rels)$/i.test(source)) {
      const ids = new Set(relationships.map(({ id }) => id));
      try {
        const root = file.xml(source);
        if (root) teller.tell(chooseAlternates(root, NEWER), kind, ({ name, attributes }, above) => {
          for (const [attribute, value] of Object.entries(attributes)) if (ids.has(value) && /^(r|o):|relid$/i.test(attribute)) namedBy.set(value, (namedBy.get(value) ?? new Set()).add(`${above ? `${above} > ` : ''}${name}@${attribute}`));
        });
      } catch { add(teller.said, `${kind} (damaged)`); }
    }
    for (const { id, type, target } of relationships) {
      if (!file.has(target)) { dangling.push(`${kind} → ${type}`); continue; }
      for (const who of namedBy.get(id) ?? ['by its relationship only']) nameIt(target, `${kind} ${who}`);
      if (kinds.has(target)) continue;
      kinds.set(target, type);
      sources.push(target);
    }
  }
  const parts = file.names.filter((name) => !name.endsWith('.rels')).map((name): Part => {
    const bytes = file.data(name)!;
    return { name, kind: kinds.get(name) ?? withoutNumbers(name), isXml: /\.(xml|vml)$/i.test(name), size: bytes.length, hash: hashOf(bytes), by: [...by.get(name) ?? ['nothing']] };
  });
  return { parts, said: teller.said, values: teller.values, elements: teller.elements, words: teller.words, dangling };
}

const TEXT = /\.(xml|rdf)$/;
function ofOdf(data: Uint8Array): Contents {
  const zip = readZip(data), teller = new Teller(), dangling: string[] = [], by = new Map<string, Set<string>>(), fills = new Map<string, string>(), used = new Set<string>();
  for (const [name, entry] of zip) {
    if (!TEXT.test(name) || name.startsWith('META-INF/') || !entry.size) continue;
    const folder = name.slice(0, name.lastIndexOf('/') + 1);
    try {
      teller.tell(parseXml(entry.read()), withoutNumbers(name), ({ name: tag, attributes }, above) => {
        if (attributes['draw:fill-image-name'] && (attributes['draw:fill'] ?? 'bitmap') === 'bitmap') used.add(attributes['draw:fill-image-name']);
        for (const attribute of ['xlink:href', 'form:image-data']) {
          const target = attributes[attribute]?.replace(/^\.\//, '');
          if (!target) continue;
          const full = [folder + target, `${folder}${target}/content.xml`].find((part) => zip.has(part));
          if (full) by.set(full, (by.get(full) ?? new Set()).add(`${above} > ${tag}@${attribute}`));
          else if (/^(Pictures|Object|Media)/.test(target)) dangling.push(`${above} > ${tag}@${attribute}`);
          if (full && tag === 'draw:fill-image') fills.set(full, attributes['draw:name'] ?? '');
        }
      });
    } catch { add(teller.said, `${withoutNumbers(name)} (damaged)`); }
  }
  // A picture that is only listed for fills, of which nothing makes use
  for (const [part, name] of fills) if (!used.has(name) && by.get(part)?.size === 1) by.set(part, new Set(['a fill that nothing has']));
  const parts = [...zip].filter(([name]) => !name.endsWith('/')).map(([name, entry]): Part => {
    const bytes = entry.read();
    return { name, kind: withoutNumbers(name), isXml: TEXT.test(name), size: bytes.length, hash: hashOf(bytes), by: [...by.get(name) ?? ['nothing']] };
  });
  return { parts, said: teller.said, values: teller.values, elements: teller.elements, words: teller.words, dangling };
}

export const contentsOf = (data: Uint8Array, format: string): Contents => (/^od[tsp]$|^ot[tsp]$/.test(format) ? ofOdf(data) : ofOoxml(data));

// Whether something was only in, or an attribute of, an element of which there is none any more: then that is what is gone.
export const goesWith = (what: string, { elements }: Contents): boolean => (/ > |@/.test(what) ? !elements.has(what.replace(/( > |@).*/, '')) : false);

// The parts that the second no longer has: what is no XML byte by byte, of the rest how many there are of each kind.
export function partsGone(before: Contents, after: Contents): Part[] {
  const hashes = new Set(after.parts.map(({ hash }) => hash)), names = new Set(after.parts.map(({ name }) => name)), counts: Counts = new Map(), gone: Part[] = [];
  for (const { kind } of after.parts) add(counts, kind);
  const left = before.parts.filter(({ hash, size }) => size > 0 && !hashes.has(hash));
  for (const [kind, parts] of Map.groupBy(before.parts, ({ kind }) => kind)) {
    const changed = parts.filter((part) => left.includes(part));
    if (!parts[0]!.isXml) gone.push(...changed.filter(({ name }) => !names.has(name)));
    else gone.push(...changed.sort((a, b) => Number(names.has(a.name)) - Number(names.has(b.name))).slice(0, Math.max(0, parts.length - (counts.get(kind) ?? 0))));
  }
  return gone;
}

// ---- documents ----

const LEFT = new Set(['id', 'scripts', 'extra', 'kept', 'media', 'name', 'signatures']), UNNAMED = new Set(['props', 'mark', 'paragraph', 'character', 'font', 'format']);
// Whose values are names that somebody gave
const NAMES = new Set(['basedOn', 'next', 'linked', 'style', 'latin', 'eastAsian', 'complex', 'definition', 'alias', 'tag', 'title', 'author', 'initials', 'application', 'key', 'sheet', 'table', 'column']);
const RECORDS = new Set(['styles', 'lists', 'listDefinitions', 'headers', 'comments', 'footnotes', 'endnotes', 'fonts', 'masters', 'layouts', 'variables', 'custom', 'overrides', 'tableStyles', 'people']);

// What a document says of what, and its words: 'paragraph.props.align=center'. `within` is what each of these was in.
export interface Features { readonly said: Counts; readonly values: ReadonlyMap<string, Counts>; readonly words: Counts; readonly within: ReadonlyMap<string, ReadonlySet<string>> }

export function featuresOf(document: object): Features {
  const said: Counts = new Map(), words: Counts = new Map(), within = new Map<string, Set<string>>(), values: Values = new Map();
  const say = (what: string, above: string): void => {
    add(said, what);
    const known = within.get(what);
    if (known) known.add(above); else within.set(what, new Set([above]));
  };
  let countsWords = true;
  // What placeholders of masters and layouts say only prompts for text, in the words of the program that made them.
  const visitMaster = (shapes: unknown, owner: string, above: string): void => {
    for (const shape of shapes as readonly { readonly placeholder?: { readonly customPrompt?: boolean } }[]) {
      countsWords = !shape.placeholder || shape.placeholder.customPrompt === true;
      visit(shape, owner, above);
    }
    countsWords = true;
  };
  const visit = (value: unknown, owner: string, above = ''): void => {
    if (typeof value !== 'object' || value === null || ArrayBuffer.isView(value)) return;
    if (value instanceof Grid) {
      for (const [, , cell] of value.cells()) visit(cell, 'cell', above);
      for (const { info } of value.rowInfos) visit(info, 'row', above);
      for (const { info } of value.columnInfos) visit(info, 'column', above);
      return;
    }
    if (Array.isArray(value) || value instanceof Map || value instanceof Set) { for (const item of value instanceof Map ? value.values() : value) visit(item, owner, above); return; }
    const { type } = value as { type?: unknown }, name = typeof type === 'string' ? type : owner;
    for (const [key, inner] of Object.entries(value)) {
      if (LEFT.has(key) || inner === undefined) continue;
      if (RECORDS.has(key) && typeof inner === 'object' && inner && !Array.isArray(inner)) { for (const item of Object.values(inner)) visit(item, key, above); continue; }
      // Of runs all together, for where one ends is no matter
      const text = key === 'value' && typeof inner === 'string' ? inner : key === 'content' && Array.isArray(inner) ? inner.map((run: { readonly text?: string }) => run.text ?? '\n').join('') : '';
      if (countsWords) for (const word of text.match(/[\p{L}\p{N}]+/gu) ?? []) add(words, word);
      const what = `${name}.${key}`;
      if (key !== 'type') say(what, above);
      if (typeof inner !== 'object') note(values, what, typeof inner === 'number' ? String(Math.round(inner * 100) / 100) : String(inner));
      if (typeof inner === 'boolean' || (typeof inner === 'string' && /^[a-zA-Z]{1,24}$/.test(inner) && key !== 'text' && !NAMES.has(key))) say(`${what}=${inner}`, above);
      if (key === 'shapes' && ('layouts' in value || 'master' in value || /Master$/.test(owner))) visitMaster(inner, key, what);
      else visit(inner, UNNAMED.has(key) ? `${name.split('.')[0]}.${key}` : key, key === 'type' ? above : what);
    }
  };
  visit(document, 'document');
  return { said, values, words, within };
}

// The paragraphs of a text document that have a number, each with it, in the order of the text: '1.2) What they say'.
export function numbersOf(document: WordDocument): string[] {
  const numbers: string[] = [], visit = ({ blocks }: RichText, { paragraphs, tables }: TextLabels): void => blocks.forEach((block, i) => {
    if (block.type === 'table') (block as Table).rows.forEach(({ cells }, r) => cells.forEach(({ content }, c) => { const labels = tables.get(i)?.[r]?.[c]; if (labels) visit(content, labels); }));
    else if (isParagraph(block)) {
      const label = paragraphs.get(i), said = block.content.map(({ text = '' }) => text).join('').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().slice(0, 24);
      if (label?.text && label.level.format !== 'bullet') numbers.push(`${label.text.trim()} ${said}`);
    }
  });
  visit(document.body, labelsOf(document, document.body));
  return numbers;
}
