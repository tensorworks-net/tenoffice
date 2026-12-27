// The shapes of one page: a slide, a master or a notes page. Each gets a number for an id, and connectors, links and
// animations that refer to it by the file's id are led there. A placeholder says of its look only what differs from the
// placeholders that it stands for, as LibreOffice has given each all of it.
import { equal } from '../../core/equal.ts';
import { resolveGeometry } from '../../core/drawing/geometry/shape.ts';
import { frameMatrix } from '../../core/drawing/geometry/transform.ts';
import type { Drawing, Frame, ListStyle, Placeholder, Shape, ShapeLook, TextBody } from '../../core/drawing/model.ts';
import type { OdfInput, PlayedAs, ShapeText } from '../../core/odf/context.ts';
import { controlsIn } from '../../core/odf/controls.ts';
import { shapePresets } from '../../core/odf/enhanced.ts';
import type { OdfMediaReader } from '../../core/odf/media.ts';
import type { OdfFile } from '../../core/odf/package.ts';
import { DRAWINGS, readDrawing } from '../../core/odf/shapes.ts';
import type { OdfStyle, OdfStyles } from '../../core/odf/styles.ts';
import { readShapeText, type ShapeTextOptions } from '../../core/odf/text.ts';
import { length } from '../../core/odf/values.ts';
import { elements, type XmlElement } from '../../core/package/xml.ts';
import { transformPoint } from '../../core/paint/scene.ts';
import { richText } from '../../core/text/text.ts';
import type { ReadOptions } from '../../core/document/document.ts';
import { inkIn, type Ink } from '../../core/odf/ink.ts';
import { readPageField } from './fields.ts';
import { paragraphsIn, SlideTexts, wordsOf } from './texts.ts';

// What all pages share.
export interface Book {
  readonly file: OdfFile;
  readonly media: OdfMediaReader;
  readonly warn: NonNullable<ReadOptions['onWarning']>;
  readonly hiddenLayers: ReadonlySet<string>;
  readonly anchor: (name: string) => string; // the id of the slide with a name
  readonly count: number;                  // slides
  readonly defaultText: ListStyle;
  readonly asksForNumbers: boolean;
  readonly texts: Map<OdfStyles, SlideTexts>;
}

// What a placeholder takes its look from, the nearest first, and the formatting of its text, the weakest first.
export interface Behind {
  readonly drawings: readonly Drawing[];
  readonly styles: readonly (ListStyle | undefined)[];
}
const NOTHING: Behind = { drawings: [], styles: [] };

// Impress can name a shape and leave the glue point automatic. Look for a
// matching site in the same group, allowing for rounding to hundredths of a mm.
function siteAt(target: Drawing | undefined, element: XmlElement, end: 'start' | 'end'): number | undefined {
  if (!target?.frame || (target.type !== 'shape' && target.type !== 'picture') || (target.geometry && 'custom' in target.geometry)) return undefined;
  const { attributes } = element, n = end === 'start' ? 1 : 2;
  const x = length(attributes[`svg:x${n}`]), y = length(attributes[`svg:y${n}`]);
  if (x === undefined || y === undefined) return undefined;
  const { frame } = target, matrix = frameMatrix(frame);
  const { sites } = resolveGeometry(target.geometry, frame.width, frame.height, shapePresets);
  const index = sites.findIndex((site) => {
    const [left, top] = transformPoint(matrix, site.x, site.y);
    return Math.hypot(left - x, top - y) < 0.1;
  });
  return index >= 0 ? index : undefined;
}

export class PageReader {
  readonly input: OdfInput;
  readonly texts: SlideTexts;
  ink: Ink = 'tx1';                         // on the page's background
  readonly ids = new Map<string, string>(); // of the file → ours
  readonly played = new Map<string, PlayedAs>(); // the films and sounds on the page
  readonly paragraphs = new Map<string, { readonly shape: string; readonly paragraph: number }>();
  readonly #book: Book;
  readonly #name: string;
  readonly #connectors = new Map<string, XmlElement>();
  #next = 2;
  #below: readonly (ListStyle | undefined)[] | undefined;
  #fields: ShapeTextOptions['fields'];
  #words: readonly OdfStyle[] | undefined;

