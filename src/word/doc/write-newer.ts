// What is newer than the format. Charts and diagrams are drawn as shapes for it, and text that has its color from the style of
// its shape is given it. What a drawing really is stands beside it as DrawingML ([MS-ODRAW] 2.3.4.44, metroBlob), as
// Word itself does since 2007, which goes by that and not by the shapes.
import type { Media } from '../../core/document/document.ts';
import { drawnShapes } from '../../core/drawing/diagram-shapes.ts';
import { diagramShapes } from '../../core/drawing/diagram/index.ts';
import type { Drawing, Shape } from '../../core/drawing/model.ts';
import { writeGraphic } from '../../core/drawing/ooxml/drawing.ts';
import type { DrawingEnvironment } from '../../core/drawing/paint/environment.ts';
import { fillGroup, sceneShapes, writePart } from '../../core/ole/art/index.ts';
import { isElement, xml, type XmlElement } from '../../core/package/xml.ts';
import { isParagraph, type RichText } from '../../core/text/text.ts';
import type { WordDocument } from '../model.ts';
import { resolveParagraph, resolveRun } from '../resolve/index.ts';

// The same drawing if there is nothing newer in it, or a picture of what is. The children of an old group fill it, so one with
// room around them gets a shape that nobody sees.
export function asOlder(drawing: Drawing, environment: DrawingEnvironment, media: WordDocument['media'], lost: (what: string) => void): Drawing {
  if (drawing.type === 'group') {
    const children = drawing.children.map((child) => asOlder(child, environment, media, lost));
    return fillGroup(children.some((child, i) => child !== drawing.children[i]) ? { ...drawing, children } : drawing);
  }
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

// Undefined where the shape says all there is, and with WordArt, whose text only it says. `textOf` gives the number of the
// text in a shape, for that is not repeated. `hasLine`: a picture has the line around it that it should have. `plain` puts
// into a drawing what a file without a theme could not say.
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
  const { textFlow, ...shape } = drawing, number = textOf(drawing);
  return { ...shape, ...(number !== undefined && { textFlow: { id: String(number), part: textFlow?.part ?? 0 } }) };
}

const withoutTexts = (element: XmlElement): XmlElement =>
  ({ ...element, children: element.name === 'wps:txbx' ? [] : element.children.map((child) => (isElement(child) ? withoutTexts(child) : child)) });
