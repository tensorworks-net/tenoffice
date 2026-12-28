// Scenes as content streams: the operators that draw them, and the resources those refer to (ISO 32000-1, chapter 8).
// Scenes count from the top, PDF from the bottom, so a page starts by turning everything over; the matrix here has that
// in it.
import { safeLink } from '../../links.ts';
import { append } from '../../lists.ts';
import { effectsBounds, inflate, intersection, isNowhere, itemBounds, pathBounds, transformRect } from '../bounds.ts';
import type { NewCanvas } from '../canvas/layer.ts';
import { blendsInside, fadesAsOne } from '../fading.ts';
import { isOpaque, simplified } from '../gradient.ts';
import type { Images } from '../images.ts';
import { boldness } from '../../drawing/paint/glyphs.ts';
import { type Blend, type Field, type GradientPaint, type GroupItem, IDENTITY, type ImageItem, invertMatrix, type Item, lineOf, type Matrix, multiply, type Page, type Paint, type PathItem, type PatternPaint, type Rect, rectPath, type Scene, type Stroke, type TextItem, transformPoint } from '../scene.ts';
import type { ArchiveLevel } from './archive.ts';
import { name, number, numbers, type PdfDictionary, type PdfFile, type Ref, write } from './file.ts';
import { addRaster, type Pictures } from './images.ts';
import { boxProgram, inAlpha, inColor, pathOperators, rectangle, shading } from './paint.ts';
import { isBehind, pictureOf } from './picture.ts';
import type { PlacedField } from './forms.ts';
import type { Element, Mark, Structure } from './structure.ts';
import type { PdfFonts } from './text.ts';

// What all pages share, so that it is in the file once.
export interface Shared {
  readonly file: PdfFile;
  readonly fonts: PdfFonts;
  readonly images: Images;
  readonly structure: Structure;
  readonly pictures: Pictures;
  readonly hasForms?: boolean;             // fields can be filled in
  readonly createCanvas?: NewCanvas;       // for what PDF cannot draw
  isShort?: boolean;                       // of something that it takes a canvas for, and there is none
  readonly made: Map<string, Ref | undefined>; // pictures and graphics states, by what they are of
  readonly archive?: ArchiveLevel;         // PDF/A: nothing may be left to the program that shows it
  language?: string;                       // of the document: that of its first text, if it does not say it
}

// The page that the content is of. Only a page is tagged, not the forms and patterns that it uses.
export interface PagePlace {
  readonly ref: Ref;
  readonly number: number;                 // from 0
  readonly height: number;
}

export interface Link {
  readonly bounds: Rect;                   // in the page's own coordinates, from the bottom
  readonly url?: string;
  readonly anchor?: string;
  readonly element?: Element;
}

// What changes on the way into groups.
interface State {
  readonly matrix: Matrix;                 // to the coordinates the stream starts with, in which patterns are placed
  readonly opacity: number;
  readonly visible?: Rect;                 // of the page; unknown in what is used in several places
  readonly element?: Element;              // of the structure tree: what this is part of
  readonly aside?: boolean;                // passed over when the page is read aloud
  readonly unseen?: boolean;               // only text to select, over a picture of it
  readonly alone?: boolean;                // in a form of its own, where groups may blend their items
}

const CATEGORIES = { F: 'Font', X: 'XObject', G: 'ExtGState', P: 'Pattern', S: 'Shading' } as const;
type Category = keyof typeof CATEGORIES;
type Part = 'fill' | 'stroke';

// Word's 'x-none' is no language that a voice could speak.
export const spoken = (language: string | undefined): string | undefined => (language !== undefined && /^[a-z]{2,3}(?:-|$)/i.test(language) ? language : undefined);

const identifiers = new WeakMap<object, number>();
let identified = 0;
// A number for an object, by which to find what was made from it.
function idOf(object: object): number {
  let id = identifiers.get(object);
  if (!id) identifiers.set(object, id = ++identified);
  return id;
}

