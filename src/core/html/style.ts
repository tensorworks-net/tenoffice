// Which style an element of a page has: what the style sheets, its attributes and its `style` say, in the order of CSS's
// cascade, and what it takes over from around it. Nothing is made up: what nobody said is not there.
//
// Within the body there may be whole pages again, <html> with a head and a body, as the chapters of a book. The style sheets of each are only
// for what is in it.
import { entryOf, setEntry } from '../entries.ts';
import { type XmlElement, elements, isElement, textContent } from '../package/xml.ts';
import { parseDeclarations, parseSheet, type AtRule, type Declaration, type Rule, type Selector, type SelectorTest, type Sheet } from './css.ts';
import { cssFontSize, expand } from './values.ts';

export type Style = Readonly<Record<string, string>>; // by property; short forms are taken apart, lengths in em are in pt

export interface Styled {
  readonly element: XmlElement;
  readonly parent?: Styled;
  readonly own: Style;                     // what was said about this very element
  readonly style: Style;                   // with what it inherits
  readonly size: number;                   // of its font, in points
  readonly names: ReadonlySet<string>;     // of the element and all around it
  readonly look: Look;
  readonly page?: XmlElement;              // the <html> around it, if that is one within the page
}

// What elements of one name have in common of which the same was said, inside others that have theirs in common: the cells of
// a table have a dozen. Whatever is worked out from the styles of an element and of those around it can be kept by it.
export interface Look extends Pick<Styled, 'own' | 'style' | 'size' | 'names'> {
  readonly inside: Map<string, Look>;      // by what was said
}

const MOST_APPLIED = 1_000_000;            // rules, in a page: then only what elements say themselves counts
const MOST_LETTERS = 10_000;               // that variables of variables come to

const INHERITED = new Set([
  'color', 'font-family', 'font-size', 'font-style', 'font-weight', 'font-variant', 'font-variant-caps', 'text-align', 'text-indent', 'text-transform', 'line-height',
  'letter-spacing', 'word-spacing', 'white-space', 'white-space-collapse', 'tab-size', 'direction', 'visibility', 'hyphens', 'overflow-wrap', 'word-break', 'widows', 'orphans',
  'list-style-type', 'list-style-position', 'list-style-image', 'border-collapse', 'border-spacing', 'caption-side', 'empty-cells', 'ruby-align', 'ruby-position', 'writing-mode',
]);
const isInherited = (name: string): boolean => INHERITED.has(name) || name.startsWith('--');

// What browsers add for a page in the old way (HTML 15.3.11): a table does not look like what is around it.
export const QUIRKS = `
table { font-weight: normal; font-style: normal; font-variant: normal; font-size: 12pt; line-height: normal; white-space: normal; text-align: start }`;

interface Placed { readonly rule: Rule; readonly order: number }
type Placing = Map<string, Placed[]>;      // by what the last part of the selector asks for

export class Styles {
  readonly at: readonly AtRule[];
  readonly #defaults: Placing;
  readonly #sheets: Placing;
  readonly #pages = new Map<XmlElement, Placing>(); // the sheets of the pages within the page
  readonly #known = new Map<string, Placing>(); // those by their text: chapters mostly have the same
  #order = 0;
  readonly #inline = new Map<string, readonly Declaration[]>();
  readonly #outermost = new Map<string, Look>();
  #left = MOST_APPLIED;

  // `defaults` is a style sheet for what elements mean without one.
  constructor(root: XmlElement, defaults = '') {
    const usual = parseSheet(defaults), sheets = [...sheetsIn(root)].map(parseSheet);
    this.#order = -usual.rules.length;       // the defaults are weaker than anything
    this.#defaults = this.#placed([usual]);
    this.#sheets = this.#placed(sheets);
    this.at = [usual, ...sheets].flatMap(({ at }) => at);
  }

