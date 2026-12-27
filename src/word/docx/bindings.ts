// Content controls that show what a custom XML part or a property of the document says (§17.5.2.6). Word fills them from
// there each time it opens a file. So does this library, and a text that has been changed is written back there, for
// otherwise Word would undo the change.
import type { DocumentProperties } from '../../core/document/document.ts';
import { propertyOf } from '../../core/document/ooxml-properties.ts';
import { entryOf } from '../../core/entries.ts';
import { namespaces, prefixOf } from '../../core/package/namespaces.ts';
import type { Package } from '../../core/package/opc.ts';
import { child, isElement, textContent, xml, type XmlElement, type XmlNode } from '../../core/package/xml.ts';
import { CHECKED, UNCHECKED } from '../defaults.ts';
import { formatDate, isoDate } from '../fields/pictures.ts';
import type { ControlStart } from '../model.ts';
import { isOn } from './codec.ts';
import { fullDate } from './values.ts';

type Binding = NonNullable<ControlStart['binding']>;

// ---- paths ----

interface Step {
  readonly name: string;                   // without prefix except when comparing name()
  readonly uri: string | undefined;        // of its namespace. Undefined: any, for nobody says what the prefix means
  readonly position: number;               // among those of its name, from 1. 0: any
  readonly attribute: boolean;
  readonly byName?: boolean;
  readonly where?: readonly [attribute: string, value: string];
}
interface Path {
  readonly anywhere: boolean;              // '//name'
  readonly steps: readonly Step[];
}