export class Content {
  readonly links: Link[] = [];
  readonly fields: PlacedField[] = [];
  readonly marks: Element[] = [];          // of the page, by their number in it
  readonly #shared: Shared;
  readonly #page?: PagePlace;
  readonly #operators: string[] = [];
  readonly #resources = new Map<Category, Map<string, Ref>>();
  #set = new Map<string, string>();        // the operator each part of the graphics state was last set by
  readonly #saved: Map<string, string>[] = [];
  #marked: { readonly element?: Element; readonly language?: string; readonly mark?: Mark } | undefined;

  constructor(shared: Shared, page?: PagePlace) {
    this.#shared = shared;
    this.#page = page;
  }

  get data(): string {
    return this.#operators.join('\n');
  }

  get resources(): PdfDictionary {
    return Object.fromEntries([...this.#resources].map(([category, refs]) => [CATEGORIES[category], Object.fromEntries(refs)]));
  }

  add(operator: string): void {
    this.#operators.push(operator);
  }

  // Sets a part of the graphics state, unless it is so already.
  set(part: string, operator: string): void {
    if (this.#set.get(part) === operator) return;
    this.#set.set(part, operator);
    this.add(operator);
  }

  // What the content calls something in the file.
  resource(category: Category, ref: Ref): string {
    let refs = this.#resources.get(category);
    if (!refs) this.#resources.set(category, refs = new Map());
    refs.set(`${category}${ref.id}`, ref);
    return `/${category}${ref.id}`;
  }

  #within(draw: () => void): void {
    this.add('q');
    this.#saved.push(new Map(this.#set));
    draw();
    this.#set = this.#saved.pop()!;
    this.add('Q');
  }

  // ---- structure ----

  // What follows is of this element, or of none. `texts` is what it says.
  #mark(element: Element | undefined, texts: readonly TextItem[] = [], { matrix } = { matrix: IDENTITY }): void {
    if (!this.#page) return;
    const { ref, number, height } = this.#page, [first] = texts, own = spoken(first?.language), language = own === this.#shared.language ? undefined : own;
    if (!this.#marked || this.#marked.element !== element || (first && this.#marked.language !== language)) {
      this.#unmark();
      if (!element) {
        this.#marked = {};
        return this.add('/Artifact BMC');
      }
      const place = first && { page: number, y: height - transformPoint(matrix, first.x, first.y - first.font.size)[1] };
      const mark: Mark = { page: ref, mark: this.marks.push(element) - 1, place, text: '' };
      element.children.push(mark);
      this.#marked = { element, language, mark };
      this.add(`/${element.role} ${write({ MCID: mark.mark, Lang: language })} BDC`);
    }
    if (this.#marked?.mark) for (const { text, means = text } of texts) this.#marked.mark.text += means;
  }

  #unmark(): void {
    if (this.#marked) this.add('EMC');
    this.#marked = undefined;
  }

  // What a group is of. An artifact is of nothing, and so is all in it.
  #elementOf({ tag }: GroupItem, link: GroupItem['link'], { element, aside }: State): Pick<State, 'element' | 'aside'> {
    const { structure } = this.#shared;
    if (!this.#page || aside) return { element, aside };
    if (tag?.role === 'Artifact') return { aside: true };
    const own = tag?.role === 'Lbl' ? element && structure.label(element, tag) : tag ? structure.element(tag, element) : element;
    return { element: link ? structure.link(link.url ?? `#${link.anchor}`, own) : own };
  }

  // ---- items ----

  page({ scene, width, height }: Page): void {
    const matrix: Matrix = [1, 0, 0, -1, 0, height];
    this.add(`${numbers(...matrix)} cm`);
    this.draw(scene, { matrix, opacity: 1, visible: { x: 0, y: 0, width, height } });
    this.#unmark();
  }

  // Text that no tag says anything about is a paragraph, for it has to be read as well.
  draw(scene: Scene, state: State): void {
    let paragraph: Element | undefined;
    for (const item of scene) {
      const isBare = this.#page && item.type === 'text' && !state.element && !state.aside;
      this.#item(item, isBare ? { ...state, element: paragraph ??= this.#shared.structure.element({ role: 'P' }) } : state);
    }
  }

  #item(item: Item, state: State): void {
    if (item.type === 'group') return this.#group(item, state);
    if (state.unseen && item.type !== 'text') return;
    if (!state.aside && item.type === 'text') this.#shared.language ??= spoken(item.language);
    this.#mark(state.element, item.type === 'text' ? [item] : [], state);
    if (item.type === 'text') this.#text(item, state);
    else if (item.type === 'path') this.#path(item, state);
    else this.#image(item, state);
  }

  #path(item: PathItem, state: State): void {
    const { path, fill, stroke, rule } = item;
    const trace = pathOperators(path);
    if (!trace) return;
    if (fill) this.#painted(fill, 'fill', state, pathBounds(path), () => this.add(`${trace} ${rule === 'evenodd' ? 'f*' : 'f'}`));
    if (!stroke) return;
    this.#stroke(stroke);
    this.#painted(stroke.paint, 'stroke', state, itemBounds(item), () => this.add(`${trace} S`));
  }

  #stroke(stroke: Stroke): void {
    const { width, cap, join, miterLimit, dash, dashOffset } = lineOf(stroke);
    this.set('width', `${number(width)} w`);
    this.set('cap', `${['butt', 'round', 'square'].indexOf(cap)} J`);
    this.set('join', `${['miter', 'round', 'bevel'].indexOf(join)} j`);
    this.set('miter', `${number(miterLimit)} M`);
    this.set('dash', `[${numbers(...dash)}] ${number(dashOffset)} d`);
  }

