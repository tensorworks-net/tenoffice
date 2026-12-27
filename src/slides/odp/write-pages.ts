// The drawings of one page, whichever it is: a slide, the notes for it, or a master page. A placeholder is written with all
// that it takes from the layout and the master, but for what the common style says that it is based on.
import type { DiagramFrame, Drawing, DrawingTable, ListStyle, Shape, TextBody } from '../../core/drawing/model.ts';
import { cascadeCharacter, cascadeParagraph } from '../../core/drawing/paint/paragraphs.ts';
import type { Theme } from '../../core/drawing/theme.ts';
import { entryOf } from '../../core/entries.ts';
import { equal } from '../../core/equal.ts';
import type { OdfTarget, TextOwner } from '../../core/odf/context.ts';
import { inkOver, type Ink } from '../../core/odf/ink.ts';
import type { LookOf } from '../../core/odf/look.ts';
import type { OdfOutput, StyleBook } from '../../core/odf/output.ts';
import { fillFrom, plainLook } from '../../core/odf/resolve.ts';
import { writeDrawing, type Place } from '../../core/odf/shapes-write.ts';
import { writeShapeText } from '../../core/odf/text-write.ts';
import { numberedName, templateName } from '../../core/odf/table-styles.ts';
import { themeFonts } from '../../core/odf/theme.ts';
import type { XmlElement } from '../../core/package/xml.ts';
import type { CharacterProps, ParagraphProps } from '../../core/text/properties.ts';
import type { RichText } from '../../core/text/text.ts';
import type { Background, Presentation } from '../model.ts';
import { backgroundOf, resolveDrawing, stylesOf, type Sheet } from '../resolve/index.ts';
import { isEdge } from './arrangements.ts';
import { writePageField } from './fields.ts';
import { isBlank } from './texts.ts';
import type { NamedStyle, TextWriter } from './write-texts.ts';

// What all pages share.
export interface Shared {
  readonly presentation: Presentation;
  readonly out: OdfOutput;
  readonly texts: TextWriter;
  readonly standard: NamedStyle;           // of shapes that are no placeholders
  readonly tableStyles: Map<string, { readonly id: string; readonly sheet: Sheet }>; // by name, those that are used, and where first: in another theme they look different
  readonly nameOf: (slide: string) => string;
  readonly newId: () => string;
  readonly common: XmlElement[];           // styles for all of the file
}

// The common styles that go with a master page.
export interface PageStyles {
  readonly title: NamedStyle;
  readonly outline: NamedStyle;
  readonly subtitle: NamedStyle | undefined;
  readonly notes: NamedStyle;
  readonly edge: NamedStyle;                // headers, footers, dates and numbers
}

export const NONE = { type: 'none' } as const, NO_LINE = { fill: NONE } as const;
export const BODY = { insetLeft: 7.2, insetTop: 3.6, insetRight: 7.2, insetBottom: 3.6, anchor: 'top', wrap: true, fit: NONE } as const satisfies TextBody;

export const fillOfBackground = (background: Background | undefined, theme: Theme): LookOf['fill'] => {
  if (!background) return undefined;
  if ('fill' in background) return background.fill;
  const { index, color } = background.style;
  return fillFrom(index > 1000 ? theme.backgrounds[index - 1001] : theme.fills[index - 1], color) ?? NONE;
};

// How a shape looks, with what holds where nothing is said.
export function wholeLook(shape: Shape | undefined, { theme }: Sheet): Required<Omit<LookOf, 'effects' | 'size'>> & Pick<LookOf, 'effects'> {
  const { fill, line, effects } = shape ? plainLook(shape, theme) : {};
  return { fill: fill ?? NONE, line: line?.fill ? line : NO_LINE, ...(effects && { effects }), body: { ...BODY, ...shape?.body } };
}

export const isEmptyShape = ({ text }: Shape): boolean => !text || isBlank(text);

export interface PageOptions {
  readonly book: StyleBook;
  readonly styles: PageStyles;
  readonly ids?: ReadonlyMap<string, string>; // of drawings, 'shape', and of paragraphs in them, 'shape/2', that others refer to
  readonly layer?: string;
  readonly playedAs?: OdfTarget['playedAs'];
  readonly number?: number;                // of the slide that a page of notes shows
  readonly diagram?: ((diagram: DiagramFrame) => { readonly shapes: readonly Drawing[] } | undefined) | undefined;
}

export class PageWriter {
  readonly target: OdfTarget;
  readonly #shared: Shared;
  readonly #sheet: Sheet;
  readonly #options: PageOptions;
  readonly #parents = new Map<string, NamedStyle>();
  readonly #drawings: ReadonlyMap<string, Drawing>;
  readonly #ink: Ink;                       // on the page's background

