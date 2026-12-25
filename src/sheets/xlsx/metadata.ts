// xl/metadata.xml says what is special about cells. Of that the model has formulas that spill; the rest (data types, pictures
// in cells, sets of OLAP cubes) is kept as it is, and cells keep the numbers of what is theirs.
import { attribute, child, elements, textContent, xml, type XmlElement } from '../../core/package/xml.ts';
import type { ErrorCode } from '../model.ts';
import { isYes } from './fields.ts';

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

export function readErrors(root: XmlElement | undefined, values: XmlElement | undefined, structures: XmlElement | undefined): ReadonlyMap<number, ErrorCode> {
  const shapes = [...elements(structures, 'xlrd:s')].map((shape) => (attribute(shape, 't') === '_error' ? [...elements(shape, 'xlrd:k')].findIndex((key) => attribute(key, 'n') === 'errorType') : -1));
  const errors = [...elements(values, 'xlrd:rv')].map((value) => { const at = shapes[Number(attribute(value, 's'))] ?? -1; return at < 0 ? undefined : ERRORS[textContent([...elements(value, 'xlrd:v')][at])]; });
  const types = [...elements(child(root, 'x:metadataTypes'), 'x:metadataType')].map((type) => attribute(type, 'name'));
  const rich = [...elements([...elements(root, 'x:futureMetadata')].find((list) => attribute(list, 'name') === RICH), 'x:bk')]
    .map((block) => Number([...elements(child(block, 'x:extLst'), 'x:ext')].map((extension) => attribute(child(extension, 'xlrd:rvb'), 'i')).find((i) => i !== undefined) ?? -1));
  return new Map([...elements(child(root, 'x:valueMetadata'), 'x:bk')].flatMap((block, i) => {
    const record = [...elements(block, 'x:rc')].find(({ attributes: { t } }) => types[Number(t) - 1] === RICH), error = record && errors[rich[Number(record.attributes['v'])] ?? -1];
    return error ? [[i + 1, error] as const] : [];
  }));
}

// The part with an entry for formulas that spill, and the number of that entry. `kept` is the part as the file had it.
export function withDynamic(kept: XmlElement | undefined): { readonly root: XmlElement; readonly index: number } {
  const [known] = readMetadata(kept).dynamic;
  if (kept && known !== undefined) return { root: kept, index: known };
  const type = xml('x:metadataType', {
    name: DYNAMIC, minSupportedVersion: 120000, copy: true, pasteAll: true, pasteValues: true, merge: true, splitFirst: true, rowColShift: true, clearFormats: true, clearComments: true, assign: true, coerce: true, cellMeta: true,
  });
  const entries = xml('x:futureMetadata', { name: DYNAMIC, count: 1 }, xml('x:bk', null, xml('x:extLst', null, xml('x:ext', { uri: PROPERTIES }, xml('xda:dynamicArrayProperties', { fDynamic: true, fCollapsed: false })))));
  const types = [...elements(child(kept, 'x:metadataTypes')), type], cells = [...elements(child(kept, 'x:cellMetadata')), xml('x:bk', null, xml('x:rc', { t: types.length, v: 0 }))];
  const rest = (...names: string[]): XmlElement[] => [...elements(kept)].filter(({ name }) => names.includes(name));
  return {
    root: xml('x:metadata', null, xml('x:metadataTypes', { count: types.length }, types), rest('x:metadataStrings', 'x:mdxMetadata', 'x:futureMetadata'), entries,
      xml('x:cellMetadata', { count: cells.length }, cells), rest('x:valueMetadata', 'x:extLst')),
    index: cells.length,
  };
}
