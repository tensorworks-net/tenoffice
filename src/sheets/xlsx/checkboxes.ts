// Cells with boxes to tick. A format says so in an extension, by a number for an entry in a part of its own, which leads over
// some bags of properties to one of the type 'Checkbox' (MS-XLSX 2.3.9).
import { attribute, child, elements, textContent, xml, type XmlElement } from '../../core/package/xml.ts';
import { extension } from './extra.ts';

export const BAGS = {
  relationship: 'FeaturePropertyBag', uri: 'http://schemas.microsoft.com/office/2022/11/relationships/FeaturePropertyBag',
  type: 'application/vnd.ms-excel.featurepropertybag+xml', part: '/xl/featurePropertyBag/featurePropertyBag.xml',
} as const;
// Of a cell's format, and of what a condition or a table changes
const KINDS = {
  format: { uri: '{C7286773-470A-42A8-94C5-96B5CB345126}', element: 'xfpb:xfComplement', bag: 'XFComplements' },
  differential: { uri: '{0417FA29-78FA-4A13-93AC-8FF0FAFDF519}', element: 'xfpb:DXFComplement', bag: 'DXFComplements' },
} as const;
type Kind = keyof typeof KINDS;
const MAPPED = 'MappedFeaturePropertyBags';

// Which entries mean a box, as a question to ask of a format.
export function readBags(root: XmlElement | undefined): (kind: Kind, format: XmlElement) => boolean {
  const bags = [...elements(root, 'xfpb:bag')];
  const valueOf = (bag: XmlElement | undefined, key: string): XmlElement | undefined =>
    [...elements(bag)].find((value) => attribute(value, 'k') === key);
  const isBox = (at: number, depth = 0): boolean => {
    const bag = bags[at];
    if (!bag || attribute(bag, 'type') === 'Checkbox') return bag !== undefined;
    const next = valueOf(bag, 'XFControls') ?? valueOf(bag, 'CellControl');
    return next !== undefined && depth < 4 && isBox(Number(textContent(next)), depth + 1);
  };
  const boxes = (kind: Kind): readonly boolean[] =>
    [
      ...elements(
        valueOf(
          bags.find((bag) => attribute(bag, 'type') === KINDS[kind].bag),
          MAPPED,
        ),
        'xfpb:bagId',
      ),
    ].map((entry) => isBox(Number(textContent(entry))));
  const known = { format: boxes('format'), differential: boxes('differential') };
  return (kind, format) => {
    const entry = child(extension(format, KINDS[kind].uri), KINDS[kind].element);
    return entry !== undefined && known[kind][Number(attribute(entry, 'i'))] === true;
  };
}

export const markBox = (kind: Kind): XmlElement =>
  xml('x:extLst', null, xml('x:ext', { uri: KINDS[kind].uri }, xml(KINDS[kind].element, { i: 0 })));

export function writeBags(kinds: ReadonlySet<Kind>): XmlElement {
  const bag = (type: string, ...content: XmlElement[]): XmlElement =>
    xml('xfpb:bag', { type, ...(content[0]?.name === 'xfpb:a' && { extRef: `${type}MapperExtRef` }) }, content);
  const link = (key: string, to: number): XmlElement => xml('xfpb:bagId', { k: key }, String(to));
  const lists = (['format', 'differential'] as const)
    .filter((kind) => kinds.has(kind))
    .map((kind) => bag(KINDS[kind].bag, xml('xfpb:a', { k: MAPPED }, xml('xfpb:bagId', null, '2'))));
  return xml(
    'xfpb:FeaturePropertyBags', null,
    bag('Checkbox'),
    bag('XFControls', link('CellControl', 0)),
    bag('XFComplement', link('XFControls', 1)),
    lists,
  );
}