  #text(item: TextItem, state: State): void {
    // Level A wants the meaning of every letter, and nobody knows that of those which only this font has.
    const known = this.#shared.archive === 'a' ? item.text.replaceAll(/\p{Co}/gu, '\ufffd') : item.text;
    if (known !== item.text) this.add(`/Span ${write({ ActualText: known })} BDC`);
    this.#writing(item, state);
    if (known !== item.text) this.add('EMC');
  }

  #writing(item: TextItem, state: State): void {
    const text = this.#shared.fonts.text(item), { font: { size } } = item;
    const { fill, stroke = fill && text.bolder ? { paint: fill, width: size * boldness(size) } : undefined } = state.unseen ? {} : item;
    if (!fill && !stroke) return text.show(this, 3);
    const bounds = itemBounds(item);
    if (text.isPicture && !this.#shared.createCanvas) this.#shared.isShort = true;
    if (text.isPicture && this.#shared.createCanvas) {
      this.#picture(item, item, bounds, state);
      return text.show(this, 3);
    }
    if (stroke) this.#stroke(stroke);
    // Both at once where that is possible, for else the text is there twice.
    if (fill && stroke && alphaOf(fill) === alphaOf(stroke.paint)) {
      return this.#painted(fill, 'fill', state, bounds, () => this.#painted(stroke.paint, 'stroke', state, bounds, () => text.show(this, 2)));
    }
    if (fill) this.#painted(fill, 'fill', state, bounds, () => text.show(this, 0));
    if (fill && stroke) this.add('/Span <</ActualText ()>> BDC');
    if (stroke) this.#painted(stroke.paint, 'stroke', state, bounds, () => text.show(this, 1));
    if (fill && stroke) this.add('EMC');
  }

  #image(item: ImageItem, state: State): void {
    const image = this.#shared.images.get(item.image);
    const { bounds, crop = { x: 0, y: 0, width: 1, height: 1 }, filters = [] } = item;
    if (!image || ![image, bounds, crop].every(({ width, height }) => width > 0 && height > 0)) return;
    if (image.scene && filters.length) return this.#picture(item, item, bounds, state);
    const opacity = state.opacity * (item.opacity ?? 1), asOne = opacity < 1 ? IDENTITY : undefined;
    const width = bounds.width / crop.width, height = bounds.height / crop.height, [a, b, c, d] = state.matrix;
    const ref = image.scene
      ? this.#once(`image ${item.image} ${!asOne}`, () => this.#form(image.scene!, { x: 0, y: 0, width: image.width, height: image.height }, asOne))!
      : this.#shared.pictures.use(image, filters, width * Math.hypot(a, b), height * Math.hypot(c, d));
    const x = bounds.x - crop.x * width, y = bounds.y - crop.y * height;
    this.#within(() => {
      this.#opacity(opacity);
      if (item.crop) this.add(`${pathOperators(rectPath(bounds))} W n`);
      this.#place(ref, image.scene ? [width / image.width, 0, 0, height / image.height, x, y] : [width, 0, 0, -height, x, y + height]);
    });
  }

  #place(object: Ref, matrix: Matrix): void {
    this.add(`${numbers(...matrix)} cm ${this.resource('X', object)} Do`);
  }

  // What PDF has no way to draw, as pixels. `source` is what it is a picture of: what several pages have is drawn once.
  #picture(source: Item, item: Item, bounds: Rect, { opacity, visible = bounds }: State, onlyBehind = false): void {
    const seen = intersection(bounds, visible), area = inflate(seen, 1), { x, y, width, height } = area;
    if (!(seen.width > 0 && seen.height > 0)) return;
    const ref = this.#once(`picture ${idOf(source)} ${numbers(x, y, width, height)}`, () => pictureOf(this.#shared, [item], area, onlyBehind));
    if (!ref) return;
    this.#within(() => {
      this.#opacity(opacity);
      this.#place(ref, [width, 0, 0, -height, x, y + height]);
    });
  }

  // ---- groups ----

  #group(group: GroupItem, state: State): void {
    const { items, transform = IDENTITY, clip, clipRule, opacity = 1, effects = [], blend } = group, link = safeLink(group.link?.url ?? '') === undefined ? undefined : group.link;
    if (opacity <= 0) return;
    const { createCanvas } = this.#shared;
    if (effects.length && !createCanvas && !state.unseen) this.#shared.isShort = true;
    this.#unmark();
    const matrix = multiply(state.matrix, transform);
    const { element, aside } = this.#elementOf(group, link, state);
    const visible = state.visible && transformRect(invertMatrix(transform), state.visible);
    const inner: State = { ...state, matrix, element, aside, visible, opacity: state.opacity * opacity, alone: false };
    if (link) this.links.push({ ...link, bounds: transformRect(matrix, link.bounds), element });

    if (group.field && hasRoom(group.field.bounds) && this.#page && this.#shared.hasForms && !aside && !state.unseen) return this.#field(group, group.field, matrix, element);

    this.#within(() => {
      if (transform !== IDENTITY) this.add(`${numbers(...transform)} cm`);
      if (blend && blend !== 'add') this.#blend(blend); // which a PDF has no name for
      const behind = effects.filter(isBehind), whole = { ...group, transform: undefined, opacity: undefined, blend: undefined };
      const bounds = effectsBounds(group), hasPicture = createCanvas && effects.length > 0 && !state.unseen, isPicture = hasPicture && behind.length < effects.length;
      const isOne = !hasPicture && fadesAsOne(items); // so that nothing in it lies on something else
      const asOne = (opacity < 1 && !isOne) || (blend && !isOne) || (blendsInside(items) && !state.alone);
      if (asOne && !isPicture && !state.unseen) {
        if (isNowhere(bounds)) return;
        const texts = [...textsIn(items)], isBare = this.#page && texts.length && !element && !aside;
        this.#mark(isBare ? this.#shared.structure.element({ role: 'P' }) : element, texts, inner);
        this.#opacity(inner.opacity);
        this.add(`${this.resource('X', this.#form([{ ...whole, link: undefined, tag: undefined }], inflate(bounds, 1), matrix))} Do`);
        return;
      }
      if (hasPicture) {
        this.#mark(isPicture ? element : undefined);
        this.#picture(group, whole, bounds, inner, !isPicture);
      }
      if (isPicture) return this.draw(items, { ...inner, unseen: true });
      if (clip) this.add(`${pathOperators(clip) || '0 0 0 0 re'} ${clipRule === 'evenodd' ? 'W*' : 'W'} n`);
      this.draw(items, inner);
      this.#unmark();
    });
  }

  // Something to be filled in lies on the page, not in its content.
  #field({ items }: GroupItem, field: Field, matrix: Matrix, element: Element | undefined): void {
    const { bounds, other, kind } = field, isWritten = kind === 'text' || kind === 'choice';
    const look = (items: Scene): Ref => lookOf(this.#shared, items, bounds, matrix, isWritten);
    this.fields.push({ field, bounds: transformRect(matrix, bounds), look: look(items), other: isWritten ? undefined : look(other ?? []), element: this.#shared.structure.part('Form', element) });
  }

  // A piece of content by itself, in the coordinates that are in force where it is used. If it is transparent as a
  // whole it has to be a group, for which the matrix says where on the page it is.
  #form(scene: Scene, bounds: Rect, group?: Matrix): Ref {
    const content = new Content(this.#shared);
    content.draw(scene, { matrix: IDENTITY, opacity: 1, alone: group !== undefined });
    if (group) append(this.links, content.links.map((link) => ({ ...link, bounds: transformRect(group, link.bounds) })));
    return this.#shared.file.stream({
      Type: name('XObject'), Subtype: name('Form'), BBox: rectangle(bounds), Resources: content.resources,
      Group: group ? { S: name('Transparency'), I: true } : undefined,
    }, content.data);
  }

  #once(key: string, make: () => Ref | undefined): Ref | undefined {
    const { made } = this.#shared;
    if (!made.has(key)) made.set(key, make());
    return made.get(key);
  }

  // ---- paint ----

  #opacity(opacity: number): void {
    if (opacity >= 1 && !this.#set.has('opacity')) return;
    const ref = this.#once(`opacity ${number(opacity)}`, () => this.#shared.file.add({ Type: name('ExtGState'), ca: opacity, CA: opacity }))!;
    this.set('opacity', `${this.resource('G', ref)} gs`);
  }

  #blend(mode: Blend): void {
    const ref = this.#once(`blend ${mode}`, () => this.#shared.file.add({ Type: name('ExtGState'), BM: name(`${mode[0]!.toUpperCase()}${mode.slice(1)}`) }))!;
    this.set('blend', `${this.resource('G', ref)} gs`);
  }

  // Draws with the paint. `area` is what will be painted, or more.
  #painted(paint: Paint, part: Part, { matrix, opacity }: State, area: Rect, draw: () => void): void {
    const simple = simplified(paint);
    if (simple.type === 'solid') {
      const [red, green, blue, alpha] = simple.color;
      this.#opacity(opacity * alpha);
      this.set(part, `${numbers(red / 255, green / 255, blue / 255)} ${part === 'fill' ? 'rg' : 'RG'}`);
      return draw();
    }
    const pattern = simple.type === 'pattern' ? this.#tiles(simple, paint, matrix) : this.#gradient(simple, paint, matrix);
    if (!pattern) return;
    const start = () => {
      this.#opacity(opacity);
      this.set(part, part === 'fill' ? `/Pattern cs ${this.resource('P', pattern)} scn` : `/Pattern CS ${this.resource('P', pattern)} SCN`);
      draw();
    };
    if (simple.type === 'pattern' || isOpaque(simple)) return start();
    this.#within(() => {
      this.#transparency(simple, area);
      start();
    });
  }

  #gradient(gradient: GradientPaint, paint: Paint, matrix: Matrix): Ref | undefined {
    const place = gradient.type === 'radial' && gradient.transform ? multiply(matrix, gradient.transform) : matrix;
    return this.#once(`gradient ${idOf(paint)} ${numbers(...place)}`, () =>
      this.#shared.file.add({ Type: name('Pattern'), PatternType: 2, Matrix: place, Shading: this.#shading(gradient) }));
  }

  #shading(gradient: GradientPaint, channels = inColor): PdfDictionary {
    const { file } = this.#shared;
    const dictionary = shading(gradient, channels);
    if (gradient.type !== 'box') return dictionary;
    const outputs = channels(gradient.stops[0]!.color).length;
    const program = { FunctionType: 4, Domain: dictionary.Domain, Range: Array.from({ length: outputs * 2 }, (_, i) => i % 2) };
    return { ...dictionary, Function: file.stream(program, boxProgram(gradient, channels)) };
  }

  // Lets through as much as the gradient's colors are opaque: a gray picture of it is the mask of what follows.
  #transparency(gradient: GradientPaint, area: Rect): void {
    const { file } = this.#shared;
    const transform = gradient.type === 'radial' && gradient.transform;
    const shade = file.add(this.#shading(gradient, inAlpha));
    const mask = file.stream({
      Type: name('XObject'), Subtype: name('Form'), BBox: rectangle(area), Resources: { Shading: { S: shade } },
      Group: { S: name('Transparency'), CS: name('DeviceGray') },
    }, `${transform ? `${numbers(...transform)} cm ` : ''}/S sh`);
    const state = file.add({ Type: name('ExtGState'), SMask: { S: name('Luminosity'), G: mask } });
    this.add(`${this.resource('G', state)} gs`);
  }

  #tiles({ tile, bitmap, width, height, transform = IDENTITY }: PatternPaint, paint: Paint, matrix: Matrix): Ref | undefined {
    if (!(width > 0 && height > 0)) return undefined;
    const place = multiply(matrix, transform);
    return this.#once(`pattern ${idOf(paint)} ${numbers(...place)}`, () => {
      const content = new Content(this.#shared);
      if (bitmap) {
        const ref = this.#once(`tile ${idOf(bitmap)}`, () => addRaster(this.#shared.file, bitmap, this.#shared.archive))!;
        content.#place(ref, [width, 0, 0, -height, 0, height]);
      } else content.draw(tile, { matrix: IDENTITY, opacity: 1 });
      return this.#shared.file.stream({
        Type: name('Pattern'), PatternType: 1, PaintType: 1, TilingType: 1, BBox: rectangle({ x: 0, y: 0, width, height }), XStep: width, YStep: height,
        Matrix: place, Resources: content.resources,
      }, content.data);
    });
  }
}