  constructor(shared: Shared, sheet: Sheet, drawings: readonly Drawing[], options: PageOptions) {
    const { out, presentation, nameOf } = shared, { ids, book, diagram, playedAs } = options, { theme } = sheet;
    this.#shared = shared;
    this.#sheet = sheet;
    this.#options = options;
    this.#drawings = new Map(allOf(drawings).map((drawing) => [drawing.id, drawing]));
    useColors(out, sheet);
    this.#ink = inkOver(fillOfBackground(backgroundOf(sheet), theme), out.rgb.bind(out)) ?? 'tx1';
    this.target = {
      out, book, theme, idOf: (id) => ids?.get(id), drawing: (id) => this.#drawings.get(id),
      anchorOf: (id) => nameOf(id).replaceAll('%', '%25'), // Only links interpret percent escapes in a page name.
      field: (field) => writePageField(field, sheet),
      tableStyle: (id) => entryOf(presentation.tableStyles, id), templateOf: (table) => this.#templateOf(table), text: (text, target, owner) => this.#text(text, target, owner),
      lineHeight: (drawing, cell) => this.#lineHeight(drawing, cell), textSize: (shape) => cascadeCharacter(this.#stylesOf(shape, {}), 0).size, ...(diagram && { diagram }), ...(playedAs && { playedAs }),
    };
  }

