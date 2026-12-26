// Master pages ↔ masters and the layouts on them. The formatting of titles and outlines is in common styles that go by the
// master's name; files of other programs have none, and there it is that of the text in the master's own title and outline.
import { entryOf, setEntry } from '../../core/entries.ts';
import { equal } from '../../core/equal.ts';
import type { Drawing, ListStyle, Placeholder, TextLevel } from '../../core/drawing/model.ts';
import { cascadeCharacter } from '../../core/drawing/paint/paragraphs.ts';
import { OFFICE_THEME } from '../../core/drawing/office-theme.ts';
import type { ColorMap, Theme } from '../../core/drawing/theme.ts';
import type { Size } from '../../core/odf/fills.ts';
import { fillOf, graphicOf, withInsets } from '../../core/odf/look.ts';
import { styleOf } from '../../core/odf/shapes.ts';
import type { OdfStyle, OdfStyles } from '../../core/odf/styles.ts';
import { bodyOf } from '../../core/odf/text.ts';
import { readTheme } from '../../core/odf/theme.ts';
import { decodeName, defined, length, type Mutable } from '../../core/odf/values.ts';
import { child, serialize, xml, type XmlElement } from '../../core/package/xml.ts';
import { isParagraph, type RichText } from '../../core/text/text.ts';
import type { Background, Layout, Master, NotesMaster } from '../model.ts';
import { arrange, closest, isEdge, KINDS, signature, STANDARD, type Edge, type Ground } from './arrangements.ts';
import { drawingsOf, PageReader, relativeBody, type Behind, type Book } from './drawings.ts';
import { edgeIn, inMaster, pageLook, type Patterns } from './footers.ts';
import { inkIn, inkOn, type Ink } from '../../core/odf/ink.ts';
import { relative, wordsOf } from './texts.ts';

export const COLOR_MAP: ColorMap = Object.fromEntries([['bg1', 'lt1'], ['tx1', 'dk1'], ['bg2', 'lt2'], ['tx2', 'dk2'], ...['accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'].map((slot) => [slot, slot])]);
const FIRST_ID = 2147483648;

export interface MasterPage {
  readonly id: string;
  readonly element: XmlElement;
  readonly master: Mutable<Master>;
  readonly ground: Ground;
  readonly ink: Ink;
  readonly patterns: Patterns;
  readonly size: PageSize | undefined;
  readonly layouts: Map<string, string>;   // by what tells them apart: their ids
}

// How large the pages of a master are, and their margins if there are any: they are only lines to align with.
export interface PageSize extends Size { readonly margins?: XmlElement }
export function pageSize({ attributes }: XmlElement, styles: OdfStyles): PageSize | undefined {
  const look = child(styles.named('style:page-layout', attributes['style:page-layout-name']), 'style:page-layout-properties')?.attributes ?? {};
  const [width, height] = [length(look['fo:page-width']), length(look['fo:page-height'])], margins = Object.entries(look).filter(([name, value]) => name.startsWith('fo:margin') && length(value));
  return width && height ? { width, height, ...(margins.length && { margins: xml('style:page-layout-properties', Object.fromEntries(margins)) }) } : undefined;
}

export class Masters {
  readonly pages: MasterPage[] = [];
  readonly layouts: Record<string, Layout> = {};
  readonly themes: Record<string, Theme> = {};
  readonly #book: Book;
  readonly #styles: OdfStyles;
  readonly #count: number;                 // of masters: the numbers of layouts come after theirs
  readonly #byName = new Map<string, MasterPage>();

  constructor(elements: readonly XmlElement[], book: Book, styles: OdfStyles) {
    this.#book = book;
    this.#styles = styles;
    this.#count = Math.max(1, elements.length);
    for (const element of elements) this.add(element);
  }

  add(element: XmlElement): MasterPage {
    const page = this.#read(element, String(FIRST_ID + this.pages.length));
    this.pages.push(page);
    this.#byName.set(element.attributes['style:name'] ?? '', page);
    for (const standard of STANDARD) this.#layout(page, standard);
    return page;
  }

  of(name: string | undefined): MasterPage | undefined {
    return this.#byName.get(name ?? '') ?? this.pages[0];
  }

  // The layout for a page: that it names, or that with what is on the page.
  layoutOf(page: MasterPage, name: string | undefined, classes: readonly string[]): string {
    return this.#layout(page, this.#styles.named('style:presentation-page-layout', name) ?? closest(classes));
  }

