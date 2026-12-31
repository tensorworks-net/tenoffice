// What is newer than the format. Charts and diagrams are drawn as shapes for it, and text that has its color from the style of
// its shape is given it. What a drawing really is stands beside it as DrawingML ([MS-ODRAW] 2.3.4.44, metroBlob), as
// Word itself does since 2007, which goes by that and not by the shapes.
import type { Media } from '../../core/document/document.ts';
import { textApart } from '../../core/drawing/backdrop.ts';
import { drawnShapes } from '../../core/drawing/diagram-shapes.ts';
import { diagramShapes } from '../../core/drawing/diagram/index.ts';
import { writeOldWarp } from '../../core/drawing/geometry/old-shapes.ts';
import type { Drawing, Group, Shape } from '../../core/drawing/model.ts';
import { writeGraphic } from '../../core/drawing/ooxml/drawing.ts';
import type { DrawingEnvironment } from '../../core/drawing/paint/environment.ts';
import { fillGroup, sceneShapes, writePart } from '../../core/ole/art/index.ts';
import { isElement, xml, type XmlElement } from '../../core/package/xml.ts';
import { isParagraph, type RichText } from '../../core/text/text.ts';
import type { AnchorPosition, InlineDrawing, WordDocument } from '../model.ts';
import { resolveParagraph, resolveRun } from '../resolve/index.ts';

// Old WordArt: its text is a property of the shape.
export const isWordArt = ({ body, frame }: Shape): boolean => body?.warp !== undefined && writeOldWarp(body.warp, frame) !== undefined;

// Its letters fill all of the shape, where those of new WordArt leave the insets free, so the shape is written that much smaller.
// In a line of text, and where the size is a share of the page, the room it has is that of a group around it.
export function lessInsets(embed: InlineDrawing): InlineDrawing {
  const { drawing, anchor } = embed, keepsRoom = drawing.type === 'shape' && (!anchor || anchor.width !== undefined || anchor.height !== undefined);
  const less = keepsRoom ? grouped(drawing) : shrunk(drawing);
  if (less === drawing) return embed;
  if (keepsRoom || !anchor || !less.frame || !drawing.frame) return { ...embed, drawing: less };
  const { x, y } = drawing.frame, moved = (position: AnchorPosition, by: number): AnchorPosition => (position.offset === undefined ? position : { ...position, offset: position.offset + by });
  return { ...embed, anchor: { ...anchor, x: moved(anchor.x, less.frame.x - x), y: moved(anchor.y, less.frame.y - y) }, drawing: { ...less, frame: { ...less.frame, x, y } } };
}
function grouped(shape: Shape): Shape | Group {
  const { id, name, title, description, hidden, link, frame, ...own } = shape;
  if (!frame) return shape;
  const inner = { x: 0, y: 0, width: frame.width, height: frame.height }, letters: Shape = { ...own, id: `${id}:letters`, frame: inner }, less = shrunk(letters);
  if (less === letters) return shape;
  return { type: 'group', id, ...(name && { name }), ...(title && { title }), ...(description && { description }), ...(hidden && { hidden }), ...(link && { link }), frame, inner, children: [less] };
}
function shrunk<D extends Drawing>(drawing: D): D {
  if (drawing.type === 'group') {
    // Word's DrawingML also needs a separate shape for a label. Make the box before the two representations
    // diverge, so it is the very same shape that holds the text in each.
    const children = drawing.children.flatMap((child) => textApart(shrunk(child)));
    return children.some((child, i) => child !== drawing.children[i]) ? { ...drawing, children } : drawing;
  }
  if (drawing.type !== 'shape' || !drawing.frame || !drawing.body || drawing.body.fromWordArt || !isWordArt(drawing)) return drawing;
  const { frame, body } = drawing, { insetLeft = 7.2, insetTop = 3.6, insetRight = 7.2, insetBottom = 3.6 } = body, width = frame.width - insetLeft - insetRight, height = frame.height - insetTop - insetBottom;
  if (!(width > 0 && height > 0)) return drawing;
  // It is turned about its middle, which has moved if the insets are not alike.
  const turn = ((frame.rotation ?? 0) * Math.PI) / 180, [right, down] = [(insetLeft - insetRight) / 2, (insetTop - insetBottom) / 2];
  const x = frame.x + (frame.width - width) / 2 + right * Math.cos(turn) - down * Math.sin(turn), y = frame.y + (frame.height - height) / 2 + right * Math.sin(turn) + down * Math.cos(turn);
  return { ...drawing, frame: { ...frame, x, y, width, height }, body: { ...body, insetLeft: 0, insetTop: 0, insetRight: 0, insetBottom: 0 } };
}

