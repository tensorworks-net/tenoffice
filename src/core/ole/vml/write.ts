// The VML that Word still wants: w:object, an embedded or linked document in the text, shown by its picture.
import type { ObjectFrame } from '../../drawing/model.ts';
import { relateMedia, relateUrl, type WriteContext } from '../../drawing/ooxml/context.ts';
import { objectRelationship } from '../../drawing/ooxml/frame.ts';
import { xml, type XmlElement } from '../../package/xml.ts';
import { resolveColor, toHex } from '../../color.ts';

const points = (value: number): string => `${Math.round(value * 100) / 100}pt`;

// The type of all pictures, as every file with one defines it.
const pictureType = (): XmlElement => xml('v:shapetype', {
  id: '_x0000_t75', coordsize: '21600,21600', 'o:spt': 75, 'o:preferrelative': 't', path: 'm@4@5l@4@11@9@11@9@5xe', filled: 'f', stroked: 'f',
},
  xml('v:stroke', { joinstyle: 'miter' }),
  xml('v:formulas', null, FORMULAS.map((eqn) => xml('v:f', { eqn }))),
  xml('v:path', { 'o:extrusionok': 'f', gradientshapeok: 't', 'o:connecttype': 'rect' }), xml('o:lock', { 'v:ext': 'edit', aspectratio: 't' }));
const FORMULAS = [
  'if lineDrawn pixelLineWidth 0', 'sum @0 1 0', 'sum 0 0 @1', 'prod @2 1 2', 'prod @3 21600 pixelWidth', 'prod @3 21600 pixelHeight',
  'sum @0 0 1', 'prod @6 1 2', 'prod @7 21600 pixelWidth', 'sum @8 21600 0', 'prod @7 21600 pixelHeight', 'sum @10 21600 0',
];

// What goes into w:object. `number` is that of the shape in the document, from 1; the first one brings the type along.
export function writeVmlObject(object: ObjectFrame, number: number, context: WriteContext): XmlElement[] {
  const { width = 0, height = 0 } = object.frame ?? {}, { image, look } = object, id = `_x0000_i${1024 + number}`;
  const picture = relateMedia(image?.media, context) ?? relateUrl(image?.url, context), { left = 0, top = 0, right = 0, bottom = 0 } = image?.crop ?? {};
  const embedded = object.data === undefined ? undefined : context.media.add(object.data), linked = embedded === undefined && object.url !== undefined;
  const type = embedded === undefined ? 'oleObject' : objectRelationship(context.package.type(embedded));
  const target = relateMedia(object.data, context, type) ?? relateUrl(object.url, context, 'oleObject');
  const crop = (value: number): string | undefined => (value ? `${Math.round(value * 65_536)}f` : undefined);
  const { fill, line } = look ?? {}, filled = fill?.type === 'solid' ? `#${toHex(resolveColor(fill.color))}` : undefined;
  const lined = line?.fill?.type === 'solid' ? `#${toHex(resolveColor(line.fill.color))}` : undefined;
  const shape = xml('v:shape', {
    id, type: '#_x0000_t75', alt: object.description, style: `width:${points(width)};height:${points(height)}`, 'o:ole': '',
    ...(filled && { filled: 't', fillcolor: filled }), ...(lined && { stroked: 't', strokecolor: lined, strokeweight: points(line?.width ?? 0.75) }),
  }, picture !== undefined && xml('v:imagedata', { 'r:id': picture, 'o:title': '', cropleft: crop(left), croptop: crop(top), cropright: crop(right), cropbottom: crop(bottom) }));
  const ole = target === undefined ? undefined : xml('o:OLEObject', {
    Type: linked ? 'Link' : 'Embed', ProgID: object.program ?? 'Package', ShapeID: id, DrawAspect: object.icon ? 'Icon' : 'Content', ObjectID: `_${1_400_000_000 + number}`,
    'r:id': target, ...(linked && { UpdateMode: 'Always' }),
  }, linked && xml('o:LinkType', null, 'EnhancedMetaFile'), linked && xml('o:LockedField', null, 'false'));
  return [...(number === 1 ? [pictureType()] : []), shape, ...(ole ? [ole] : [])];
}
