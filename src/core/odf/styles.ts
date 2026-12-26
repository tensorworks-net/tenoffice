// The styles of an OpenDocument file, to be looked up by name. A part of the file sees its own automatic styles, which
// stand for formatting done by hand, and the common ones, which have names people know; each may be based on another.
// Beside them are the things that styles name: list styles, data styles, gradients, markers, page layouts.
import { entryOf, setEntry } from '../entries.ts';
import { child, elements, type XmlElement } from '../package/xml.ts';
import type { OdfFile } from './package.ts';
import { decodeName, type Attributes } from './values.ts';

export interface OdfStyle {
  readonly name: string;
  readonly displayName: string;
  readonly family: string;                 // 'paragraph', 'text', 'graphic', 'table-cell'…
  readonly parent?: string;
  readonly automatic: boolean;
  readonly element: XmlElement;
}

const DEEPEST = 100;                       // styles based on each other

export class OdfStyles {
  readonly #automatic: ReadonlyMap<string, OdfStyle>;
  readonly #common: ReadonlyMap<string, OdfStyle>;
  readonly #others: ReadonlyMap<string, OdfStyle>;     // automatic ones of the other part, which some files refer to
  readonly #defaults: ReadonlyMap<string, XmlElement>;
  readonly #named: ReadonlyMap<string, XmlElement>;    // 'draw:gradient Blue'
  readonly #fonts: ReadonlyMap<string, XmlElement>;
  readonly #commonLists: readonly XmlElement[];
  readonly #chains = new WeakMap<OdfStyle, readonly OdfStyle[]>();
  readonly #both = new Map<string, OdfStyle>();
  readonly #merged = new WeakMap<OdfStyle, Map<string, Attributes>>();

  constructor(automatic: ReadonlyMap<string, OdfStyle>, others: ReadonlyMap<string, OdfStyle>, common: ReadonlyMap<string, OdfStyle>,
    defaults: ReadonlyMap<string, XmlElement>, named: ReadonlyMap<string, XmlElement>, fonts: ReadonlyMap<string, XmlElement>, commonLists: readonly XmlElement[]) {
    this.#commonLists = commonLists;
    this.#automatic = automatic;
    this.#others = others;
    this.#common = common;
    this.#defaults = defaults;
    this.#named = named;
    this.#fonts = fonts;
  }

  // What content.xml sees, and what the headers, footers and master pages of styles.xml do.
  // `usual`: common styles that hold unless the file has its own of these names.
  static read(file: OdfFile, usual?: XmlElement): { readonly content: OdfStyles; readonly master: OdfStyles } {
    const common = new Map<string, OdfStyle>(), defaults = new Map<string, XmlElement>(), named = new Map<string, XmlElement>(), fonts = new Map<string, XmlElement>();
    const collect = (parent: XmlElement | undefined, automatic: boolean, into: Map<string, OdfStyle>, own: Map<string, XmlElement>): void => {
      for (const element of elements(parent)) {
        const { attributes } = element, family = attributes['style:family'] ?? '';
        if (element.name === 'style:default-style') defaults.set(family, element);
        else if (element.name === 'style:style') {
          const name = attributes['style:name'] ?? '', above = attributes['style:parent-style-name'];
          into.set(`${family} ${name}`, { name, displayName: attributes['style:display-name'] ?? decodeName(name), family, ...(above && { parent: above }), automatic, element });
        } else {
          const name = attributes['style:name'] ?? attributes['draw:name'] ?? attributes['table:name'] ?? (element.name === 'table:table-template' ? attributes['text:style-name'] : undefined); // the last in old files
          if (name !== undefined && element.name !== 'text:outline-style') own.set(`${element.name} ${name}`, element);
          else defaults.set(element.name, element);
        }
      }
    };
    const inContent = new Map<string, OdfStyle>(), inStyles = file.isFlat ? inContent : new Map<string, OdfStyle>();
    const namedContent = new Map<string, XmlElement>(), namedStyles = file.isFlat ? namedContent : new Map<string, XmlElement>();
    collect(usual, false, common, named);
    collect(file.section('styles.xml', 'office:styles'), false, common, named);
    collect(file.section('styles.xml', 'office:automatic-styles'), true, inStyles, namedStyles);
    if (!file.isFlat) {
      collect(file.section('content.xml', 'office:automatic-styles'), true, inContent, namedContent);
      collect(file.section('content.xml', 'office:styles'), false, common, named); // charts have them here
    }
    for (const part of ['styles.xml', 'content.xml'] as const) {
      for (const face of elements(file.section(part, 'office:font-face-decls'), 'style:font-face')) fonts.set(face.attributes['style:name'] ?? '', face);
    }
    const lists = [...named.values()].filter(({ name }) => name === 'text:list-style');
    const view = (own: ReadonlyMap<string, OdfStyle>, others: ReadonlyMap<string, OdfStyle>, ownNamed: ReadonlyMap<string, XmlElement>, otherNamed: ReadonlyMap<string, XmlElement>): OdfStyles =>
      new OdfStyles(own, others, common, defaults, new Map([...otherNamed, ...named, ...ownNamed]), fonts, lists);
    const views = () => ({ content: view(inContent, inStyles, namedContent, namedStyles), master: view(inStyles, inContent, namedStyles, namedContent) });
    if (!meansSides(file.generator) || ![common, inContent, inStyles].some((styles) => [...styles.values()].some(({ element }) => isRtl(child(element, PARAGRAPH)?.attributes)))) return views();
    const { content, master } = views();
    for (const [styles, changed] of [[common, bySides(common, content)], [inContent, bySides(inContent, content)], [inStyles, bySides(inStyles, master)]] as const)
      for (const [key, style] of changed) styles.set(key, style);
    return views();
  }