const STEP = /\/(@)?(?:([^\s/@:[\]()'"=*|]+):)?([^\s/@:[\]()'"=*|]+)(?:\[(\d+)\])?/y;
// Word also accepts a literal qualified name, optionally with an unprefixed
// attribute test (tdf#147724). name() compares the spelling, including the prefix.
const BY_NAME = /\/\*\[\s*name\(\)\s*=\s*(['"])([^'"\s]+)\1(?:\s+and\s+@([\w.-]+)\s*=\s*(?:'([^']*)'|"([^"]*)"))?\s*\]/y;

// A limited set of XPath steps. Reject the whole path if any step is unsupported.
function parsePath({ path, prefixes = '' }: Binding): Path | undefined {
  const uris = new Map([...prefixes.matchAll(/\bxmlns:([^\s=:]+)\s*=\s*(?:'([^']*)'|"([^"]*)")/g)].map(([, prefix, single, double]) => [prefix, single ?? double ?? '']));
  const anywhere = path.startsWith('//'), wanted = path.slice(anywhere ? 1 : 0).trim().replace(/\/text\(\)(\[1\])?$/, ''), steps: Step[] = [];
  for (let end = 0; end < wanted.length;) {
    STEP.lastIndex = end;
    const found = STEP.exec(wanted);
    if (found) {
      end = STEP.lastIndex;
      const [, at, prefix, name = '', position] = found;
      if (position !== undefined && Number(position) === 0) return undefined; // XPath positions start at 1
      steps.push({ name, uri: prefix === undefined ? '' : uris.get(prefix), position: Number(position ?? 0), attribute: at !== undefined });
    } else {
      BY_NAME.lastIndex = end;
      const predicate = BY_NAME.exec(wanted);
      if (!predicate) return undefined;
      end = BY_NAME.lastIndex;
      const [, , name = '', key, single, double] = predicate;
      steps.push({ name, byName: true, uri: undefined, position: 0, attribute: false,
        ...(key && { where: [key, single ?? double ?? ''] as const }) });
    }
  }
  return steps.length ? { anywhere, steps } : undefined;
}

interface Found {
  readonly value: string;
  readonly trail: readonly number[];       // the children that lead to the element
  readonly attribute?: string;
}

type Scope = Readonly<Record<string, string>>; // what prefixes stand for that this library has no name for
const NO_SCOPE: Scope = {};

const scopeIn = ({ attributes }: XmlElement, around: Scope): Scope => {
  const declared = Object.entries(attributes).filter(([name]) => /^xmlns(:|$)/.test(name)).map(([name, uri]) => [name.slice(6), uri]);
  return declared.length ? { ...around, ...Object.fromEntries(declared) } : around;
};
function isNamed(name: string, { name: wanted, uri }: Step, scope: Scope): boolean {
  const colon = name.indexOf(':'), prefix = name.slice(0, Math.max(colon, 0));
  return name.slice(colon + 1) === wanted && (uri === undefined || uri === (entryOf(scope, prefix) ?? entryOf(namespaces, prefix) ?? ''));
}

// The first there is in `parent`, going by `steps`.
function find(parent: XmlElement, steps: readonly Step[], anywhere: boolean, scope: Scope, trail: readonly number[] = []): Found | undefined {
  const [step, ...rest] = steps;
  if (!step) return parent.children.some(isElement) ? undefined : { value: textContent(parent), trail };
  if (step.attribute) {
    if (step.position > 1) return undefined; // an attribute has at most one value on this element
    const attribute = Object.keys(parent.attributes).find((name) => isNamed(name, step, name.includes(':') ? scope : NO_SCOPE));
    return attribute === undefined || rest.length ? undefined : { value: entryOf(parent.attributes, attribute)!, trail, attribute };
  }
  let count = 0;
  for (const [index, node] of parent.children.entries()) {
    if (!isElement(node)) continue;
    const inside = scopeIn(node, scope), way = [...trail, index];
    const matches = step.byName ? node.name === step.name && (!step.where || entryOf(node.attributes, step.where[0]) === step.where[1]) :
      isNamed(node.name, step, inside);
    const found = (matches && (++count === step.position || !step.position) ? find(node, rest, false, inside, way) : undefined)
      ?? (anywhere ? find(node, steps, true, inside, way) : undefined);
    if (found) return found;
  }
  return undefined;
}

function replace(element: XmlElement, [index, ...rest]: readonly number[], attribute: string | undefined, text: string): XmlElement {
  if (index !== undefined) return { ...element, children: element.children.with(index, replace(element.children[index] as XmlElement, rest, attribute, text)) };
  return attribute === undefined ? { ...element, children: text ? [text] : [] } : { ...element, attributes: { ...element.attributes, [attribute]: text } };
}

// ---- where the values are ----

const PROPERTIES = /^\{?(6C3C8BC8-F283-45AE-878A-BAB7291924A1|6668398D-A668-4E3E-A5EB-62B293D839F1)\}?$/i; // core and application properties go by these ids
const inDocument = (root: XmlElement): XmlElement => ({ name: '', attributes: {}, children: [root] });

export class Stores {
  readonly #file: Package;
  readonly #main: string;
  #properties: DocumentProperties;
  #parts: { readonly name: string; readonly id: string | undefined; root: XmlElement }[] | undefined;

  constructor(file: Package, main: string, properties: DocumentProperties) {
    this.#file = file;
    this.#main = main;
    this.#properties = properties;
  }

  // With what has been changed.
  get properties(): DocumentProperties {
    return this.#properties;
  }

  // What the control is to show. Undefined if there is no such place.
  value(binding: Binding): string | undefined {
    const key = this.#property(binding);
    return key ? this.#properties[key] ?? '' : this.#find(binding)?.found.value;
  }

  change(binding: Binding, text: string): void {
    const key = this.#property(binding), place = key ? undefined : this.#find(binding);
    if (key) this.#properties = { ...this.#properties, [key]: text || undefined };
    if (!place) return;
    const { part, found: { trail, attribute } } = place;
    part.root = replace(inDocument(part.root), trail, attribute, text).children[0] as XmlElement;
    this.#file.set(part.name, this.#file.type(part.name), part.root);
  }

  #property(binding: Binding): ReturnType<typeof propertyOf> {
    const step = PROPERTIES.test(binding.store ?? '') ? parsePath(binding)?.steps.at(-1) : undefined;
    return step?.uri === undefined ? undefined : propertyOf(`${prefixOf(step.uri)}:${step.name}`);
  }

  // Without an id, or if no part goes by it, in the first part that has the place.
  #find(binding: Binding): { readonly part: { readonly name: string; root: XmlElement }; readonly found: Found } | undefined {
    const path = parsePath(binding), store = binding.store?.toLowerCase(), parts = (this.#parts ??= this.#load());
    if (!path) return undefined;
    const known = parts.some(({ id }) => id === store);
    for (const part of parts) {
      const found = !store || !known || part.id === store ? find(inDocument(part.root), path.steps, path.anywhere, NO_SCOPE) : undefined;
      if (found) return { part, found };
    }
    return undefined;
  }

  #load(): { readonly name: string; readonly id: string | undefined; root: XmlElement }[] {
    const load = (name: string | undefined): XmlElement | undefined => {
      try {
        return name === undefined ? undefined : this.#file.xml(name);
      } catch {
        return undefined; // it is kept as it is, but nothing can be found in it
      }
    };
    return this.#file.relationships(this.#main).filter(({ type, external }) => type === 'customXml' && !external).flatMap(({ target: name }) => {
      const root = load(name);
      return root ? [{ name, id: load(this.#file.related(name, 'customXmlProps'))?.attributes['ds:itemID']?.toLowerCase(), root }] : [];
    });
  }
}

// ---- values and what is shown for them ----

const showDate = ({ value = '', format, language }: NonNullable<ControlStart['date']>): string | undefined => {
  const date = isoDate(value);
  return date && formatDate(date, format || 'M/d/yyyy', language ?? 'en-US');
};

interface Shown {
  readonly text: string;
  readonly props?: Partial<ControlStart>;
}
interface Kind {
  readonly show: (value: string, control: ControlStart) => Shown | undefined; // undefined: it stays as it is
  readonly store: (text: string, control: ControlStart, before: string) => string;
}
const TEXT: Kind = { show: (text) => ({ text: text.replace(/\r\n?/g, '\n') }), store: (text) => text };
const KINDS: Partial<Record<ControlStart['kind'], Kind>> = {
  text: TEXT,
  richText: TEXT,                          // with a binding of this kind it is plain text to Word
  dropdown: {
    show: (value, { items }) => items?.find((item) => item.value === value),
    store: (text, { items }) => items?.find((item) => item.text === text)?.value ?? text,
  },
  comboBox: {
    show: (value, { items }) => items?.find((item) => item.value === value) ?? { text: value },
    store: (text, { items }) => items?.find((item) => item.text === text)?.value ?? text,
  },
  checkbox: {
    show(value, { symbols = { checked: CHECKED, unchecked: UNCHECKED } }) {
      const checked = isOn(value.trim().toLowerCase());
      return { text: (checked ? symbols.checked : symbols.unchecked).text, props: { checked } };
    },
    store: (_, { checked = false }, before) => (/^[01]$/.test(before) ? String(Number(checked)) : String(checked)),
  },
  date: {
    show: (value, { date }) => {
      const now = { ...date, value: fullDate(value.trim()) }, text = date?.stored === 'text' ? value : showDate(now);
      return text === undefined ? undefined : { text, ...(isoDate(now.value) && { props: { date: now } }) };
    },
    store: (text, { date }) => (!date?.value || date.stored === 'text' || showDate(date) !== text ? text : date.stored === 'date' ? date.value.slice(0, 10) : fullDate(date.value).slice(0, 19)),
  },
};

// ---- the text of a control ----

const CHARACTERS: Readonly<Record<string, string>> = { 'w:br': '\n', 'w:cr': '\n', 'w:tab': '\t', 'w:noBreakHyphen': '-' };
const GONE: ReadonlySet<string> = new Set(['w:del', 'w:moveFrom']);
const PROPS = /^w:\w*Pr(Ex)?$/;
const MORE: ReadonlySet<string> = new Set(['w:drawing', 'w:pict', 'w:object', 'w:tbl', 'w:fldChar', 'w:fldSimple', 'mc:AlternateContent', 'm:oMath']); // than a text

function textOf(nodes: readonly XmlNode[]): string {
  let text = '', paragraphs = 0;
  for (const node of nodes) {
    if (!isElement(node) || GONE.has(node.name) || PROPS.test(node.name)) continue;
    if (node.name === 'w:p' && paragraphs++) text += '\n';
    text += node.name === 'w:t' ? textContent(node) : entryOf(CHARACTERS, node.name) ?? textOf(node.children);
  }
  return text;
}
const hasMore = (nodes: readonly XmlNode[]): boolean => nodes.some((node) => isElement(node) && (MORE.has(node.name) || hasMore(node.children)));

// Spaces are not worth a change: how many there are at the ends is not always said.
const isSame = (a: string, b: string): boolean => a === b || a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim();

// The text in place of that in `content`, looking like its beginning, or as `look` says.
function withText(content: XmlElement, text: string, look: XmlElement | undefined): XmlElement {
  const written = (props: XmlElement | undefined): XmlElement => xml('w:r', null, props,
    text.split('\n').flatMap((line, i) => [...(i ? [xml('w:br')] : []), xml('w:t', { 'xml:space': 'preserve' }, line)]));
  let done = false;
  const visit = (element: XmlElement): XmlElement => {
    const children = element.children.flatMap((node): XmlNode[] => {
      if (!isElement(node) || GONE.has(node.name) || PROPS.test(node.name)) return [node];
      if (node.name !== 'w:r') return [visit(node)];
      if (done) return [];
      done = true;
      return [written(look ?? child(node, 'w:rPr'))];
    });
    if (element.name !== 'w:p' || done) return { ...element, children };
    done = true;
    return { ...element, children: [...children, written(look)] };
  };
  const result = visit(content);
  return done ? result : { ...result, children: [...result.children, written(look)] };
}

// ---- reading and writing ----

// The control with what its store says now. `look`: of what is typed into it, for its placeholder looks otherwise.
export function fill(control: ControlStart, content: XmlElement | undefined, look: XmlElement | undefined, stores: Stores): { readonly control: ControlStart; readonly content: XmlElement | undefined } {
  const { binding, placeholder, ...others } = control, kind = KINDS[control.kind];
  const value = binding && !binding.version && kind && content && !hasMore(content.children) ? stores.value(binding) : undefined;
  if (!binding || !kind || !content || value === undefined) return { control, content };
  const text = placeholder ? '' : textOf(content.children), now = value ? kind.show(value, control) : undefined;
  if (!now || isSame(now.text, text)) return { control: { ...control, binding: { ...binding, shown: text } }, content };
  return { control: { ...others, ...now.props, binding: { ...binding, shown: now.text } }, content: withText(content, now.text, placeholder ? look : undefined) };
}

// Writes back what has been changed.
export function store(control: ControlStart, content: readonly XmlElement[], stores: Stores): void {
  const { binding, placeholder } = control, kind = KINDS[control.kind];
  if (!kind || binding?.shown === undefined) return;
  const text = placeholder ? '' : textOf(content);
  if (!isSame(text, binding.shown)) stores.change(binding, text && kind.store(text, control, stores.value(binding) ?? ''));
}