// The same drawing if there is nothing newer in it, or a picture of what is. The children of an old group fill it, so one with
// room around them gets a shape that nobody sees.
export function asOlder(drawing: Drawing, environment: DrawingEnvironment, media: WordDocument['media'], lost: (what: string) => void): Drawing {
  if (drawing.type === 'group') {
    const children = drawing.children.map((child) => asOlder(child, environment, media, lost));
    return fillGroup(children.some((child, i) => child !== drawing.children[i]) ? { ...drawing, children } : drawing);
  }
  if (drawing.type === 'object' && !drawing.data && !drawing.image) lost('Controls and objects that have no picture');
  if (drawing.type === 'picture' || drawing.type === 'shape' || drawing.type === 'object' || ('image' in drawing && drawing.image)) return drawing;
  const { id, name, title, description, hidden, frame = NOWHERE } = drawing, { width, height } = frame;
  const children = drawing.type === 'diagram' ? drawnShapes(drawing) ?? diagramShapes(drawing, media, environment)
    : drawing.type === 'chart' ? sceneShapes(environment.chart?.(drawing.chart, width, height, environment) ?? [], id, environment.fonts) : [];
  const common = { id, ...(name && { name }), ...(title && { title }), ...(description && { description }), ...(hidden && { hidden }), frame };
  if (children.length) return fillGroup({ type: 'group', ...common, inner: { x: 0, y: 0, width, height }, children });
  lost('What newer drawings look like, where there is no picture of it,');
  return { type: 'shape', ...common, fill: { type: 'none' }, line: { fill: { type: 'none' } } };
}
const NOWHERE = { x: 0, y: 0, width: 0, height: 0 };

// The text of a shape with the color that its style says, where nothing else says one.
export function withStyleColor({ style, text }: Shape, document: WordDocument): RichText | undefined {
  const color = style?.font?.color;
  if (!color || !text) return text;
  return {
    blocks: text.blocks.map((block) => {
      if (!isParagraph(block)) return block;
      const paragraph = resolveParagraph(document, block.props);
      return { ...block, content: block.content.map((inline) => (resolveRun(document, inline.props, paragraph).props.color ? inline : { ...inline, props: { ...inline.props, color } })) };
    }),
  };
}

const PART = { part: '/drs/e2oDoc.xml', type: 'application/vnd.ms-office.DrsE2oDoc+xml', relationship: 'graphicFrameDoc', uri: 'http://schemas.microsoft.com/office/2006/relationships/graphicFrameDoc' };

// Undefined where the shape says all there is, and with WordArt, whose text only it says. `textOf` gives the text and part
// numbers together (lTxid), for text is not repeated. `hasLine`: a picture has the line around it that it should have.
// `plain` puts into a drawing what a file without a theme could not say.
export function besideShape(drawing: Drawing, media: Readonly<Record<string, Media>>, textOf: (shape: Shape) => number | undefined, hasLine = true, plain = (one: Drawing) => one): Uint8Array | undefined {
  if (hasOwnText(drawing, textOf) || drawing.type === 'object' || (drawing.type === 'picture' && hasLine && !drawing.effects && !drawing.scene3d && !drawing.style && !drawing.image.changes?.length)) return undefined;
  return writePart(PART, media, (context) => {
    const { graphic } = writeGraphic(plain(numbered(drawing, textOf)), { ...context, textBox: () => xml('w:txbxContent') });
    return xml('wp:e2oholder', null, xml('wp:effectOffset', { l: 0, t: 0, r: 0, b: 0 }), withoutTexts(graphic));
  });
}

const hasOwnText = (drawing: Drawing, textOf: (shape: Shape) => number | undefined): boolean =>
  (drawing.type === 'group' ? drawing.children.some((child) => hasOwnText(child, textOf)) : drawing.type === 'shape' && drawing.text !== undefined && textOf(drawing) === undefined);

function numbered(drawing: Drawing, textOf: (shape: Shape) => number | undefined): Drawing {
  if (drawing.type === 'group') return { ...drawing, children: drawing.children.map((child) => numbered(child, textOf)) };
  if (drawing.type !== 'shape') return drawing;
  const { textFlow: _, ...shape } = drawing, number = textOf(drawing);
  return { ...shape, ...(number !== undefined && { textFlow: { id: String(number >>> 16), part: number & 0xffff } }) };
}

const withoutTexts = (element: XmlElement): XmlElement =>
  ({ ...element, children: element.name === 'wps:txbx' ? [] : element.children.map((child) => (isElement(child) ? withoutTexts(child) : child)) });