  find(family: string, name: string | undefined): OdfStyle | undefined {
    if (!name) return undefined;
    const key = `${family} ${name}`;
    return this.#automatic.get(key) ?? this.#common.get(key) ?? this.#others.get(key);
  }

  // The common styles of a family, in the order of the file.
  *common(family?: string): Generator<OdfStyle> {
    for (const style of this.#common.values()) if (family === undefined || style.family === family) yield style;
  }

  // <style:default-style> of a family, or something there is one of, such as 'text:outline-style'.
  default(name: string): XmlElement | undefined {
    return this.#defaults.get(name);
  }

  // Something else that has a name: named('text:list-style', 'L1').
  named(kind: string, name: string | undefined): XmlElement | undefined {
    return name === undefined ? undefined : this.#named.get(`${kind} ${name}`);
  }
  // The list styles that are for all of the document.
  get commonLists(): readonly XmlElement[] {
    return this.#commonLists;
  }
  *all(kind: string): Generator<XmlElement> {
    for (const element of this.#named.values()) if (element.name === kind) yield element;
  }

  // Data styles have one name space, whatever their element.
  data(name: string | undefined): XmlElement | undefined {
    if (!name) return undefined;
    for (const kind of DATA_STYLES) {
      const found = this.#named.get(`${kind} ${name}`);
      if (found) return found;
    }
    return undefined;
  }

  font(name: string | undefined): XmlElement | undefined {
    return name === undefined ? undefined : this.#fonts.get(name);
  }
  get fonts(): Iterable<XmlElement> {
    return this.#fonts.values();
  }

  // A style after all it is based on. Styles that are based on themselves are cut short, as are chains no program makes.
  chain(style: OdfStyle | undefined): readonly OdfStyle[] {
    if (!style) return [];
    let chain = this.#chains.get(style);
    if (!chain) {
      const found: OdfStyle[] = [];
      for (let one: OdfStyle | undefined = style; one && found.length < DEEPEST && !found.includes(one); one = this.#parent(one)) found.unshift(one);
      this.#chains.set(style, (chain = found));
    }
    return chain;
  }

  // A style, if there is one, over another that it is not based on.
  over(base: OdfStyle, style: OdfStyle | undefined, family = style?.family ?? base.family): OdfStyle {
    if (!style && family === base.family) return base;
    const key = `${base.family} ${base.name}/${style?.family} ${style?.name}/${family}`;
    let both = this.#both.get(key);
    if (!both) {
      const { parent: _, ...rest } = style ?? base;
      this.#both.set(key, (both = { ...rest, family }));
      this.#chains.set(both, [...this.chain(base), ...this.chain(style)]);
    }
    return both;
  }

  #parent({ family, parent, name, automatic }: OdfStyle): OdfStyle | undefined {
    const key = `${family} ${parent}`;
    return parent === undefined || (parent === name && !automatic) ? undefined : this.#common.get(key) ?? this.#automatic.get(key);
  }

  // All attributes that the properties of one kind ('style:graphic-properties') have in the end: the family's default,
  // then each style of the chain over it.
  attributes(style: OdfStyle | undefined, properties: string, family = style?.family ?? ''): Attributes {
    const start = child(this.#defaults.get(family), properties)?.attributes ?? {};
    if (!style) return start;
    let known = this.#merged.get(style);
    if (!known) this.#merged.set(style, (known = new Map()));
    let result = known.get(properties);
    if (!result) known.set(properties, (result = overlay([start, ...this.chain(style).map(({ element }) => child(element, properties)?.attributes ?? {})])));
    return result!;
  }

  // The same as one element, whose children are the last ones of each name that the chain has. Without the default.
  merged(style: OdfStyle | undefined, properties: string): XmlElement | undefined {
    return mergeLayers(this.chain(style).map(({ element }) => child(element, properties)));
  }

  // The elements of that name in the chain, with the default first: for what is said by children, which do not merge.
  properties(style: OdfStyle | undefined, properties: string, family = style?.family ?? ''): readonly XmlElement[] {
    return [child(this.#defaults.get(family), properties), ...this.chain(style).map(({ element }) => child(element, properties))].filter((element) => element !== undefined);
  }
}

// ---- start and end ----

// LibreOffice before 26.2, and OpenOffice, mean left by "start" and right by "end", in text from right to left as well.
const PARAGRAPH = 'style:paragraph-properties', RELATIVE_SINCE = 26.2;
function meansSides(generator: string): boolean {
  const [, version] = /^(?:LibreOffice|Collabora)\D*(\d+\.\d+)/.exec(generator) ?? [];
  return version ? Number(version) < RELATIVE_SINCE : /(?:Open|Star|Neo|Br)Office/.test(generator);
}
const isRtl = (attributes: Attributes | undefined): boolean => /^rl(?:-tb)?$/.test(attributes?.['style:writing-mode'] ?? '');

// The styles that have to say it the other way round, or at all, for their paragraphs to be on the side that was meant.
function bySides(styles: ReadonlyMap<string, OdfStyle>, all: OdfStyles): readonly (readonly [key: string, style: OdfStyle])[] {
  return [...styles].flatMap(([key, style]) => {
    const own = child(style.element, PARAGRAPH), { 'fo:text-align': side, 'style:writing-mode': direction } = own?.attributes ?? {};
    if (!own || (side === undefined && direction === undefined)) return [];
    const look = all.attributes(style, PARAGRAPH), meant = look['fo:text-align'];
    if (meant !== 'start' && meant !== 'end') return [];
    const said = isRtl(look) ? (meant === 'start' ? 'end' : 'start') : meant;
    if (said === side) return [];
    const changed = { ...own, attributes: { ...own.attributes, 'fo:text-align': said } };
    return [[key, { ...style, element: { ...style.element, children: style.element.children.map((one) => (one === own ? changed : one)) } }] as const];
  });
}

// Attributes over attributes. Some say the same thing in other words: there what is said above holds, whichever it is.
export function overlay(layers: readonly Attributes[]): Attributes {
  const all: Record<string, string> = {};
  for (const layer of layers) {
    for (const [name, value] of Object.entries(layer)) {
      const others = entryOf(RIVALS, name);
      if (others) for (const other of others) if (!(Object.hasOwn(layer, other))) delete all[other];
      setEntry(all, name, value);
    }
  }
  return all;
}
const sides = (name: string): readonly string[] => ['left', 'right', 'top', 'bottom'].map((side) => `${name}-${side}`);
const RIVALS: Readonly<Record<string, readonly string[]>> = {
  'fo:color': ['style:use-window-font-color'], 'fo:font-family': ['style:font-name'], 'style:font-family-asian': ['style:font-name-asian'], 'style:font-family-complex': ['style:font-name-complex'],
  'fo:line-height': ['style:line-height-at-least', 'style:line-spacing'], 'style:line-height-at-least': ['fo:line-height', 'style:line-spacing'], 'style:line-spacing': ['fo:line-height', 'style:line-height-at-least'],
  'fo:font-variant': ['fo:text-transform'], 'fo:text-transform': ['fo:font-variant'],
  'fo:margin': sides('fo:margin'), 'fo:padding': sides('fo:padding'), 'fo:border': sides('fo:border'),
};

// Properties over properties, the weakest first, as one element.
export function mergeLayers(all: readonly (XmlElement | undefined)[]): XmlElement | undefined {
  const layers = all.filter((element) => element !== undefined);
  if (layers.length < 2) return layers[0];
  const children = new Map<string, XmlElement>();
  for (const layer of layers) {
    // What a layer says by an attribute, the theme color below does not hold for any more.
    for (const name of [...children.keys()]) if (name.endsWith('complex-color') && entryOf(COLORED, name)?.some((attribute) => Object.hasOwn(layer.attributes, attribute))) children.delete(name);
    for (const inner of elements(layer)) children.set(inner.name, inner);
  }
  return { name: layers[0]!.name, attributes: overlay(layers.map(({ attributes }) => attributes)), children: [...children.values()] };
}

const COLORED: Readonly<Record<string, readonly string[]>> = {
  'loext:char-complex-color': ['fo:color', 'style:use-window-font-color'], 'loext:char-background-complex-color': ['fo:background-color'], 'loext:background-complex-color': ['fo:background-color'],
};

export const DATA_STYLES = [
  'number:number-style', 'number:date-style', 'number:time-style', 'number:percentage-style', 'number:currency-style', 'number:boolean-style', 'number:text-style',
] as const;

export const isDataStyle = (name: string): boolean => (DATA_STYLES as readonly string[]).includes(name);
