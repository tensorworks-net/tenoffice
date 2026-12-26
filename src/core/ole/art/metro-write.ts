// The DrawingML that goes beside a shape, see metro.ts.
import type { Color } from '../../color.ts';
import type { Media } from '../../document/document.ts';
import type { Drawing, MediaPlayback } from '../../drawing/model.ts';
import * as charts from '../../chart/chartml/part.ts';
import { MediaWriter, type WriteContext } from '../../drawing/ooxml/context.ts';
import { writeDrawing } from '../../drawing/ooxml/drawing.ts';
import { entryOf } from '../../entries.ts';
import { Package } from '../../package/opc.ts';
import { elements, writeXml, xml, type XmlElement } from '../../package/xml.ts';
import { localName } from '../../drawing/ooxml/values.ts';
import { isKnownLock } from './properties-of.ts';
import type { ArtProps } from './properties.ts';

const RELATIONSHIPS = 'http://schemas.microsoft.com/office/2006/relationships/';
const KINDS: Partial<Readonly<Record<Drawing['type'] | 'connector', readonly [type: string, part: string]>>> = {
  shape: ['shapeXml', '/drs/shapexml.xml'], connector: ['connectorXml', '/drs/connectorxml.xml'], picture: ['pictureXml', '/drs/picturexml.xml'],
  table: ['graphicFrameDoc', '/drs/e2oDoc.xml'], chart: ['graphicFrameDoc', '/drs/e2oDoc.xml'], diagram: ['graphicFrameDoc', '/drs/e2oDoc.xml'],
};

// The types of these parts, by the relationship that leads to them.
const TYPES: Readonly<Record<string, string>> = { shapeXml: 'DrsShape', connectorXml: 'DrsConnector', pictureXml: 'DrsPicture', graphicFrameDoc: 'DrsE2oDoc' };

// Undefined where the old properties say all there is, or where nothing is known that would read it. `props` are these, and
// `diagram` lays out the diagrams that were edited.
export function writeMetro(drawing: Drawing, media: Readonly<Record<string, Media>>, props?: ArtProps, diagram?: WriteContext['diagram']): Uint8Array | undefined {
  const kind = KINDS[drawing.type === 'shape' && drawing.connector ? 'connector' : drawing.type];
  if (!kind || (drawing.type === 'picture' && props?.pib !== undefined && isPlain(drawing))) return undefined;
  const [relationship, part] = kind, { link: _, hoverLink: __, ...rest } = drawing; // these are the application's
  const ids = { write: (id: string) => Number(/(?<!\d)\d+$/.exec(id)?.[0] ?? 1) % 0x7fffffff || 1 };
  return writePart({ part, relationship, uri: RELATIONSHIPS + relationship }, media, (context) => {
    const written = writeDrawing(rest as Drawing, 'p', { ...context, ids, ...(diagram && { diagram }) });
    // PowerPoint has other names for these two here.
    return written.name === 'p:graphicFrame' ? { ...written, name: 'p:E2oFrame' } : written.name === 'p:cxnSp' ? { ...written, name: 'p:sp' } : written;
  });
}

export interface SmallPackage {
  readonly part: string;
  readonly type?: string;                  // of the content. What stands beside a shape has its own
  readonly relationship: string;           // that leads to it
  readonly uri?: string;                   // the same in full, where it is none of those of OOXML
}

// A package for one part and what it needs: the opposite of `openPart`.
export function writePart({ part, type, relationship, uri }: SmallPackage, media: Readonly<Record<string, Media>>, write: (context: WriteContext) => XmlElement): Uint8Array {
  const target = new Package(), root = /^\/\w+(?=\/)/.exec(part)?.[0] ?? '/media';
  const beside = entryOf(TYPES, relationship), content = write({ package: target, source: part, media: new MediaWriter(target, media, root), charts, beside: true });
  target.set(part, beside ? `application/vnd.ms-office.${beside}+xml` : type ?? 'application/xml', new TextEncoder().encode(writeXml(content)));
  target.relate('', relationship, part, uri === undefined ? {} : { uri });
  if (beside) {
    target.set(DOWNREV, 'application/vnd.ms-office.DrsDownRev+xml', new TextEncoder().encode(writeXml(xml('a:downRevStg', { shapeCheckSum: '', textCheckSum: '', shapeId: numberIn(content), ver: 1 }))));
    target.relate('', 'downRev', DOWNREV, { uri: `${RELATIONSHIPS}downRev` });
  }
  return target.write();
}

// A hash of the old properties is here in files of Office, which takes the shape from them if it has become another one, for
// then a program changed them that does not know of the DrawingML. Without a hash the DrawingML counts ([MS-OI29500] 3.1.4.2.1.2).
const DOWNREV = '/drs/downrev.xml';
const numberIn = (content: XmlElement): string | undefined => {
  const [names] = elements(content);
  return names && elements(names).find((element) => localName(element) === 'cNvPr')?.attributes['id'];
};

const isExact = (color: Color | undefined): boolean => !color?.changes?.length;
const isOnlyLinked = (media: MediaPlayback | undefined): boolean => Object.entries(media ?? {}).every(([name, value]) => value === undefined || name === 'kind' || name === 'url');
const isPlain = (drawing: Extract<Drawing, { type: 'picture' }>): boolean =>
  (!drawing.line?.fill || (drawing.line.fill.type === 'solid' ? isExact(drawing.line.fill.color) : drawing.line.fill.type === 'none')) && !drawing.fill &&
  drawing.title === undefined && !drawing.decorative && (drawing.locks ?? []).every(isKnownLock) && !drawing.placeholder && !drawing.image.changes?.length && !drawing.style && !drawing.scene3d && !drawing.extra && !drawing.effects && !drawing.image.svg && drawing.image.opacity === undefined
  && isOnlyLinked(drawing.media) && (!drawing.geometry || ('preset' in drawing.geometry && drawing.geometry.preset === 'rect'));