  #placed(sheets: readonly Sheet[]): Placing {
    const result: Placing = new Map();
    for (const { rules } of sheets) for (const rule of rules) {
      const { id, classes: [name], tag } = rule.selector;
      const key = id ? `#${id}` : name !== undefined ? `.${name}` : tag ?? '*', list = result.get(key), placed = { rule, order: this.#order++ };
      if (list) list.push(placed);
      else result.set(key, [placed]);
    }
    return result;
  }
  #sheetsOf(page: XmlElement | undefined): Placing {
    if (!page) return this.#sheets;
    let found = this.#pages.get(page);
    if (!found) {
      const texts = [...sheetsIn(page)], key = texts.join('\n');
      found = this.#known.get(key) ?? this.#placed(texts.map(parseSheet));
      this.#known.set(key, found);
      this.#pages.set(page, found);
    }
    return found;
  }

  of(element: XmlElement, parent?: Styled): Styled {
    const page = parent && element.name === 'html' ? element : parent?.page, rules = this.#rulesFor(element, parent, page), hints = hintsOf(element, parent?.element), { style = '' } = element.attributes;
    const isAsMade = !parent || (parent.look.style === parent.style && parent.look.size === parent.size);
    const known = !isAsMade ? new Map<string, Look>() : parent ? parent.look.inside : this.#outermost;
    const key = `${element.name}\n${rules.map(({ order }) => order).join()}\n${hints.length ? JSON.stringify(hints) : ''}\n${style}`;
    let look = known.get(key);
    if (!look) known.set(key, (look = this.#look(element.name, this.#inOrder(rules, hints, style), parent)));
    return { element, ...(parent && { parent }), own: look.own, style: look.style, size: look.size, names: look.names, look, ...(page && { page }) };
  }

  #look(element: string, declarations: readonly Declaration[], parent: Styled | undefined): Look {
    const own: Record<string, string> = {};
    const style: Record<string, string> = {};
    if (parent) for (const name in parent.style) if (isInherited(name)) setEntry(style, name, entryOf(parent.style, name)!);

    for (const { name, value } of declarations) if (name.startsWith('--')) setEntry(own, name, setEntry(style, name, value));
    for (const { name, value } of declarations) {
      if (name.startsWith('--')) continue;
      const known = value.includes('var(') ? substitute(value, style) : value;
      if (known !== undefined) for (const [part, said] of expand(name, known)) if (part !== 'text-align' || said !== 'general') setEntry(own, part, said); // which only Excel knows, and an attribute may say more
    }

    const around = parent?.size ?? 12;
    const size = (own['font-size'] === undefined ? undefined : cssFontSize(own['font-size'], around)) ?? around;
    for (const name in own) {
      let value = entryOf(own, name)!;
      const keyword = value.toLowerCase();
      if (keyword === 'inherit' || (keyword === 'unset' && isInherited(name))) {
        const inherited = entryOf(parent?.style, name);
        if (inherited === undefined) { delete own[name]; continue; }
        value = inherited;
      } else if (name === 'font-size') value = `${size}pt`;
      else if (value.includes('em') && !name.startsWith('--') && name !== 'font-family') value = absolute(value, size);
      setEntry(own, name, setEntry(style, name, value));
    }
    // A table is moved by what is around it, its cells are not.
    if (element === 'table' && style['text-align']?.startsWith('-')) delete style['text-align'];
    const names = parent?.names.has(element) ? parent.names : new Set([...parent?.names ?? [], element]);
    return { own, style, size, names, inside: new Map() };
  }

  #rulesFor(element: XmlElement, parent: Styled | undefined, page: XmlElement | undefined): Placed[] {
    const { id, class: names } = element.attributes, found: Placed[] = [], sheets = [this.#defaults, this.#sheetsOf(page)];
    const look = (key: string): void => {
      for (const sheet of sheets) for (const entry of sheet.get(key) ?? []) if (this.#left > 0 && matches(entry.rule.selector, element, parent)) { found.push(entry); this.#left--; }
    };
    look('*');
    look(element.name);
    if (names) for (const name of new Set(names.split(/\s+/))) if (name) look(`.${name}`);
    if (id) look(`#${id}`);
    return found;
  }

  #inOrder(rules: readonly Placed[], hints: readonly Declaration[], style: string): Declaration[] {
    const found = rules.toSorted((a, b) => Number(a.order >= 0) - Number(b.order >= 0) || a.rule.selector.weight - b.rule.selector.weight || a.order - b.order);
    const inline = style ? this.#parse(style) : [];
    const first = found.findIndex(({ order }) => order >= 0);
    const all = [
      ...found.slice(0, first < 0 ? found.length : first).flatMap(({ rule }) => rule.declarations),
      ...hints,
      ...(first < 0 ? [] : found.slice(first).flatMap(({ rule }) => rule.declarations)),
      ...inline,
    ];
    return all.some(({ important }) => important) ? [...all.filter(({ important }) => !important), ...all.filter(({ important }) => important)] : all;
  }

  // The same few styles stand on thousands of elements.
  #parse(text: string): readonly Declaration[] {
    let declarations = this.#inline.get(text);
    if (!declarations) this.#inline.set(text, (declarations = parseDeclarations(text)));
    return declarations;
  }
}

