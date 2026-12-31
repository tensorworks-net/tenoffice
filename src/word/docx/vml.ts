// The drawings of older files, w:pict and w:object, which are VML. What they are comes from core/ole/vml; where they stand
// is in the style of the shape and in w10:wrap, as [MS-OI29500] and the files themselves have it. Shapes that have been
// changed are written as DrawingML; objects go on being VML, for Word has nothing else for them.
import type { Drawing, Shape } from '../../core/drawing/model.ts';
import { forOffice } from '../../core/drawing/object-charts.ts';
import { defined } from '../../core/drawing/ooxml/values.ts';
import { VmlReader, writeVmlObject, type VmlDrawing } from '../../core/ole/vml/index.ts';
import { length, truth } from '../../core/ole/vml/values.ts';
import { resolveColor, toHex } from '../../core/color.ts';
import { attribute, child, elements, isElement, xml, type XmlElement } from '../../core/package/xml.ts';
import { fromTwips } from '../../core/units.ts';
import { embedded, isParagraph, LINE_BREAK, paragraph, plainText, richText } from '../../core/text/text.ts';
import type { Anchor, AnchorPosition, InlineDrawing } from '../model.ts';
import { drawingsIn } from '../walk.ts';
import { words } from './codec.ts';
import type { Outline } from './outline.ts';
import { digest, isUnchanged } from './unchanged.ts';
import { keepRaw, restoreRaw, type ReadContext, type WriteContext } from './context.ts';

type RelativeTo = AnchorPosition['relativeTo'];
type Align = NonNullable<AnchorPosition['align']>;
const ACROSS = words<RelativeTo>({
  text: 'column', margin: 'margin', page: 'page', char: 'character', 'left-margin-area': 'leftMargin', 'right-margin-area': 'rightMargin', 'inner-margin-area': 'insideMargin',
  'outer-margin-area': 'outsideMargin',
});
const DOWN = words<RelativeTo>({
  text: 'paragraph', margin: 'margin', page: 'page', line: 'line', 'top-margin-area': 'topMargin', 'bottom-margin-area': 'bottomMargin', 'inner-margin-area': 'insideMargin',
  'outer-margin-area': 'outsideMargin',
});
const ALIGNS = words<Align>({ left: 'left', center: 'center', right: 'right', top: 'top', bottom: 'bottom', inside: 'inside', outside: 'outside' });
const WRAPS = words<Anchor['wrap']>({ none: 'none', square: 'square', tight: 'tight', through: 'through', topAndBottom: 'topAndBottom' });
const SIDES = words<NonNullable<Anchor['wrapSide']>>({ both: 'both', left: 'left', right: 'right', largest: 'largest' });

// What is behind the text has a z-index below zero; it is this much less than the same in DrawingML.
const BEHIND = 503_316_480;
const POLYGON = 21600;
const THOUSANDTHS = 1000;
const SIDE = 9; // points kept free at the left and right if nothing is said

// ---- reading ----

// Word 2021 also recognises the type of a watermark from a preceding header (watermark-shapetype.docx).
// A relationship id, though, only has its meaning in the part in which it was written.
const watermarks = new WeakMap<ReadContext['stories'], Map<string, XmlElement>>();
const independent = (element: XmlElement): boolean => !Object.keys(element.attributes).some((key) => key.startsWith('r:') || key === 'o:relid')
  && [...elements(element)].every(independent);

export class PictReader {
  readonly #context: ReadContext;
  readonly #types: ReadonlyMap<string, XmlElement>;
  readonly #watermarks?: ReadonlyMap<string, XmlElement>;
  readonly #reader: VmlReader;

  // One for each part.
  constructor(context: ReadContext, { shapeTypes: types, textBoxes }: Outline) {
    this.#context = context;
    this.#types = types;
    this.#reader = new VmlReader(context, textBoxes);
    if (context.stories.has(context.source)) {
      let known = watermarks.get(context.stories);
      if (!known) watermarks.set(context.stories, (known = new Map()));
      for (const [id, type] of types) {
        if (child(type, 'v:textpath') && independent(type)) known.set(id, type);
        else known.delete(id);
      }
      this.#watermarks = known;
    }
  }

