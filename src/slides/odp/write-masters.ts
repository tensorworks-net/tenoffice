// Masters and layouts → master pages. A layout that OpenDocument has too, a mere arrangement of placeholders on its master,
// is an element that says so and leaves the master page as it is. Any other is a master page of its own, with what the master
// has under it, as LibreOffice does it.
import type { Drawing, Frame, ListStyle, Placeholder, Shape } from '../../core/drawing/model.ts';
import { OFFICE_THEME } from '../../core/drawing/office-theme.ts';
import type { FindDiagram } from '../../core/drawing/ooxml/diagrams.ts';
import { entryOf } from '../../core/entries.ts';
import { equal } from '../../core/equal.ts';
import { append } from '../../core/lists.ts';
import type { Size } from '../../core/odf/fills.ts';
import { parseKept } from '../../core/odf/kept.ts';
import { writeGraphicStyle, type LookOf } from '../../core/odf/look.ts';
import { plainLook } from '../../core/odf/resolve.ts';
import type { StyleBook } from '../../core/odf/output.ts';
import { writeTheme } from '../../core/odf/theme.ts';
import { encodeName } from '../../core/odf/values.ts';
import { isElement, xml, type XmlElement } from '../../core/package/xml.ts';
import type { Layout, Slide, SlideBase } from '../model.ts';
import { backgroundOf, behind, resolveDrawing, sheetAt, sheetOfLayout, sheetOfMaster, sheetOfNotes, stylesOf, type Sheet } from '../resolve/index.ts';
import { arrange, isEdge, PAGE_LAYOUT, signature, usualFor, type Edge, type Ground } from './arrangements.ts';
import { edgesOf, patternText, withStands } from './write-footers.ts';
import { BODY, fillOfBackground, idsFor, isEmptyShape, NO_LINE, NONE, PageWriter, useColors, wholeLook, type PageStyles, type Shared } from './write-pages.ts';
import { outlineStyles, plainStyle } from './write-texts.ts';

export interface MasterPage {
  readonly name: string;
  readonly styles: PageStyles;
  readonly edges: ReadonlyMap<Edge, Shape>; // what slides on it can show by saying so
  readonly sheet: Sheet;                   // that they are on
}

// A page with a background of its own says that the one of its master is not there: PowerPoint, which shows a page's own only then, goes
// by this common style. LibreOffice shows none at all where that is said, but does not ask the parents of the styles of pages.
export const OWN_BACKGROUND = xml('style:style', { 'style:name': 'Own_20_background', 'style:display-name': 'Own background', 'style:family': 'drawing-page' }, xml('style:drawing-page-properties', { 'presentation:background-visible': 'false' }));

// The style of a page with this background. Nothing at all behind it is white.
export function pageStyle(fill: LookOf['fill'], more: Readonly<Record<string, string | undefined>>, children: readonly (XmlElement | undefined)[], book: StyleBook, { out }: Shared, size?: Size, parent?: string): string | undefined {
  const { graphic } = writeGraphicStyle(fill ? { fill: fill.type === 'none' ? { type: 'solid', color: { rgb: 'FFFFFF' } } : fill, ...(size && { size }) } : {}, out);
  const properties = xml('style:drawing-page-properties', { ...(graphic && { 'draw:background-size': 'border', ...graphic.attributes }), ...more }, graphic?.children, children);
  return Object.keys(properties.attributes).length ? book.style('drawing-page', [properties], { parent }) : undefined;
}

const isTitle = ({ type }: Placeholder): boolean => type === 'title' || type === 'centeredTitle';
const isContent = ({ type }: Placeholder): boolean => !isTitle({ type }) && !isEdge(type) && type !== 'slideImage';
const holderOf = (drawings: readonly Drawing[], wanted: (placeholder: Placeholder) => boolean): Shape | undefined =>
  drawings.find((drawing): drawing is Shape => drawing.type === 'shape' && drawing.placeholder !== undefined && wanted(drawing.placeholder));

export interface MasterOptions {
  readonly sizes: { readonly slides: string; readonly notes: string }; // names of page layouts
  readonly diagrams: ((base: SlideBase) => FindDiagram | undefined) | undefined;
  readonly fromOdf: boolean;
}

export class MasterWriter {
  readonly pages: XmlElement[] = [];
  readonly #shared: Shared;
  readonly #options: MasterOptions;
  readonly #byLayout = new Map<string, { readonly page: MasterPage; readonly arrangement: string }>();
  readonly #names = new Set<string>();
  readonly #arrangements = new Map<string, string>(); // names by what tells them apart

