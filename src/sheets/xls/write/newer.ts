// What drawings have that is newer than the format. SmartArt is drawn as shapes for it. And beside each shape stands what it
// really is, as DrawingML ([MS-ODRAW] 2.3.4.44, metroBlob), as Excel itself writes it since 2007.
import type { Media } from '../../../core/document/document.ts';
import { drawnShapes } from '../../../core/drawing/diagram-shapes.ts';
import { diagramShapes } from '../../../core/drawing/diagram/index.ts';
import type { Drawing } from '../../../core/drawing/model.ts';
import { writeDrawing } from '../../../core/drawing/ooxml/drawing.ts';
import type { DrawingEnvironment } from '../../../core/drawing/paint/environment.ts';
import { writePart } from '../../../core/ole/art/index.ts';
import { xml } from '../../../core/package/xml.ts';
import type { SheetAnchor } from '../../model.ts';
import { writeSheetDrawings } from '../../xlsx/drawings.ts';

// The same drawing if this format has it too.
export function asOlder(drawing: Drawing, media: Readonly<Record<string, Media>>, environment: DrawingEnvironment): Drawing {
  if (drawing.type !== 'diagram') return drawing;
  const { frame = NOWHERE, id, name, title, description, hidden } = drawing, { width, height } = frame;
  const children = drawnShapes(drawing) ?? diagramShapes(drawing, media, environment);
  return {
    type: 'group', id, ...(name && { name }), ...(title && { title }), ...(description && { description }),
    ...(hidden && { hidden }), frame,
    inner: { x: 0, y: 0, width, height }, children,
  };
}
const NOWHERE = { x: 0, y: 0, width: 0, height: 0 };

const KINDS: Partial<Readonly<Record<Drawing['type'] | 'connector', readonly [relationship: string, part: string]>>> = {
  shape: ['shapeXml', '/drs/shapexml.xml'], connector: ['connectorXml', '/drs/connectorxml.xml'],
  picture: ['pictureXml', '/drs/picturexml.xml'], diagram: ['graphicFrameDoc', '/drs/e2oDoc.xml'],
};

// `anchor` if it is on a sheet and in no group. Undefined where the older properties say all there is.
export function besideShape(
  drawing: Drawing, place: SheetAnchor | 'group' | 'chart', media: Readonly<Record<string, Media>>,
): Uint8Array | undefined {
  const kind = KINDS[drawing.type === 'shape' && drawing.connector ? 'connector' : drawing.type];
  if (!kind || (drawing.type === 'picture' && !drawing.effects && !drawing.scene3d && !drawing.style
    && !drawing.image.changes?.length)) return undefined;
  const [relationship, part] = kind, { link: _, hoverLink: __, ...shape } = drawing; // links are in the properties
  return writePart({ part, relationship, uri: `http://schemas.microsoft.com/office/2006/relationships/${relationship}` }, media,
    (context) => (
      place === 'chart' ? xml('c:object', null, writeDrawing(shape as Drawing, 'cdr', context))
        : place === 'group' ? xml('xdr:object', null, writeDrawing(shape as Drawing, 'xdr', context))
          : xml('xdr:anchor', null, writeSheetDrawings([{ anchor: place, drawing: shape as Drawing }], context).children)));
}
