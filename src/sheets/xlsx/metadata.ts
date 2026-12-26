// xl/metadata.xml says what is special about cells. Of that the model has formulas that spill, newer errors and pictures in
// cells (rich-values.ts); the rest (data types, sets of OLAP cubes) is kept as it is, and cells keep the numbers of theirs.
import { attribute, child, elements, xml, type XmlElement } from '../../core/package/xml.ts';
import { isYes } from './fields.ts';

const DYNAMIC = 'XLDAPR', PROPERTIES = '{bdbb8cdc-fa1e-496e-a857-3c3f30c029c3}';

export interface Metadata {
  readonly dynamic: ReadonlySet<number>;   // the entries for cells, from 1, that say a formula spills
  readonly hasMore: boolean;
}

export function readMetadata(root: XmlElement | undefined): Metadata {
  const types = [...elements(child(root, 'x:metadataTypes'), 'x:metadataType')].map((type) => attribute(type, 'name'));
  const future = [
    ...elements(
      [...elements(root, 'x:futureMetadata')].find((list) => attribute(list, 'name') === DYNAMIC),
      'x:bk',
    ),
  ];
  const spills = future.map((block) =>
    [...elements(child(block, 'x:extLst'), 'x:ext')].some((extension) =>
      isYes(attribute(child(extension, 'xda:dynamicArrayProperties'), 'fDynamic')),
    ),
  );
  const dynamic = [...elements(child(root, 'x:cellMetadata'), 'x:bk')].flatMap((block, i) =>
    [...elements(block, 'x:rc')].some(({ attributes: { t, v } }) => types[Number(t) - 1] === DYNAMIC && spills[Number(v)])
      ? [i + 1]
      : [],
  );
  return { dynamic: new Set(dynamic), hasMore: types.some((type) => type !== DYNAMIC) };
}

export const COPIED = {
  minSupportedVersion: 120000, copy: true, pasteAll: true, pasteValues: true, merge: true, splitFirst: true, rowColShift: true,
  clearFormats: true, clearComments: true, assign: true, coerce: true,
};

// The part with an entry for formulas that spill, and the number of that entry. `kept` is the part as the file had it.
export function withDynamic(kept: XmlElement | undefined): { readonly root: XmlElement; readonly index: number } {
  const [known] = readMetadata(kept).dynamic;
  if (kept && known !== undefined) return { root: kept, index: known };
  const type = xml('x:metadataType', { name: DYNAMIC, ...COPIED, cellMeta: true });
  const entries = xml(
    'x:futureMetadata',
    { name: DYNAMIC, count: 1 },
    xml(
      'x:bk', null,
      xml(
        'x:extLst', null,
        xml('x:ext', { uri: PROPERTIES }, xml('xda:dynamicArrayProperties', { fDynamic: true, fCollapsed: false })),
      ),
    ),
  );
  const types = [...elements(child(kept, 'x:metadataTypes')), type],
    cells = [...elements(child(kept, 'x:cellMetadata')), xml('x:bk', null, xml('x:rc', { t: types.length, v: 0 }))];
  const rest = (...names: string[]): XmlElement[] => [...elements(kept)].filter(({ name }) => names.includes(name));
  return {
    root: xml(
      'x:metadata', null,
      xml('x:metadataTypes', { count: types.length }, types),
      rest('x:metadataStrings', 'x:mdxMetadata', 'x:futureMetadata'),
      entries,
      xml('x:cellMetadata', { count: cells.length }, cells),
      rest('x:valueMetadata', 'x:extLst'),
    ),
    index: cells.length,
  };
}