  // All layouts are written, for the next slide may stand on any, but of mere arrangements only those that slides have.
  constructor(shared: Shared, options: MasterOptions) {
    const { presentation } = shared, { masters, layouts, masterOrder, slides } = presentation, used = new Set(slides.map(({ layout }) => layout));
    this.#shared = shared;
    this.#options = options;
    for (const id of masterOrder) {
      const master = entryOf(masters, id);
      if (!master) continue;
      const ground = groundOf(id, master.shapes), all = [...new Set([...master.layouts, ...used])].filter((layout) => entryOf(layouts, layout)?.master === id), arrangements = all.filter((layout) => isArranged(entryOf(layouts, layout)!, ground));
      const arranged = arrangements.filter((layout) => used.has(layout)), own = all.filter((layout) => used.has(layout) || !arrangements.includes(layout));
      if (arranged.length || !own.length) {
        const subtitled = [...arranged, ...master.layouts].find((id) => { const layout = entryOf(layouts, id); return layout && saysSubtitle(layout) && isArranged(layout, ground); }), page = this.#page(sheetOfMaster(presentation, id), master.name, subtitled);
        for (const layout of arranged) this.#byLayout.set(layout, { page, arrangement: this.#arrangement(parseKept(entryOf(layouts, layout)!.extra!)[0]!) });
      }
      for (const layout of own) {
        if (!arranged.includes(layout)) this.#byLayout.set(layout, { page: this.#page(sheetOfLayout(presentation, layout), entryOf(layouts, layout)!.name, layout), arrangement: this.#arrangement(usualFor(entryOf(layouts, layout)!)) });
      }
    }
    if (!this.pages.length) this.#page(sheetOfMaster(presentation, ''), 'Default', undefined);
  }

  // What a slide stands on.
  of(layout: string): { readonly page: MasterPage; readonly arrangement: string | undefined } {
    return this.#byLayout.get(layout) ?? { page: this.#first!, arrangement: undefined };
  }
  #first: MasterPage | undefined;         // there is always one

  get styles(): PageStyles {
    return this.#first!.styles;
  }

  #arrangement(element: XmlElement): string {
    const key = signature(element), known = this.#arrangements.get(key), wanted = element.attributes['style:name'] ?? 'AL1T1';
    if (known) return known;
    const taken = new Set(this.#arrangements.values()), suffix = /^AL\d+(T\d+)$/.exec(wanted)?.[1], stem = suffix ? 'AL' : wanted.replace(/(?<!\d)\d+$/, '');
    let name = wanted;
    for (let i = 1; taken.has(name); i++) name = `${stem}${i}${suffix ?? ''}`;
    this.#arrangements.set(key, name);
    this.#shared.common.push({ ...element, name: PAGE_LAYOUT, attributes: { ...element.attributes, 'style:name': name } });
    return name;
  }