  #layout(page: MasterPage, element: XmlElement): string {
    const key = signature(element), known = page.layouts.get(key);
    if (known) return known;
    const id = String(FIRST_ID + this.#count + Object.keys(this.layouts).length);
    setEntry(this.layouts, id, { ...arrange(element, page.ground), extra: serialize(element) });
    page.layouts.set(key, id);
    page.master.layouts = [...page.master.layouts, id];
    return id;
  }

  #theme(element: XmlElement, title: ListStyle, body: ListStyle): string {
    const latin = (style: ListStyle): string | undefined => cascadeCharacter([style], 0).font?.latin || undefined, minor = latin(body) ?? latin(title), major = latin(title) ?? minor;
    const fallback = { ...OFFICE_THEME, name: 'Office', major: { ...OFFICE_THEME.major, ...(major && { latin: major }) }, minor: { ...OFFICE_THEME.minor, ...(minor && { latin: minor }) } };
    const theme = readTheme(child(element, 'loext:theme') ?? this.#styles.default('loext:theme'), fallback), same = Object.entries(this.themes).find(([, one]) => equal(one, theme));
    if (same) return same[0];
    const id = `theme${Object.keys(this.themes).length + 1}`;
    setEntry(this.themes, id, theme);
    return id;
  }

  #read(element: XmlElement, id: string): MasterPage {
    const { attributes } = element, name = attributes['style:name'] ?? '', reader = new PageReader(this.#book, this.#styles, '', name, element), styles = this.#styles, { texts } = reader, { defaultText } = this.#book;
    const named = (what: string): OdfStyle | undefined => styles.find('presentation', `${name}-${what}`), elements = drawingsOf(element), holds = (kind: string): XmlElement | undefined => elements.find((one) => one.attributes['presentation:class'] === kind);
    const ink = (reader.ink = inkOn(pageLook(element, styles).look, styles) ?? inkIn(named('background'), styles) ?? 'tx1');
    const styleFor = (what: string, holder: XmlElement | undefined): ListStyle => {
      const style = named(what) ?? (holder && styleOf(holder, reader.input)), own = relative(texts.full(style, { ink }), []) ?? { levels: [] };
      return named(what) || !holder ? own : { levels: levelsOf(texts.read(child(holder, 'draw:text-box') ?? holder, style, [], { ink }).text, own) };
    };
    const titleStyle = styleFor('title', holds('title')), bodyStyle = styleFor('outline1', holds('outline'));
    const shapes: Drawing[] = [], edges = new Map<Edge, { element: XmlElement; drawing: Drawing }>();
    let contents = 0;
    for (const one of elements) {
      const kind = entryOf(KINDS, one.attributes['presentation:class'] ?? ''), within = kind ? undefined : edgeIn(one), edge = kind && isEdge(kind.type) ? kind.type : within && !edges.has(within) ? within : undefined;
      if (!kind && !edge) {
        const drawing = reader.read(one);
        if (drawing) shapes.push(drawing);
        continue;
      }
      const placeholder: Placeholder = edge ? { type: edge, index: shapes.length + 1 } : kind!.type === 'title' ? kind! : { ...kind!, type: kind!.type === 'object' ? 'body' : kind!.type, index: ++contents };
      const behind: Behind = { drawings: [], styles: edge ? [defaultText] : placeholder.type === 'title' ? [titleStyle] : [bodyStyle] }, drawing = reader.placeholder(one, placeholder, behind, inMaster);
      if (!drawing) continue;
      shapes.push(drawing);
      if (edge && !edges.has(edge)) edges.set(edge, { element: one, drawing });
    }
    const body = shapes.find((shape) => shape.placeholder?.type === 'body'), title = shapes.find((shape) => shape.placeholder?.type === 'title'), subtitle = named('subtitle');
    const listStyle = subtitle && relative(texts.full(subtitle, { ink }), [bodyStyle, body?.type === 'shape' ? body.listStyle : undefined]);
    const ground: Ground = {
      id, title: title?.frame, contents: body?.frame, edges: [...edges.keys()],
      looks: subtitle ? { subtitle: { ...(listStyle && { listStyle }), body: relativeBody(withInsets(bodyOf(subtitle, reader.input)), (body?.type === 'shape' && body.body) || {}) } } : {},
    };
    const size = pageSize(element, styles), background = this.background(element, named('background'), styles, reader, size);
    const master: Mutable<Master> = {
      name: attributes['style:display-name'] ?? decodeName(name), theme: this.#theme(element, titleStyle, bodyStyle), colorMap: COLOR_MAP, layouts: [], ...(background && { background }), shapes: reader.joined(shapes), titleStyle, bodyStyle,
    };
    return { id, element, master, ground, ink, patterns: this.#patterns(edges, reader), size, layouts: new Map() };
  }

  // Its own, or that of the common style for the backgrounds of a master.
  background(page: XmlElement, common: OdfStyle | undefined, styles: OdfStyles, { input }: PageReader, size?: Size): Background | undefined {
    const { style, look } = pageLook(page, styles);
    const own = look['draw:fill'] !== undefined && look['draw:fill'] !== 'none' ? fillOf({ attributes: look, themed: (attribute, name) => styles.properties(style, 'style:drawing-page-properties').findLast((layer) => entryOf(layer.attributes, attribute) !== undefined && child(layer, name)) }, input, undefined, size) : undefined;
    const fill = own ?? (common && fillOf(graphicOf(common, input), input, undefined, size));
    return fill && fill.type !== 'none' ? { fill } : undefined;
  }

  // The masters of the notes and of handouts, which each master has for its pages; ours are those of the first.
  notesMaster(page: MasterPage, element: XmlElement, what: 'notes' | 'handout'): NotesMaster & { readonly patterns: Patterns } {
    const reader = new PageReader(this.#book, this.#styles, '', page.element.attributes['style:name']), { defaultText } = this.#book, { texts } = reader, style = this.#styles.find('presentation', `${page.element.attributes['style:name']}-notes`), edges = new Map<Edge, { element: XmlElement; drawing: Drawing }>();
    const textStyle = relative(texts.full(style ?? this.#styles.find('graphic', 'standard')), []), shapes: Drawing[] = [];
    for (const one of drawingsOf(element)) {
      const kind = entryOf(KINDS, one.attributes['presentation:class'] ?? (one.name === 'draw:page-thumbnail' && what === 'notes' ? 'page' : '')), edge = kind && isEdge(kind.type) ? kind.type : undefined;
      if (one.name === 'draw:page-thumbnail' && what === 'handout') continue;
      const drawing = kind ? reader.placeholder(one, { ...kind, index: shapes.length + 1 }, { drawings: [], styles: [edge ? defaultText : textStyle] }, inMaster) : reader.read(one);
      if (!drawing) continue;
      shapes.push(drawing);
      if (edge && !edges.has(edge)) edges.set(edge, { element: one, drawing });
    }
    const background = this.background(element, undefined, this.#styles, reader);
    return { theme: page.master.theme, colorMap: COLOR_MAP, ...(background && { background }), shapes: reader.joined(shapes), ...(textStyle && { textStyle }), patterns: this.#patterns(edges, reader) };
  }

  // Many pages say the same.
  #patterns(shapes: Patterns['shapes'], { texts, input, ink }: PageReader): Patterns {
    const known = new Map<string, RichText>(), { defaultText } = this.#book;
    return { shapes, text: (edge, fields) => {
      const { element, drawing } = shapes.get(edge)!, key = `${edge} ${JSON.stringify(['header', 'footer', 'date-time'].map((what) => fields({ name: `presentation:${what}`, attributes: {}, children: [] })))}`;
      let found = known.get(key);
      if (!found) known.set(key, (found = texts.read(child(element, 'draw:text-box') ?? element, styleOf(element, input), [defaultText, drawing.type === 'shape' ? drawing.listStyle : undefined], { ink, fields, words: wordsOf(element, input.styles) }).text));
      return found;
    } };
  }
}

// The formatting that the first paragraph of each level has, over what holds for all.
function levelsOf({ blocks }: RichText, all: ListStyle): ListStyle['levels'] {
  const levels: (TextLevel | undefined)[] = [];
  for (const block of blocks) {
    if (!isParagraph(block)) continue;
    const { level = 0, ...paragraph } = block.props, base = all.base ?? all.levels[0];
    levels[level] ??= { paragraph: { ...base?.paragraph, ...paragraph }, character: { ...base?.character, ...(block.content[0]?.props ?? block.mark) } };
  }
  return Array.from({ length: Math.max(levels.length, 9) }, (_item, i) => levels[i] ?? levels.findLast((level, at) => level && at < i) ?? all.base ?? all.levels[0] ?? {});
}