  // `name`: of the page, which text may show. `master`: that the page has. `page`: where its form controls are.
  constructor(book: Book, styles: OdfStyles, name = '', master = '', page?: XmlElement) {
    const { file, media, warn, anchor, asksForNumbers, hiddenLayers } = book;
    this.#book = book;
    this.input = { plays: (drawing, how) => { this.played.set(drawing, how); }, file, styles, media, warn, anchor, asksForNumbers, hiddenLayers, controls: controlsIn(page), usualStyle: (placeholder) => styles.find('presentation', placeholder && `${master}-${placeholder === 'outline' ? 'outline1' : placeholder}`) ?? styles.find('graphic', 'standard'), id: (element) => this.#id(element), text: (element, style, input) => this.#text(element, style, input) };
    const known = book.texts.get(styles);
    this.texts = known ?? new SlideTexts(this.input);
    if (!known) book.texts.set(styles, this.texts);
    this.#name = name;
  }

  // A shape that is no placeholder.
  read(element: XmlElement): Drawing | undefined {
    return DRAWINGS.has(element.name) ? readDrawing(element, this.input) : undefined;
  }

  placeholder(element: XmlElement, placeholder: Placeholder, { drawings, styles }: Behind = NOTHING, fields?: ShapeTextOptions['fields']): Drawing | undefined {
    this.#below = styles;
    this.#fields = fields;
    this.#words = wordsOf(element, this.input.styles);
    const drawing = DRAWINGS.has(element.name) ? readDrawing(element, this.input) : undefined;
    this.#below = this.#fields = this.#words = undefined;
    if (!drawing) return undefined;
    const isEmpty = element.attributes['presentation:placeholder'] === 'true';
    if (isEmpty && drawing.type !== 'shape') {
      const { id, name, frame } = drawing;
      return relativeTo({ type: 'shape', id, ...(name && { name }), ...(frame && { frame }), placeholder, text: richText(), body: {} }, drawings);
    }
    return relativeTo({ ...drawing, placeholder }, drawings);
  }

  newId(): string {
    return this.#id(undefined);
  }

  // Connectors name the shapes that they are joined to by the ids of the file.
  joined(drawings: readonly Drawing[]): readonly Drawing[] {
    const targets = this.#connectors.size ? new Map(drawings.map((item) => [item.id, item])) : undefined;
    return drawings.map((drawing): Drawing => {
      if (drawing.type === 'group') return { ...drawing, children: this.joined(drawing.children) };
      if (drawing.type !== 'shape' || !drawing.connector) return drawing;
      const { start, end, ...rest } = drawing.connector, element = this.#connectors.get(drawing.id);
      const to = (one: typeof start, side: 'start' | 'end'): typeof start => {
        const shape = one && this.ids.get(one.shape);
        if (!shape || !one) return undefined;
        const site = element && element.attributes[`draw:${side}-glue-point`] === undefined ? siteAt(targets?.get(shape), element, side) : undefined;
        return { ...one, shape, site: site ?? one.site };
      };
      const [from, until] = [to(start, 'start'), to(end, 'end')];
      return { ...drawing, connector: { ...rest, ...(from && { start: from }), ...(until && { end: until }) } };
    });
  }

  #id(element: XmlElement | undefined): string {
    const id = String(this.#next++);
    if (!element) return id;
    if (element.name === 'draw:connector' && ['start', 'end'].some((side) => element.attributes[`draw:${side}-shape`] && element.attributes[`draw:${side}-glue-point`] === undefined))
      this.#connectors.set(id, element);
    for (const name of idsOf(element)) this.ids.set(name, id);
    let paragraph = 0;
    for (const inner of paragraphsIn(element)) {
      for (const name of idsOf(inner)) this.paragraphs.set(name, { shape: id, paragraph });
      paragraph++;
    }
    return id;
  }

  #text(element: XmlElement, style: OdfStyle | undefined, input: OdfInput): ShapeText {
    if (input !== this.input) return readShapeText(element, style, input);
    const { defaultText } = this.#book, below = style?.family === 'table-cell' ? [defaultText] : this.#below ?? [defaultText], own = this.#fields;
    return this.texts.read(element, style, below, { ink: inkIn(style, input.styles) ?? this.ink, words: this.#words, fields: (field) => own?.(field) ?? readPageField(field, this.#book.count, this.#name) });
  }
}

const idsOf = ({ attributes }: XmlElement): readonly string[] => [attributes['draw:id'], attributes['xml:id'], attributes['text:id']].filter((id) => id !== undefined);

// ---- what a placeholder says itself ----

const NONE = { type: 'none' } as const;
const BODY: TextBody = {
  insetLeft: 7.2, insetTop: 3.6, insetRight: 7.2, insetBottom: 3.6, anchor: 'top', anchorCenter: false, wrap: true, direction: 'horizontal', columns: 1, columnGap: 0, fit: NONE,
};
const LOOK = { fill: NONE, line: { fill: NONE }, effects: {}, geometry: { preset: 'rect' } } as const satisfies ShapeLook & { readonly geometry: Shape['geometry'] };

// Of what is inherited, that which does not hold is taken back.
function relativeTo<D extends Drawing>(drawing: D, drawings: readonly Drawing[]): D {
  const from = drawings.filter((one) => one.type === 'shape'), own = { ...drawing } as Record<string, unknown>;
  const behind = drawings.find(({ frame }) => frame)?.frame, isTitle = drawing.placeholder?.type === 'title' && drawing.type === 'shape' && !behind;
  if (drawing.type === 'shape' && !from.length) own['body'] = relativeBody(drawing.body, {});
  if (isTitle) own['body'] = { anchor: 'top', ...own['body'] as TextBody }; // else it stands in the middle
  if (!from.length) return own as unknown as D;
  if (drawing.frame && behind && isSamePlace(drawing.frame, behind)) delete own['frame'];
  if (drawing.type !== 'shape' && drawing.type !== 'picture') return own as unknown as D;
  for (const key of ['fill', 'line', 'effects', 'geometry'] as const) {
    const there = from.find((one) => one[key] !== undefined)?.[key] ?? LOOK[key], here = drawing[key] ?? LOOK[key];
    if (equal(here, there)) delete own[key];
    else own[key] = here;
  }
  if (drawing.type === 'shape' && !isTitle) own['body'] = relativeBody(drawing.body, Object.assign({}, ...from.map(({ body }) => body).reverse()) as TextBody);
  return own as unknown as D;
}

export function relativeBody(body: TextBody | undefined, there: TextBody): TextBody {
  const keys = Object.keys({ ...there, ...body }) as (keyof TextBody)[];
  return Object.fromEntries(keys.flatMap((key) => {
    const [here, behind] = [body?.[key] ?? BODY[key], there[key] ?? BODY[key]];
    return here === undefined || equal(here, behind) ? [] : [[key, here]];
  }));
}

const isSamePlace = (a: Frame, b: Frame): boolean =>
  (['x', 'y', 'width', 'height'] as const).every((key) => Math.abs(a[key] - b[key]) < 0.05) && (a.rotation ?? 0) === (b.rotation ?? 0) && a.flipH === b.flipH && a.flipV === b.flipV;

// The drawings among the children of a page, in their order.
export const drawingsOf = (page: XmlElement): readonly XmlElement[] => [...elements(page)].filter(({ name }) => DRAWINGS.has(name));
