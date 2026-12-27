// The pictures in headers and footers, which &G stands for there. They are shapes in a VML part of their own, and each has the
// name of its place: 'LH', 'CF', 'RHFIRST'.
import { setEntry } from '../../core/entries.ts';
import { attribute, child, elements, serialize, xml, type XmlElement } from '../../core/package/xml.ts';
import { parseLength } from '../../core/units.ts';
import type { HeaderPicture } from '../model.ts';
import { mergeExtra, parseExtra } from './extra.ts';

type Pictures = Readonly<Record<string, HeaderPicture>>;

const PLACE = /^[LCR][HF](?:EVEN|FIRST)?$/, PICTURE = '_x0000_t75';
const USUAL_STYLE = /^(?:position|margin-left|margin-top|width|height|z-index)$/, USUAL_CHILD = /^(?:o:lock)$/;

const stylesOf = (shape: XmlElement): (readonly [name: string, value: string])[] =>
  (attribute(shape, 'style') ?? '').split(';').flatMap((one) => {
    const at = one.indexOf(':');
    return at < 0 ? [] : [[one.slice(0, at).trim().toLowerCase(), one.slice(at + 1).trim()] as const];
  });

// Undefined if there is anything else in the part, which is then to be kept as it is. `media` gives what a relationship leads to.
export function readHeaderPictures(
  vml: XmlElement | undefined,
  media: (relationship: string) => string | undefined,
): Pictures | undefined {
  const found: Record<string, HeaderPicture> = {},
    shapes = [...elements(vml)].filter(({ name }) => name !== 'v:shapetype' && name !== 'o:shapelayout');
  for (const shape of shapes) {
    const place = attribute(shape, 'id') ?? '',
      image = child(shape, 'v:imagedata'),
      { width = '', height = '' } = Object.fromEntries(stylesOf(shape)),
      size = { width: parseLength(width), height: parseLength(height) };
    const medium = PLACE.test(place) ? media(attribute(image, 'o:relid') ?? attribute(image, 'r:id') ?? '') : undefined;
    if (medium === undefined || !size.width || !size.height) return undefined;
    const extra = restOf(shape);
    setEntry(found, place, { media: medium, width: size.width, height: size.height, ...(extra && { extra: serialize(extra) }) });
  }
  return shapes.length ? found : undefined;
}

// What a shape says beside its place, size and picture: a title, how the picture is cropped, or how pale it is.
function restOf({
  name,
  attributes: { 'id': _, 'style': __, 'type': ___, 'o:spid': ____, ...attributes },
  children,
}: XmlElement): XmlElement | undefined {
  const style = stylesOf({ name, attributes: { style: __ ?? '' }, children: [] })
    .filter(([key]) => !USUAL_STYLE.test(key))
    .map((one) => one.join(':'))
    .join(';');
  const rest = [...elements({ name, attributes, children })].flatMap((node) => {
    if (node.name !== 'v:imagedata') return USUAL_CHILD.test(node.name) ? [] : [node];
    const { 'o:relid': _relid, 'r:id': _id, 'src': _src, ...looks } = node.attributes;
    return Object.keys(looks).length ? [{ ...node, attributes: looks }] : [];
  });
  return rest.length || style || Object.keys(attributes).length
    ? xml(name, { ...attributes, ...(style && { style }) }, rest)
    : undefined;
}

// `block`: a number for the ids of the shapes, that no other part of the sheet has.
export function writeHeaderPictures(
  pictures: Pictures, block: number,
  relate: (media: string) => string | undefined,
): XmlElement | undefined {
  const shapes = Object.entries(pictures).flatMap(([place, { media, width, height, extra }], i) => {
    const relationship = PLACE.test(place) ? relate(media) : undefined,
      kept = child(parseExtra(extra), 'v:shape'),
      more = attribute(kept, 'style');
    if (relationship === undefined) return [];
    const style = `position:absolute;margin-left:0;margin-top:0;width:${width}pt;height:${height}pt;z-index:${i + 1}${more ? `;${more}` : ''}`;
    return [
      mergeExtra(
        xml(
          'v:shape',
          { 'id': place, 'o:spid': `_x0000_s${block * 1024 + i + 1}`, 'type': `#${PICTURE}`, style },
          xml('v:imagedata', { 'o:relid': relationship }),
          xml('o:lock', { 'v:ext': 'edit', 'rotation': 't' }),
        ),
        kept && { ...EXTRA, children: [kept] },
      ),
    ];
  });
  if (!shapes.length) return undefined;
  return xml(
    'xml', null,
    xml('o:shapelayout', { 'v:ext': 'edit' }, xml('o:idmap', { 'v:ext': 'edit', 'data': block })),
    pictureType(), shapes,
  );
}

export function pictureType(): XmlElement {
  return xml(
    'v:shapetype',
    {
      'id': PICTURE,
      'coordsize': '21600,21600',
      'o:spt': 75,
      'o:preferrelative': 't',
      'path': 'm@4@5l@4@11@9@11@9@5xe',
      'filled': 'f',
      'stroked': 'f',
    },
    xml('v:stroke', { joinstyle: 'miter' }),
    xml(
      'v:formulas', null,
      FORMULAS.map((eqn) => xml('v:f', { eqn })),
    ),
    xml('v:path', { 'o:extrusionok': 'f', 'gradientshapeok': 't', 'o:connecttype': 'rect' }),
    xml('o:lock', { 'v:ext': 'edit', 'aspectratio': 't' }),
  );
}

const EXTRA: XmlElement = { name: 'extra', attributes: {}, children: [] };
// Of the shape type that all of Office has for pictures
const FORMULAS = [
  'if lineDrawn pixelLineWidth 0', 'sum @0 1 0', 'sum 0 0 @1', 'prod @2 1 2', 'prod @3 21600 pixelWidth',
  'prod @3 21600 pixelHeight', 'sum @0 0 1', 'prod @6 1 2', 'prod @7 21600 pixelWidth', 'sum @8 21600 0',
  'prod @7 21600 pixelHeight', 'sum @10 21600 0',
];