  #page(sheet: Sheet, wanted: string | undefined, subtitled: string | undefined): MasterPage {
    const shared = this.#shared, { out, common, presentation } = shared, { layout, master, theme } = sheet, { sizes, diagrams, fromOdf } = this.#options;
    let display = wanted || theme.name || 'Default';
    for (let i = 2; this.#names.has(display); i++) display = `${wanted || theme.name || 'Default'} ${i}`;
    this.#names.add(display);
    useColors(out, sheet);
    const name = encodeName(display), styles = this.#styles(sheet, name, display, subtitled), book = out.master, background = fillOfBackground(backgroundOf(sheet), theme);
    common.push(xml('style:style', { 'style:name': `${name}-background`, 'style:display-name': `${display}-background`, 'style:family': 'presentation' }, writeGraphicStyle({ line: NO_LINE, fill: background ?? NONE, size: presentation }, out).graphic));
    const own = layout ? { base: layout, shapes: onOwnPage(layout.shapes, sheet) } : { base: master ?? { shapes: [] }, shapes: master?.shapes ?? [] }, under = layout ? behind(sheet).flatMap(({ shapes }) => shapes) : [];
    const write = (shapes: readonly Drawing[], base: SlideBase, on: Sheet): (XmlElement | undefined)[] => {
      const writer = new PageWriter(shared, on, shapes, { book, styles, layer: 'backgroundobjects', ids: idsFor(shapes, shared.newId), diagram: diagrams?.(base) });
      return shapes.map((shape) => writeOnMaster(shape, writer, fromOdf));
    };
    const drawings = [...(under.length && master ? write(under, master, sheetOfMaster(presentation, layout!.master)) : []), ...write(own.shapes, own.base, sheet)];
    this.pages.push(xml('style:master-page', { 'style:name': name, 'style:display-name': display === name ? undefined : display, 'style:page-layout-name': sizes.slides, 'draw:style-name': pageStyle(background, {}, [], book, shared, presentation) },
      !(fromOdf && equal(theme.colors, OFFICE_THEME.colors)) && writeTheme(theme, out.rgb.bind(out)), drawings, this.#notes(styles)));
    const page: MasterPage = { name, styles, edges: edgesOf(own.shapes), sheet };
    this.#first ??= page;
    return page;
  }

  #notes(styles: PageStyles): XmlElement | undefined {
    const { notesMaster } = this.#shared.presentation, sheet = notesMaster && sheetAt(this.#shared.presentation, ['notesMaster']);
    if (!notesMaster || !sheet) return undefined;
    const { out } = this.#shared, writer = new PageWriter(this.#shared, sheet, notesMaster.shapes, { book: out.master, styles, layer: 'backgroundobjects', diagram: this.#options.diagrams?.(notesMaster) });
    return xml('presentation:notes', { 'style:page-layout-name': this.#options.sizes.notes, 'draw:style-name': pageStyle(fillOfBackground(notesMaster.background, sheet.theme), {}, [], out.master, this.#shared) }, notesMaster.shapes.map((shape) => writeOnMaster(shape, writer, this.#options.fromOdf)));
  }

  // The one for handouts, which looks like the first page.
  handout(): XmlElement | undefined {
    const { handoutMaster } = this.#shared.presentation, sheet = handoutMaster && sheetAt(this.#shared.presentation, ['handoutMaster']);
    if (!handoutMaster || !sheet || !this.#first) return undefined;
    const { out } = this.#shared, writer = new PageWriter(this.#shared, sheet, handoutMaster.shapes, { book: out.master, styles: this.#first.styles, layer: 'backgroundobjects', diagram: this.#options.diagrams?.(handoutMaster) });
    return xml('style:handout-master', { 'style:page-layout-name': this.#options.sizes.notes, 'draw:style-name': pageStyle(fillOfBackground(handoutMaster.background, sheet.theme), {}, [], out.master, this.#shared) }, handoutMaster.shapes.map((shape) => writeOnMaster(shape, writer, this.#options.fromOdf)));
  }

  // ---- common styles ----

  #styles(sheet: Sheet, name: string, display: string, subtitled: string | undefined): PageStyles {
    const { presentation, out, texts, common } = this.#shared, { master, layout, theme } = sheet, { defaultText } = presentation, called = (what: string) => ({ name: `${name}-${what}`, display: `${display}-${what}` });
    const drawings = [...(layout?.shapes ?? []), ...(master?.shapes ?? [])], look = (shape: Shape | undefined, on = sheet): LookOf => wholeLook(shape && resolveDrawing(shape, on), on);
    // In OpenDocument what the shape on a master says of its text is its own, and no slide has it.
    const text = (shape: Shape | undefined, usual: ListStyle | undefined, on = sheet): readonly (ListStyle | undefined)[] => (shape && !(this.#options.fromOdf && usual) ? stylesOf(shape, on, plainLook(resolveDrawing(shape, on), theme).text) : [usual]);
    const add = <T extends { readonly style: unknown; readonly elements: readonly XmlElement[] }>({ style, elements }: T): T['style'] => { append(common, elements); return style; };
    const title = holderOf(drawings, isTitle), body = mainOf(layout?.shapes ?? []) ?? mainOf(master?.shapes ?? []), on = subtitled === undefined ? undefined : sheetOfLayout(presentation, subtitled), subtitle = on && holderOf(on.layout!.shapes, ({ type }) => type === 'subtitle');
    const target = new PageWriter(this.#shared, sheet, [], { book: out.master, styles: undefined as never }).target;
    const styles = {
      title: add(plainStyle(called('title'), text(title, master?.titleStyle), look(title), texts, out)),
      outline: add(outlineStyles(called('outline'), text(body, master?.bodyStyle), look(body), texts, target)),
      subtitle: subtitle && add(plainStyle(called('subtitle'), text(subtitle, undefined, on), look(subtitle, on), texts, out)),
      edge: add(plainStyle(called('backgroundobjects'), [defaultText, master?.otherStyle], { fill: NONE, line: NO_LINE, body: BODY }, texts, out)),
    };
    const behindNotes = sheetOfNotes(presentation, NO_SLIDE), { shapes, textStyle } = behindNotes.notesMaster!, notes = holderOf(shapes, ({ type }) => type === 'body');
    useColors(out, behindNotes);
    const all = { ...styles, notes: add(plainStyle(called('notes'), text(notes, textStyle, behindNotes), look(notes, behindNotes), texts, out)) };
    useColors(out, sheet);
    return all;
  }
}

const NO_SLIDE: Slide = { id: '', layout: '', shapes: [] };

// The placeholder that the outline of a page is like.
const mainOf = (drawings: readonly Drawing[]): Shape | undefined => ['object', 'body', undefined].map((wanted) => holderOf(drawings, (placeholder) => isContent(placeholder) && placeholder.type !== 'subtitle' && (!wanted || placeholder.type === wanted))).find(Boolean);

// A page has one outline. Where a layout has more, that takes up the room of all, which arrangements then divide.
function onOwnPage(shapes: readonly Drawing[], sheet: Sheet): readonly Drawing[] {
  const main = mainOf(shapes), contents = shapes.filter(({ placeholder }) => placeholder && isContent(placeholder) && placeholder.type !== 'subtitle');
  if (!main) return shapes;
  const frame = unionOf(contents.flatMap((shape) => resolveDrawing(shape, sheet).frame ?? []));
  return shapes.flatMap((shape) => (shape === main ? { ...main, placeholder: { ...main.placeholder!, type: 'body' }, ...(frame && { frame }) } : contents.includes(shape) ? [] : shape));
}
function unionOf(frames: readonly Frame[]): Frame | undefined {
  if (frames.length < 2) return frames[0];
  const [x, y] = [Math.min(...frames.map((frame) => frame.x)), Math.min(...frames.map((frame) => frame.y))];
  return { x, y, width: Math.max(...frames.map((frame) => frame.x + frame.width)) - x, height: Math.max(...frames.map((frame) => frame.y + frame.height)) - y };
}

// Dates, footers and numbers stand for what the pages say. What a placeholder prompts for, the application knows by itself.
function writeOnMaster(drawing: Drawing, writer: PageWriter, fromOdf: boolean): XmlElement | undefined {
  const { placeholder } = drawing;
  if (!placeholder || drawing.type !== 'shape') return writer.write(drawing);
  if (isEdge(placeholder.type)) return withStands(writer.write({ ...drawing, text: patternText(drawing.text, placeholder.type, fromOdf) }), placeholder.type);
  if (fromOdf || isEmptyShape(drawing)) return writer.write(drawing);
  const { text: _, ...prompt } = drawing;
  return writer.write(prompt);
}

// ---- layouts that are arrangements ----

function groundOf(id: string, shapes: readonly Drawing[]): Omit<Ground, 'looks'> {
  const frameOf = (type: Placeholder['type']): Frame | undefined => shapes.find(({ placeholder }) => placeholder?.type === type)?.frame;
  return { id, title: frameOf('title'), contents: frameOf('body'), edges: [...new Set(shapes.flatMap(({ placeholder }) => (placeholder && isEdge(placeholder.type) ? [placeholder.type] : [])))] };
}

function isArranged({ extra, ...layout }: Layout, ground: Omit<Ground, 'looks'>): boolean {
  const [element] = extra ? parseKept(extra) : [];
  if (element?.name !== PAGE_LAYOUT) return false;
  const subtitle = holderOf(layout.shapes, ({ type }) => type === 'subtitle'), looks = subtitle ? { subtitle: { ...(subtitle.listStyle && { listStyle: subtitle.listStyle }), ...(subtitle.body && { body: subtitle.body }) } } : {};
  const { extra: _, ...arranged } = arrange({ ...element, children: element.children.filter(isElement) }, { ...ground, looks });
  return equal(arranged, layout);
}
const saysSubtitle = ({ shapes }: Layout): boolean => {
  const subtitle = holderOf(shapes, ({ type }) => type === 'subtitle');
  return subtitle !== undefined && (subtitle.listStyle !== undefined || Object.keys(subtitle.body ?? {}).length > 0);
};
