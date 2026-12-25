// xl/metadata.xml says what is special about cells. Of that the model has formulas that spill; the rest (data types, pictures
// in cells, sets of OLAP cubes) is kept as it is, and cells keep the numbers of what is theirs.
import { entryOf } from '../../core/entries.ts';
import { attribute, child, elements, textContent, xml, type XmlElement } from '../../core/package/xml.ts';
import type { CellPicture, ErrorCode } from '../model.ts';
import { isYes } from './fields.ts';

const PIXEL = 0.75;                        // in points
const DYNAMIC = 'XLDAPR', RICH = 'XLRICHVALUE', PROPERTIES = '{BDBB8CDC-FA1E-496E-A857-3C3F30C029C3}';

export interface Metadata {
  readonly dynamic: ReadonlySet<number>;   // the entries for cells, from 1, that say a formula spills
  readonly hasMore: boolean;
}

export function readMetadata(root: XmlElement | undefined): Metadata {
  const types = [...elements(child(root, 'x:metadataTypes'), 'x:metadataType')].map((type) => attribute(type, 'name'));
  const future = [...elements([...elements(root, 'x:futureMetadata')].find((list) => attribute(list, 'name') === DYNAMIC), 'x:bk')];
  const spills = future.map((block) => [...elements(child(block, 'x:extLst'), 'x:ext')].some((extension) => isYes(attribute(child(extension, 'xda:dynamicArrayProperties'), 'fDynamic'))));
  const dynamic = [...elements(child(root, 'x:cellMetadata'), 'x:bk')].flatMap((block, i) =>
    ([...elements(block, 'x:rc')].some(({ attributes: { t, v } }) => types[Number(t) - 1] === DYNAMIC && spills[Number(v)]) ? [i + 1] : []));
  return { dynamic: new Set(dynamic), hasMore: types.some((type) => type !== DYNAMIC) };
}

// The errors that came with newer functions are #VALUE! in cells, and something richer beside them (MS-XLSX 2.3.6.1.3). The
// numbers go from a cell's `vm` to its metadata, to a value in the list of `values`, and to what `structures` calls its parts.
const ERRORS: Readonly<Record<string, ErrorCode>> = {
  4: '#NAME?', 8: '#SPILL!', 9: '#CONNECT!', 10: '#BLOCKED!', 11: '#UNKNOWN!', 12: '#FIELD!', 13: '#CALC!', 14: '#BUSY!', 17: '#BUSY!', 18: '#PYTHON!', 19: '#TIMEOUT!',
};

export interface RichParts {
  readonly metadata?: XmlElement | undefined;
  readonly values?: XmlElement | undefined;
  readonly structures?: XmlElement | undefined;
}
interface RichValue { readonly type: string; part(name: string): string | undefined }

// The values that are richer than what is in cells, by the `vm` of these.
function richValues({ metadata, values, structures }: RichParts): ReadonlyMap<number, RichValue> {
  const shapes = [...elements(structures, 'xlrd:s')].map((shape) => ({ type: attribute(shape, 't') ?? '', names: [...elements(shape, 'xlrd:k')].map((key) => attribute(key, 'n')) }));
  const rich = [...elements(values, 'xlrd:rv')].map((value): RichValue | undefined => {
    const shape = shapes[Number(attribute(value, 's'))], parts = [...elements(value, 'xlrd:v')];
    return shape && { type: shape.type, part: (name) => { const part = parts[shape.names.indexOf(name)]; return part && textContent(part); } };
  });
  const types = [...elements(child(metadata, 'x:metadataTypes'), 'x:metadataType')].map((type) => attribute(type, 'name'));
  const entries = [...elements([...elements(metadata, 'x:futureMetadata')].find((list) => attribute(list, 'name') === RICH), 'x:bk')]
    .map((block) => Number([...elements(child(block, 'x:extLst'), 'x:ext')].map((extension) => attribute(child(extension, 'xlrd:rvb'), 'i')).find((i) => i !== undefined) ?? -1));
  return new Map([...elements(child(metadata, 'x:valueMetadata'), 'x:bk')].flatMap((block, i) => {
    const record = [...elements(block, 'x:rc')].find(({ attributes: { t } }) => types[Number(t) - 1] === RICH), value = record && rich[entries[Number(record.attributes['v'])] ?? -1];
    return value ? [[i + 1, value] as const] : [];
  }));
}

const pick = <T, R>(map: ReadonlyMap<number, T>, get: (value: T) => R | undefined): ReadonlyMap<number, R> =>
  new Map([...map].flatMap(([key, value]) => { const found = get(value); return found === undefined ? [] : [[key, found] as const]; }));

export const readErrors = (parts: RichParts): ReadonlyMap<number, ErrorCode> =>
  pick(richValues(parts), ({ type, part }) => (type === '_error' ? entryOf(ERRORS, part('errorType') ?? '') : undefined));