function* sheetsIn(element: XmlElement): Generator<string> {
  for (const inner of elements(element)) {
    if (inner.name === 'html') continue;
    if (inner.name !== 'style') yield* sheetsIn(inner);
    else if (!/print/i.test(inner.attributes.media ?? '')) yield textContent(inner);
  }
}

const absolute = (value: string, size: number): string =>
  value.replace(/(^|[\s,(])([+-]?[\d.]+)(r?em)\b/gi, (_, before: string, number: string, unit: string) => `${before}${Math.round(Number(number) * (unit.length === 3 ? 12 : size) * 1e4) / 1e4}pt`);

function substitute(value: string, style: Style, depth = 0): string | undefined {
  let known = true;
  const result = value.replace(/var\(\s*(--[\w-]+)\s*(?:,((?:[^()]|\([^()]*\))*))?\)/g, (_, name: string, fallback: string | undefined) => {
    const found = entryOf(style, name) ?? fallback?.trim();
    if (found === undefined) known = false;
    return found ?? '';
  });
  if (!known || result.length > MOST_LETTERS) return undefined;
  return result.includes('var(') ? (depth < 8 ? substitute(result, style, depth + 1) : undefined) : result;
}

// ---- selectors ----

const matches = (selector: Selector, element: XmlElement, parent: Styled | undefined): boolean => compare(selector, element, parent) === 'yes';

// 'never': nor will it for anything further out, for what it asks for around the element is not there. Without knowing that
// a selector of five words would try the elements around each other in all combinations.
function compare(selector: Selector, element: XmlElement, parent: Styled | undefined): 'yes' | 'no' | 'never' {
  const { tag, id, classes, tests, before } = selector;
  if (tag && element.name !== tag) return 'no';
  if (id && element.attributes.id !== id) return 'no';
  if (classes.length) {
    const names = (element.attributes.class ?? '').split(/\s+/);
    if (!classes.every((name) => names.includes(name))) return 'no';
  }
  if (!tests.every((test) => passes(test, element, parent))) return 'no';
  if (!before) return 'yes';
  if (!parent) return 'never';
  if (before.relation === '>') return compare(before.selector, parent.element, parent.parent);
  if (before.relation === ' ') {
    if (before.selector.tag && !parent.names.has(before.selector.tag)) return 'never';
    for (let around: Styled | undefined = parent; around; around = around.parent) {
      const found = compare(before.selector, around.element, around.parent);
      if (found !== 'no') return found;
    }
    return 'never';
  }
  const { children, places, first } = siblingsIn(parent.element), place = (places.get(element)?.[0] ?? 0) - 1;
  if (before.relation === '+') return place > 0 ? compare(before.selector, children[place - 1]!, parent) : 'no';
  let from = first.get(before.selector);
  if (from === undefined) {
    const found = children.findIndex((sibling) => matches(before.selector, sibling, parent));
    first.set(before.selector, (from = found < 0 ? Infinity : found));
  }
  return from < place ? 'yes' : 'no';
}

function passes(test: SelectorTest, element: XmlElement, parent: Styled | undefined): boolean {
  switch (test.type) {
    case 'attribute': return attributePasses(entryOf(element.attributes, test.name), test.operator, test.value ?? '');
    case 'not': return !test.selectors.some((selector) => matches(selector, element, parent));
    case 'is': return test.selectors.some((selector) => matches(selector, element, parent));
    case 'link': return element.name === 'a' && element.attributes.href !== undefined;
    case 'root': return element.name === 'html';
    case 'empty': return !element.children.length;
    case 'nth': {
      if (!parent) return false;
      const place = (siblingsIn(parent.element).places.get(element)?.[(test.ofType ? 2 : 0) + (test.fromEnd ? 1 : 0)] ?? 0) - test.offset;
      return test.step === 0 ? place === 0 : place % test.step === 0 && place / test.step >= 0;
    }
  }
}

function attributePasses(actual: string | undefined, operator: string | undefined, value: string): boolean {
  if (actual === undefined) return false;
  switch (operator) {
    case undefined: return true;
    case '=': return actual === value;
    case '~=': return actual.split(/\s+/).includes(value);
    case '|=': return actual === value || actual.startsWith(`${value}-`);
    case '^=': return value !== '' && actual.startsWith(value);
    case '$=': return value !== '' && actual.endsWith(value);
    default: return value !== '' && actual.includes(value);
  }
}

// What is worked out for all the elements beside each other at once: there may be thousands.
interface Siblings {
  readonly children: readonly XmlElement[];
  readonly places: Map<XmlElement, readonly [number, number, number, number]>; // from 1: from the start, the end, and of its name alone
  readonly first: Map<Selector, number>;   // where the first is that the selector means
}
const siblings = new WeakMap<XmlElement, Siblings>();

function siblingsIn(parent: XmlElement): Siblings {
  let found = siblings.get(parent);
  if (!found) {
    const children = parent.children.filter(isElement), counts = new Map<string, number>(), places: Siblings['places'] = new Map();
    const before = children.map(({ name }) => { const count = (counts.get(name) ?? 0) + 1; counts.set(name, count); return count; });
    children.forEach((child, i) => places.set(child, [i + 1, children.length - i, before[i]!, counts.get(child.name)! - before[i]! + 1]));
    siblings.set(parent, (found = { children, places, first: new Map() }));
  }
  return found;
}

// ---- attributes that say what CSS says now ----

const say = (name: string) => (value: string): Declaration[] => (value.trim() ? [{ name, value: value.trim() }] : []);
// What stands behind the number is of no interest: '20.5px' and even '20pt' are 20 pixels.
const size = (name: string) => (value: string): Declaration[] => { const [, number, unit] = /^\s*(\d+(?:\.\d+)?)(%?)/.exec(value) ?? []; return number === undefined ? [] : [{ name, value: `${number}${unit || 'px'}` }]; };
const FONT_SIZES = ['7.5pt', '10pt', '12pt', '13.5pt', '18pt', '24pt', '36pt'];
const LIST_TYPES: Readonly<Record<string, string>> = { 1: 'decimal', a: 'lower-alpha', A: 'upper-alpha', i: 'lower-roman', I: 'upper-roman' };

type Hints = Readonly<Record<string, (value: string) => Declaration[]>>;
const COMMON: Hints = { bgcolor: say('background-color'), dir: say('direction') };
// What browsers call this moves the blocks in it too, such as tables, which `text-align: center` leaves where they are.
const moves = (value: string): Declaration[] => {
  const side = /^\s*(?:(left|right)|(center|middle))\s*$/i.exec(value);
  return side ? [{ name: 'text-align', value: `-webkit-${side[1]?.toLowerCase() ?? 'center'}` }] : say('text-align')(value);
};
const CELL: Hints = { align: moves, valign: say('vertical-align'), width: size('width'), height: size('height'), nowrap: () => [{ name: 'white-space', value: 'nowrap' }] };
const LIST: Hints = { type: (value) => [{ name: 'list-style-type', value: entryOf(LIST_TYPES, value) ?? value.toLowerCase() }] };
const ALIGNED: Hints = { align: say('text-align') };

const HINTS: Readonly<Record<string, Hints>> = {
  font: {
    color: say('color'),
    face: say('font-family'),
    size(value) {
      const number = Number.parseInt(value, 10), level = /^\s*[+-]/.test(value) ? 3 + number : number;
      return Number.isNaN(level) ? [] : [{ name: 'font-size', value: FONT_SIZES[Math.min(7, Math.max(1, level)) - 1]! }];
    },
  },
  body: { text: say('color') },
  table: { width: size('width'), height: size('height'), bordercolor: say('border-color') },
  td: CELL, th: CELL, tr: CELL, tbody: CELL, thead: CELL, tfoot: CELL, col: { width: size('width') }, colgroup: { width: size('width') },
  img: { width: size('width'), height: size('height'), hspace: (value) => [...size('margin-left')(value), ...size('margin-right')(value)], vspace: (value) => [...size('margin-top')(value), ...size('margin-bottom')(value)] },
  p: ALIGNED, div: { align: moves }, h1: ALIGNED, h2: ALIGNED, h3: ALIGNED, h4: ALIGNED, h5: ALIGNED, h6: ALIGNED,
  ul: LIST, ol: LIST, li: LIST,
};

function hintsOf(element: XmlElement, parent: XmlElement | undefined): Declaration[] {
  const { name, attributes } = element, own = entryOf(HINTS, name), hints: Declaration[] = [];
  for (const attribute in attributes) {
    const hint = entryOf(own, attribute) ?? entryOf(COMMON, attribute);
    if (hint) hints.push(...hint(entryOf(attributes, attribute)!));
  }
  if (name === 'center') hints.push(...moves('center'));
  if (parent && name === 'img' && /^(?:left|right)$/i.test(attributes.align ?? '')) hints.push({ name: 'float', value: attributes.align!.toLowerCase() });
  return hints;
}