// What an annotation looks like. The matrix turns it as it is turned on the page: a reader only moves it to its place.
export function lookOf(shared: Shared, scene: Scene, bounds: Rect, [a, b, c, d]: Matrix, isWritten = false): Ref {
  const content = new Content(shared);
  if (isWritten) content.add('/Tx BMC');     // what a program replaces in which somebody writes
  content.draw(scene, { matrix: IDENTITY, opacity: 1 });
  if (isWritten) content.add('EMC');
  return shared.file.stream({ Type: name('XObject'), Subtype: name('Form'), BBox: rectangle(bounds), Matrix: [a, b, c, d, 0, 0], Resources: content.resources }, content.data);
}

const hasRoom = ({ width, height }: Rect): boolean => width > 0 && height > 0; // what is hidden has none

// The same for all of the paint, or else not a number, which equals nothing.
function alphaOf(paint: Paint): number {
  const simple = simplified(paint);
  return simple.type === 'solid' ? simple.color[3] : simple.type === 'pattern' || isOpaque(simple) ? 1 : NaN;
}

function* textsIn(scene: Scene): Generator<TextItem> {
  for (const item of scene) {
    if (item.type === 'text') yield item;
    if (item.type === 'group' && item.tag?.role !== 'Artifact') yield* textsIn(item.items);
  }
}