// Pictures placed in cells, and those that IMAGE() found. Each is a number in a list of its own (MS-XLSX 2.3.6.1).
export interface PictureLists {
  placed(index: number): string | undefined; // the id of the media
  found(index: number): string | undefined;
}
export const readPictures = (parts: RichParts, { placed, found }: PictureLists): ReadonlyMap<number, CellPicture> =>
  pick(richValues(parts), ({ type, part }) => {
    const media = type === '_localImage' ? placed(Number(part('_rvRel:LocalImageIdentifier'))) : type === '_webimage' ? found(Number(part('WebImageIdentifier'))) : undefined;
    if (media === undefined) return undefined;
    const text = part('Text'), width = Number(part('ImageWidth')), height = Number(part('ImageHeight')), sizing = part('ImageSizing');
    const size = sizing === '1' ? 'fill' : sizing === '2' ? 'original' : sizing === '3' && width > 0 && height > 0 ? { width: width * PIXEL, height: height * PIXEL } : undefined;
    return { media, ...(text && { text }), ...(size && { size }) };
  });

const COPIED = { minSupportedVersion: 120000, copy: true, pasteAll: true, pasteValues: true, merge: true, splitFirst: true, rowColShift: true, clearFormats: true, clearComments: true, assign: true, coerce: true };

// The part with an entry for formulas that spill, and the number of that entry. `kept` is the part as the file had it.
export function withDynamic(kept: XmlElement | undefined): { readonly root: XmlElement; readonly index: number } {
  const [known] = readMetadata(kept).dynamic;
  if (kept && known !== undefined) return { root: kept, index: known };
  const type = xml('x:metadataType', { name: DYNAMIC, ...COPIED, cellMeta: true });
  const entries = xml('x:futureMetadata', { name: DYNAMIC, count: 1 }, xml('x:bk', null, xml('x:extLst', null, xml('x:ext', { uri: PROPERTIES }, xml('xda:dynamicArrayProperties', { fDynamic: true, fCollapsed: false })))));
  const types = [...elements(child(kept, 'x:metadataTypes')), type], cells = [...elements(child(kept, 'x:cellMetadata')), xml('x:bk', null, xml('x:rc', { t: types.length, v: 0 }))];
  const rest = (...names: string[]): XmlElement[] => [...elements(kept)].filter(({ name }) => names.includes(name));
  return {
    root: xml('x:metadata', null, xml('x:metadataTypes', { count: types.length }, types), rest('x:metadataStrings', 'x:mdxMetadata', 'x:futureMetadata'), entries,
      xml('x:cellMetadata', { count: cells.length }, cells), rest('x:valueMetadata', 'x:extLst')),
    index: cells.length,
  };
}

// ---- newer errors, in a file that has no rich values yet ----

export const RICH_PARTS = {
  values: { part: '/xl/richData/rdrichvalue.xml', type: 'application/vnd.ms-excel.rdrichvalue+xml', relationship: 'rdRichValue', uri: 'http://schemas.microsoft.com/office/2017/06/relationships/rdRichValue' },
  structures: { part: '/xl/richData/rdrichvaluestructure.xml', type: 'application/vnd.ms-excel.rdrichvaluestructure+xml', relationship: 'rdRichValueStructure', uri: 'http://schemas.microsoft.com/office/2017/06/relationships/rdRichValueStructure' },
} as const;
const RICH_ENTRY = '{3E2802C4-A4D2-4D8B-9148-E3BE6C30E623}';
const PARTS_OF = { error: ['errorType', 'subType'], spill: ['colOffset', 'errorType', 'rwOffset', 'subType'] } as const;

// `root` is the part without them, if there is one. The errors' cells have the number of theirs in the list as `vm`, from 1.
export function withErrors(root: XmlElement | undefined, errors: readonly ErrorCode[]): { readonly root: XmlElement; readonly values: XmlElement; readonly structures: XmlElement } {
  const types = [...elements(child(root, 'x:metadataTypes')), xml('x:metadataType', { name: RICH, ...COPIED })], rest = (name: string): XmlElement[] => [...elements(root)].filter((one) => one.name === name);
  const number = (error: ErrorCode): string => Object.entries(ERRORS).find(([, name]) => name === error)?.[0] ?? '0';
  return {
    root: xml('x:metadata', null, xml('x:metadataTypes', { count: types.length }, types), rest('x:futureMetadata'),
      xml('x:futureMetadata', { name: RICH, count: errors.length }, errors.map((_, i) => xml('x:bk', null, xml('x:extLst', null, xml('x:ext', { uri: RICH_ENTRY }, xml('xlrd:rvb', { i })))))),
      rest('x:cellMetadata'), xml('x:valueMetadata', { count: errors.length }, errors.map((_, i) => xml('x:bk', null, xml('x:rc', { t: types.length, v: i }))))),
    values: xml('xlrd:rvData', { count: errors.length }, errors.map((error) => {
      const isSpill = error === '#SPILL!';
      return xml('xlrd:rv', { s: isSpill ? 1 : 0 }, PARTS_OF[isSpill ? 'spill' : 'error'].map((part) => xml('xlrd:v', null, part === 'errorType' ? number(error) : part === 'subType' && isSpill ? '1' : '0')));
    })),
    structures: xml('xlrd:rvStructures', { count: 2 }, [PARTS_OF.error, PARTS_OF.spill].map((parts) => xml('xlrd:s', { t: '_error' }, parts.map((n) => xml('xlrd:k', { n, t: 'i' }))))),
  };
}