  // One for each of its shapes. None if there is nothing that can be shown.
  read(element: XmlElement): InlineDrawing[] {
    const types = [...elements(element, 'v:shapetype')], others = element.children.filter(isElement).filter(({ name }) => name === 'o:OLEObject' || name === 'w:control' || name === 'w:movie');
    // Whatever becomes of the shapes before it, each has the types with it that it needs.
    const whole = (shape: XmlElement): XmlElement => {
      const own = new Set<XmlElement>();
      for (const id of typesOf(shape)) {
        const type = types.find((each) => attribute(each, 'id') === id) ?? this.#types.get(id) ?? (child(shape, 'v:textpath') && this.#watermarks?.get(id));
        if (type) own.add(type);
      }
      return { ...element, children: [...own, shape, ...others] };
    };
    const shapes = element.children.filter(isElement).filter((each) => each.name.startsWith('v:') && each.name !== 'v:shapetype');
    return shapes.flatMap((shape): InlineDrawing[] => {
      const pict = whole(shape), [found] = this.#reader.read(pict);
      if (!found) return [];
      const { drawing, rule } = found, anchor = rule ? undefined : anchorOf(found);
      const embed: InlineDrawing = { type: 'drawing', drawing, ...(anchor && { anchor, margin: marginOf(found) }), ...(rule && { rule }), ...(!anchor && !rule && outlineOf(drawing)) };
      return [{ ...embed, vml: { xml: keepRaw(withoutTexts(pict), this.#context), of: digest(embed) } }];
    });
  }
}

// In a line of text a shape takes the room of its outline, half of which is outside of it (word-vml.docx VM1, VM2, VM5).
function outlineOf(drawing: Drawing): Pick<InlineDrawing, 'overhang'> | undefined {
  const { fill, width = 0 } = (drawing.type === 'shape' && drawing.line) || {}, half = width / 2;
  return fill && fill.type !== 'none' && half ? { overhang: { top: half, right: half, bottom: half, left: half } } : undefined;
}

function* typesOf(shape: XmlElement): Generator<string> {
  const type = attribute(shape, 'type');
  if (type) yield type.replace(/^#/, '');
  for (const inner of elements(shape)) yield* typesOf(inner);
}

function anchorOf({ x, y, style, element }: VmlDrawing): Anchor | undefined {
  if (style.get('position') !== 'absolute') return undefined;
  const around = child(element, 'w10:wrap'), z = Number.parseInt(style.get('z-index') ?? '', 10) || 0, side = SIDES.read(attribute(around, 'side'));
  const wrap = WRAPS.read(attribute(around, 'type')) ?? 'none', polygon = wrap === 'tight' || wrap === 'through' ? polygonOf(attribute(element, 'wrapcoords')) : undefined;
  // Word 2021 takes wrapping and side from w10:wrap, but ignores anchorx and anchory even when
  // the style says nothing about the origin (n764005.docx). The defaults are column and paragraph.
  const position = (axis: 'horizontal' | 'vertical', relative: typeof ACROSS, edge: string, offset: number): AnchorPosition => {
    const align = ALIGNS.read(style.get(`mso-position-${axis}`)), percent = Number(style.get(`mso-${edge}-percent`));
    const relativeTo = relative.read(style.get(`mso-position-${axis}-relative`)) ?? relative.read('text')!;
    return { relativeTo, ...(align ? { align } : { offset, ...(percent && { percent: percent / THOUSANDTHS }) }) };
  };
  const size = (which: 'width' | 'height'): Anchor['width'] => {
    const percent = Number(style.get(`mso-${which}-percent`));
    return percent > 0 ? { relativeTo: (which === 'width' ? ACROSS : DOWN).read(style.get(`mso-${which}-relative`)) ?? 'page', percent: percent / THOUSANDTHS } : undefined;
  };
  const width = size('width'), height = size('height');
  return {
    x: position('horizontal', ACROSS, 'left', x), y: position('vertical', DOWN, 'top', y),
    wrap, ...(side && side !== 'both' && { wrapSide: side }), ...(polygon && { wrapPolygon: polygon }),
    ...(z < 0 && { behind: true }), z: z < 0 ? Math.max(0, z + BEHIND) : z,
    ...(truth(attribute(element, 'o:allowoverlap')) === false && { overlap: false }), ...(child(element, 'w10:anchorlock') && { locked: true }),
    ...(truth(attribute(element, 'o:allowincell')) === false && { inCell: false }), ...(width && { width }), ...(height && { height }),
  };
}

function marginOf({ style }: VmlDrawing): NonNullable<InlineDrawing['margin']> {
  const at = (side: string, usual: number): number => length(style.get(`mso-wrap-distance-${side}`)) ?? usual;
  return { top: at('top', 0), right: at('right', SIDE), bottom: at('bottom', 0), left: at('left', SIDE) };
}

function polygonOf(text: string | undefined): Anchor['wrapPolygon'] {
  const values = (text ?? '').split(/[\s,]+/).filter(Boolean).map((value) => Number(value) / POLYGON);
  if (values.length < 6 || values.some(Number.isNaN)) return undefined;
  return Array.from({ length: values.length >> 1 }, (_, i) => [values[i * 2]!, values[i * 2 + 1]!] as const);
}

// ---- what is kept ----

// Its texts are written anew each time, for they may have been edited, and have numbers in them that are given out again.
const withoutTexts = (element: XmlElement): XmlElement =>
  ({ ...element, children: element.name === 'w:txbxContent' ? [] : element.children.map((node) => (isElement(node) ? withoutTexts(node) : node)) });

// `shapes` are those with a text that have not had their turn.
function withTexts(element: XmlElement, shapes: Shape[], context: WriteContext): XmlElement {
  if (element.name === 'v:shapetype') return element;
  if (element.name === 'w:txbxContent' && shapes.length) return context.textBox?.(shapes.shift()!.text!) ?? element;
  if (element.name === 'v:textpath' && shapes[0]?.body?.fromWordArt && attribute(element, 'string') !== undefined) {
    return { ...element, attributes: { ...element.attributes, string: plainText(shapes.shift()!.text!).replaceAll(LINE_BREAK, '\n') } };
  }
  // Some shapes carry both texts. Word keeps them independently, and the text box is the
  // editable one in our model. Leave the path alone so it does not consume the box's text.
  const path = child(child(element, 'v:textbox'), 'w:txbxContent') && child(element, 'v:textpath');
  return { ...element, children: element.children.map((node) => (node !== path && isElement(node) ? withTexts(node, shapes, context) : node)) };
}

const textsIn = (drawing: Drawing): Shape[] => [...drawingsIn(drawing)].filter((each): each is Shape => each.type === 'shape' && each.text !== undefined);

// ---- writing ----

// A v:textpath keeps its letters in an attribute. Unlike a DrawingML text box it can itself go inside a text box.
export const isTextPath = (embed: InlineDrawing): boolean => embed.drawing.type === 'shape' && embed.drawing.body?.fromWordArt === true
  && !embed.alternative && !!embed.vml && embed.vml.xml.includes('<v:textpath') && !embed.vml.xml.includes('<w:txbxContent') && isUnchanged(embed, embed.vml);

// A group in a .doc can contain an OLE object directly. WordprocessingGroup has no element for it,
// so give the object a transparent text box of its own at the same place in the group.
export function withObjectBoxes(drawing: Drawing): Drawing {
  if (drawing.type === 'group') {
    const children = drawing.children.map(withObjectBoxes);
    return children.some((child, i) => child !== drawing.children[i]) ? { ...drawing, children } : drawing;
  }
  if (drawing.type !== 'object' || !(drawing.data || drawing.url) || forOffice(drawing) !== drawing) return drawing;
  const { id, name, frame, title, description, hidden, decorative, link, hoverLink, locks } = drawing;
  const object: InlineDrawing = { type: 'drawing', drawing: { ...drawing, ...(frame && { frame: { x: 0, y: 0, width: frame.width, height: frame.height } }) } };
  return defined<Shape>({
    type: 'shape', id, name, frame, title, description, hidden, decorative, link, hoverLink, locks,
    textBox: true, geometry: { preset: 'rect' }, fill: { type: 'none' }, line: { fill: { type: 'none' } },
    body: { insetTop: 0, insetLeft: 0, insetRight: 0, insetBottom: 0, wrap: false },
    text: richText([paragraph([embedded(object, { size: 1 })], { spaceBefore: 0, spaceAfter: 0 }, { size: 1 })]),
  });
}

// Undefined for what is to be written as DrawingML. `number` gives those of the objects in a part, from 1.
export function writePict(embed: InlineDrawing, number: () => number, context: WriteContext, changedFlows: ReadonlySet<string>): XmlElement | undefined {
  const { drawing, anchor, margin, rule, vml } = embed;
  if (vml && isUnchanged(embed, vml)) {
    // VML names the next box, DrawingML numbers all boxes in a chain. Upgrade them together.
    if (changedFlows.size && [...drawingsIn(drawing)].some((shape) => shape.type === 'shape' && shape.textFlow && changedFlows.has(shape.textFlow.id))) return undefined;
    const [kept] = restoreRaw(vml.xml, context);
    if (isElement(kept)) return withTexts(kept, textsIn(drawing), context);
  }
  if (rule) return xml('w:pict', null, writeRule(drawing, rule));
  if (!vml && drawing.type === 'shape' && anchor?.behind && anchor.wrap === 'none' && !anchor.width && !anchor.height
    && !anchor.locked && !anchor.x.percent && !anchor.y.percent) {
    const mark = watermark(drawing, context);
    if (mark) return xml('w:pict', null, placed(mark, anchor, margin));
  }
  if (drawing.type !== 'object' || forOffice(drawing) !== drawing) return undefined;
  const { width = 0, height = 0 } = drawing.frame ?? {}, content = writeVmlObject(drawing, number(), context);
  return xml('w:object', { 'w:dxaOrig': fromTwips(width), 'w:dyaOrig': fromTwips(height) }, anchor ? content.map((element) => (element.name === 'v:shape' ? placed(element, anchor, margin) : element)) : content);
}

// Word recognises its watermarks by name. Its plain text path keeps both the room above and below the letters
// and their opacity, which would be lost in a DrawingML text box (watermark.rtf and tdf91687.doc).
const SIMPLE_LETTERS = new Set(['font', 'size', 'sizeComplex', 'language', 'color']);
function watermark(shape: Shape, context: WriteContext): XmlElement | undefined {
  const { name, frame, body, text } = shape;
  if (!name?.startsWith('PowerPlusWaterMarkObject') || !body?.fromWordArt || !body.fullLines || body.warp?.preset !== 'textPlain'
    || (body.warp.adjust?.['adj'] ?? 50000) !== 50000 || body.direction || body.rotation || body.scene3d || !frame || frame.flipH || frame.flipV
    || shape.hidden || shape.decorative || shape.locks || shape.link || shape.hoverLink || shape.extra || shape.style || shape.effects || shape.scene3d
    || shape.textFlow || shape.textFrame || shape.fill?.type !== 'none' || shape.line?.fill?.type !== 'none'
    || text?.blocks.length !== 1) return undefined;
  const block = text.blocks[0]!;
  if (!isParagraph(block) || block.props.align !== 'center' || block.content.length !== 1) return undefined;
  const { text: string, props } = block.content[0]!, { color, size, font } = props;
  if (!string || !color || !size || !font?.latin || /[";\r\n]/.test(font.latin) || /[\r\n\v\f]/.test(string)
    || Object.keys(props).some((key) => !SIMPLE_LETTERS.has(key))) return undefined;
  const opacity = resolveColor(color)[3], { width, height, rotation = 0 } = frame;
  return xml('v:shape', {
    id: name, title: shape.title, alt: shape.description, 'o:spid': `_x0000_s${1024 + context.nextId()}`, 'o:spt': 136, coordsize: '21600,21600', path: 'm,l21600,m,21600r21600,e',
    style: `width:${width}pt;height:${height}pt;rotation:${rotation}`, fillcolor: `#${context.rgb(color)}`, stroked: 'f',
  }, opacity !== 1 && xml('v:fill', { opacity }), xml('v:path', { textpathok: 't' }),
    xml('v:textpath', { on: 't', fitshape: 't', style: `font-family:"${font.latin}";font-size:${size}pt`, string }));
}

function writeRule({ frame, ...drawing }: Drawing, { percent, align }: NonNullable<InlineDrawing['rule']>): XmlElement {
  const fill = 'fill' in drawing && drawing.fill?.type === 'solid' ? drawing.fill.color : undefined;
  return xml('v:rect', {
    style: `width:${percent === undefined ? frame?.width ?? 0 : 0}pt;height:${frame?.height ?? 1.5}pt`, 'o:hr': 't', 'o:hrstd': 't', 'o:hralign': align,
    ...(percent !== undefined && percent !== 1 && { 'o:hrpct': Math.round(percent * THOUSANDTHS) }), fillcolor: fill ? `#${toHex(resolveColor(fill))}` : '#a0a0a0', stroked: 'f',
  });
}

function placed(shape: XmlElement, { x, y, wrap, wrapSide, behind, z = 0, overlap, inCell }: Anchor, margin: InlineDrawing['margin']): XmlElement {
  const position = (axis: string, relative: typeof ACROSS, { relativeTo, align }: AnchorPosition): string =>
    `mso-position-${axis}:${ALIGNS.write(align) ?? 'absolute'};mso-position-${axis}-relative:${relative.write(relativeTo) ?? 'text'}`;
  const distances = margin ? (['left', 'top', 'right', 'bottom'] as const).map((side) => `mso-wrap-distance-${side}:${margin[side]}pt`) : [];
  const style = [
    'position:absolute', `margin-left:${x.offset ?? 0}pt`, `margin-top:${y.offset ?? 0}pt`, shape.attributes['style'], `z-index:${behind ? z - BEHIND : z}`, ...distances,
    position('horizontal', ACROSS, x), position('vertical', DOWN, y),
  ].join(';');
  const allowed = { ...(overlap === false && { 'o:allowoverlap': 'f' }), ...(inCell === false && { 'o:allowincell': 'f' }) };
  return { ...shape, attributes: { ...shape.attributes, style, ...allowed }, children: [...shape.children, ...(wrap === 'none' ? [] : [xml('w10:wrap', { type: WRAPS.write(wrap), side: SIDES.write(wrapSide) })])] };
}