  write(drawing: Drawing): XmlElement | undefined {
    const { layer = 'layout' } = this.#options, { placeholder } = drawing, at = { 'draw:layer': layer }, sheet = this.#sheet;
    if (!placeholder) return writeDrawing(resolveDrawing(drawing, sheet), this.target, { parent: this.#shared.standard.name, attributes: at });
    return drawing.type === 'shape' ? this.#placeholder(drawing, at) : writeDrawing(resolveDrawing(drawing, sheet), this.target, { parent: this.#shared.standard.name, attributes: at, placeholder: { 'presentation:class': OBJECTS[drawing.type] ?? 'object', 'presentation:user-transformed': 'true' } });
  }

  #templateOf(table: DrawingTable): string | undefined {
    const { theme, colorMap } = this.#sheet, { tableStyles } = this.#shared, id = templateName(table);
    if (!id) return undefined;
    for (let name = id, n = 2; ; name = numberedName(id, n++)) {
      const there = tableStyles.get(name);
      if (!there) tableStyles.set(name, { id, sheet: this.#sheet });
      if (!there || (there.id === id && equal(there.sheet.theme, theme) && equal(there.sheet.colorMap, colorMap))) return name;
    }
  }

  // One that the page only shows by a master's words becomes a box of its own if it says something else.
  #placeholder(drawing: Shape, at: Place['attributes']): XmlElement | undefined {
    const sheet = this.#sheet, { styles } = this.#options, { type, vertical } = drawing.placeholder!, onSlide = sheet.slide !== undefined && !sheet.notesMaster;
    const resolved = resolveDrawing(drawing, sheet), parent = this.#styleFor(drawing), isEmpty = isEmptyShape(drawing);
    this.#parents.set(drawing.id, parent);
    const { fill, line, effects, body } = wholeLook(resolved, sheet), there = parent.look, own = <T>(here: T, behind: T | undefined): T | undefined => (behind !== undefined && equal(here, behind) ? undefined : here);
    const room = Object.fromEntries(Object.entries(body).filter(([key, value]) => !equal(value, entryOf(there.body as Record<string, unknown> | undefined, key)))) as TextBody;
    const { style, fill: _, line: __, effects: ___, body: ____, ...rest } = resolved, [fillHere, lineHere] = [own(fill, there.fill), own(line, there.line)];
    const shape: Shape = { ...rest, ...(style?.font && { style: { font: style.font } }), ...(fillHere && { fill: fillHere }), ...(lineHere && { line: lineHere }), ...(effects && !equal(effects, there.effects) && { effects }), body: room };
    const className = CLASSES[type] ?? 'outline', picture = className === 'graphic' && fill?.type === 'image' && !fill.tile && !fill.stretch;
    const shown = isEmpty || picture || isEdge(type) || /title$/.test(className) ? className : 'outline';
    return writeDrawing(shape, this.target, {
      family: 'presentation', parent: parent.name, ...(!effects && there.effects && { style: { 'draw:shadow': 'hidden' } }),
      attributes: at, placeholder: { 'presentation:class': sheet.notesMaster && type === 'body' ? 'notes' : vertical ? `vertical-${shown}` : shown, 'draw:page-number': type === 'slideImage' ? this.#options.number?.toString() : undefined, 'presentation:placeholder': isEmpty && !picture && !isEdge(type) && type !== 'slideImage' ? 'true' : undefined, ...(onSlide && { 'presentation:user-transformed': 'true' }) },
    });
  }

  #styleFor({ placeholder }: Shape): NamedStyle {
    const { styles } = this.#options, { type } = placeholder!;
    if (isEdge(type)) return styles.edge;
    if (this.#sheet.notesMaster) return styles.notes;
    return type === 'title' || type === 'centeredTitle' ? styles.title : type === 'subtitle' ? styles.subtitle ?? styles.outline : styles.outline;
  }

  // ---- text ----

  // The common style that the style of a shape is based on.
  #parent(drawing: Shape): NamedStyle {
    return this.#parents.get(drawing.id) ?? this.#shared.standard;
  }
  // How high lines are, if that style does not say it. Those of cells have none.
  #lineHeight(drawing: TextOwner['drawing'], cell?: TextOwner['cell']): ParagraphProps['lineHeight'] {
    const { lineHeight } = cascadeParagraph(this.#stylesOf(drawing, {}, cell), 0, {});
    return drawing.type === 'shape' && lineHeight === this.#parent(drawing).said(0).paragraph.lineHeight ? undefined : lineHeight;
  }
  #stylesOf(drawing: TextOwner['drawing'], defaults: CharacterProps, cell?: TextOwner['cell']): readonly (ListStyle | undefined)[] {
    return [this.#shared.texts.base, ...stylesOf(drawing, this.#sheet, defaults, cell)];
  }

  // What is not known: how the style of a table fills this cell.
  #inkOf({ drawing, cell }: Pick<TextOwner, 'drawing' | 'cell'>): Ink | undefined {
    const inTable = drawing.type === 'table' && cell ? drawing.table.rows[cell.row]?.cells[cell.column]?.fill : undefined;
    if (drawing.type === 'table' && !inTable && drawing.table.style) return undefined;
    return inkOver(drawing.type === 'shape' ? drawing.fill ?? plainLook(drawing, this.#sheet.theme).fill ?? this.#parent(drawing).look.fill : inTable, this.target.out.rgb.bind(this.target.out)) ?? this.#ink;
  }

  // `target` is a chart's own file for the shapes in it, which knows no common styles.
  #text(text: RichText, target: OdfTarget, { drawing, cell, defaults }: TextOwner): readonly XmlElement[] {
    const { texts } = this.#shared, { ids } = this.#options, styles = this.#stylesOf(drawing, defaults, cell), ink = this.#inkOf({ drawing, cell }), finish = (props: CharacterProps): CharacterProps => texts.finish(props, ink);
    if (drawing.type !== 'shape' || target.book !== this.target.book) return writeShapeText(text, target, { styles, finish });
    return writeShapeText(text, target, { styles, given: this.#parent(drawing).said, finish, ...(ids?.size && { ids: (paragraph) => ids.get(`${drawing.id}/${paragraph}`) }) });
  }
}

// Of the page that is written next.
export function useColors(out: OdfOutput, { theme, colorMap }: Sheet): void {
  out.colors = { theme: theme.colors, map: colorMap };
  out.themeFonts = themeFonts(theme);
}

const CLASSES: Readonly<Partial<Record<NonNullable<Drawing['placeholder']>['type'], string>>> = {
  title: 'title', centeredTitle: 'title', subtitle: 'subtitle', body: 'outline', object: 'outline', picture: 'graphic', clipArt: 'graphic', chart: 'chart', table: 'table', diagram: 'object', media: 'object', slideImage: 'page',
  header: 'header', footer: 'footer', date: 'date-time', slideNumber: 'page-number',
};
const OBJECTS: Readonly<Partial<Record<Drawing['type'], string>>> = { picture: 'graphic', table: 'table', chart: 'chart', object: 'object' };

// Names for the drawings that connectors are joined to and, by `more`, for whatever else refers to them.
export function idsFor(drawings: readonly Drawing[], newId: () => string, more: Iterable<string> = []): ReadonlyMap<string, string> {
  const wanted = new Set(more);
  const all = allOf(drawings), known = new Set(all.map(({ id }) => id));
  for (const drawing of all) if (drawing.type === 'shape') for (const end of [drawing.connector?.start, drawing.connector?.end]) if (end && known.has(end.shape)) wanted.add(end.shape);
  return new Map([...wanted].map((id) => [id, newId()]));
}

export const allOf = (drawings: readonly Drawing[]): readonly Drawing[] => drawings.flatMap((drawing) => (drawing.type === 'group' ? [drawing, ...allOf(drawing.children)] : [drawing]));
