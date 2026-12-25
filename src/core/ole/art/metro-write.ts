// The DrawingML that goes beside a shape, see metro.ts.
import type { Color } from '../../color.ts';
import type { Media } from '../../document/document.ts';
import type { Drawing } from '../../drawing/model.ts';
import { MediaWriter, type WriteContext } from '../../drawing/ooxml/context.ts';
import { writeDrawing } from '../../drawing/ooxml/drawing.ts';
import { Package } from '../../package/opc.ts';
import { writeXml, type XmlElement } from '../../package/xml.ts';
import type { ArtProps } from './properties.ts';

const RELATIONSHIPS = 'http://schemas.microsoft.com/office/2006/relationships/';
const KINDS: Partial<Readonly<Record<Drawing['type'] | 'connector', readonly [type: string, part: string]>>> = {
  shape: ['shapeXml', '/drs/shapexml.xml'], connector: ['connectorXml', '/drs/connectorxml.xml'], picture: ['pictureXml', '/drs/picturexml.xml'],
  table: ['graphicFrameDoc', '/drs/e2oDoc.xml'], chart: ['graphicFrameDoc', '/drs/e2oDoc.xml'], diagram: ['graphicFrameDoc', '/drs/e2oDoc.xml'],
};

// Undefined where the old properties say all there is, or where nothing is known that would read it. `props` are these.
export function writeMetro(drawing: Drawing, media: Readonly<Record<string, Media>>, props?: ArtProps): Uint8Array | undefined {
  const kind = KINDS[drawing.type === 'shape' && drawing.connector ? 'connector' : drawing.type];
  if (!kind || (drawing.type === 'picture' && props?.pib !== undefined && isPlain(drawing))) return undefined;
  const [relationship, part] = kind, { link: _, hoverLink: __, ...rest } = drawing; // these are the application's
  const ids = { write: (id: string) => Number(/(?<!\d)\d+$/.exec(id)?.[0] ?? 1) % 0x7fffffff || 1 };
  return writePart({ part, relationship, uri: RELATIONSHIPS + relationship }, media, (context) => {
    const written = writeDrawing(rest as Drawing, 'p', { ...context, ids });
    return written.name === 'p:graphicFrame' ? { ...written, name: 'p:E2oFrame' } : written;
  });
}

export interface SmallPackage {
  readonly part: string;
  readonly type?: string;                  // of the content
  readonly relationship: string;           // that leads to it
  readonly uri?: string;                   // the same in full, where it is none of those of OOXML
}

// A package for one part and what it needs: the opposite of `openPart`.
export function writePart({ part, type = 'application/xml', relationship, uri }: SmallPackage, media: Readonly<Record<string, Media>>, write: (context: WriteContext) => XmlElement): Uint8Array {
  const target = new Package(), root = /^\/\w+(?=\/)/.exec(part)?.[0] ?? '/media';
  target.set(part, type, new TextEncoder().encode(writeXml(write({ package: target, source: part, media: new MediaWriter(target, media, root) }))));
  target.relate('', relationship, part, uri === undefined ? {} : { uri });
  return target.write();
}

const isExact = (color: Color | undefined): boolean => !color?.changes?.length;
const isPlain = (drawing: Extract<Drawing, { type: 'picture' }>): boolean =>
  (!drawing.line?.fill || (drawing.line.fill.type === 'solid' ? isExact(drawing.line.fill.color) : drawing.line.fill.type === 'none')) && !drawing.fill &&
  !drawing.placeholder && !drawing.image.changes?.length && !drawing.style && !drawing.scene3d && !drawing.extra && !drawing.effects && !drawing.image.svg && drawing.image.opacity === undefined
  && !drawing.media?.media && (!drawing.geometry || ('preset' in drawing.geometry && drawing.geometry.preset === 'rect'));
