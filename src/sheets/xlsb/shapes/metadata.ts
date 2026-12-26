// The records of the part that says what is special about cells: formulas that spill, data types, sets of OLAP cubes.
import { elements } from '../../../core/package/xml.ts';
import { isYes } from '../../xlsx/fields.ts';
import {
  add, count, custom, flags, getAttribute, readNullable, readRgb, setAttribute, skip, text, u32, word, writeRgb, writeText,
  type Field, type Source,
} from '../fields.ts';
import { many, one, type Shape } from '../tree.ts';

const DYNAMIC_ARRAYS = '{bdbb8cdc-fa1e-496e-a857-3c3f30c029c3}', RICH_VALUES = '{3e2802c4-a4d2-4d8b-9148-e3be6c30e623}';

// Each entry says what of which types a cell has.
const ENTRY: Field = custom(
  (reader, { element }) => {
    for (let left = reader.u32(); left > 0; left--) add(element, 'x:rc', { t: String(reader.u32()), v: String(reader.u32()) });
  },
  (out, { element }) => {
    const all = [...elements(element, 'x:rc')];
    out.u32(all.length);
    for (const { attributes: { t = '1', v = '0' } } of all) out.u32(Number(t)).u32(Number(v));
  },
);
const isOfCells = ({ element }: Source): number => (element.name === 'x:cellMetadata' ? 1 : 0);
const KIND: Field = custom((reader) => { reader.skip(4); }, (out, from) => { out.u32(isOfCells(from)); });

const ORDERS = ['u', 'a', 'd', 'aa', 'ad', 'na', 'nd'], FUNCTIONS = [undefined, 'm', 'v', 's', 'c', 'r', 'p', 'k'];
const KPIS = [undefined, 'v', 'g', 's', 't', 'w', 'm'];

// How the server of the cube says that the value of a tuple looks: a number format by its number, in a text of the list, or
// as the currency of a language.
const FORMAT = 1, CURRENCY = 2, IN_TEXT = 4, BACK = 8, FRONT = 0x10, OTHERS = { i: 0x20, u: 0x40, b: 0x80, st: 0x100 };
const LOOK: Field = custom(
  (reader, to) => {
    const back = readRgb(reader), front = readRgb(reader), bits = reader.u16();
    if (bits & BACK) setAttribute(to, 'bc', back);
    if (bits & FRONT) setAttribute(to, 'fc', front);
    for (const [name, bit] of Object.entries(OTHERS)) if (bits & bit) setAttribute(to, name, '1');
    if (bits & FORMAT && bits & CURRENCY) setAttribute(to, 'ct', readNullable(reader) ?? '');
    else if (bits & FORMAT) setAttribute(to, bits & IN_TEXT ? 'si' : 'fi', String(reader.skip(4).u32()));
  },
  (out, from) => {
    const get = (name: string): string | undefined => getAttribute(from, name), number = get('si') ?? get('fi');
    const others = Object.entries(OTHERS).reduce((bits, [name, bit]) => bits | (isYes(get(name)) ? bit : 0), 0);
    writeRgb(writeRgb(out, get('bc')), get('fc'));
    out.u16((get('ct') ? FORMAT | CURRENCY : number ? FORMAT | (get('si') ? IN_TEXT : 0) : 0) | (get('bc') ? BACK : 0)
      | (get('fc') ? FRONT : 0) | others);
    if (get('ct')) writeText(out, get('ct')!);
    else if (number) out.u32(4).u32(Number(number));
  },
);

export const METADATA_SHAPES: readonly Shape[] = [
  many(332, 333, 'x:metadata'),
  many(334, 336, 'x:metadataTypes', [count('x:metadataType')]),
  one(335, 'x:metadataType', [
    flags(4, 'ghostRow', 'ghostCol', 'edit', 'delete', 'copy', 'pasteAll', 'pasteFormulas', 'pasteValues', 'pasteFormats',
      'pasteComments', 'pasteDataValidation', 'pasteBorders', 'pasteColWidths',
      'pasteNumberFormats', 'merge', 'splitFirst', 'splitAll', 'rowColShift', 'clearAll', 'clearFormats', 'clearContents',
      'clearComments', 'assign', 4, '!', 'coerce', 'adjust', 'cellMeta', '!'),
    u32('minSupportedVersion'), text('name'),
  ]),
  many(380, 381, 'x:metadataStrings', [count('x:s')]),
  one(59, 'x:s', [text('v')], { inside: 'x:metadataStrings' }),
  many(372, 373, 'x:mdxMetadata', [count('x:mdx')]),
  many(54, 55, 'x:mdx', [u32('n'), word('u32', 'f', FUNCTIONS)]),
  many(56, 57, 'x:t', [u32('c', { usual: 0 }), LOOK], { inside: 'x:mdx' }),
  many(374, 375, 'x:ms', [u32('ns'), word('u32', 'o', ORDERS, 'u'), u32('c', { usual: 0 })]),
  one(58, 'x:n', [u32('x'), flags(1, 's')]),
  many(376, 377, 'x:p', [u32('n'), u32('np')], { inside: 'x:mdx' }),
  many(378, 379, 'x:k', [u32('n'), word('u32', 'p', KPIS), u32('np')], { inside: 'x:mdx' }),
  many(339, 340, 'x:futureMetadata', [count('x:bk'), text('name')]),
  many(52, 53, 'x:bk', [], { inside: 'x:futureMetadata' }),
  // What they say is in the record that ends them. MS-XLSB has the index of a rich value in the first one, but Excel does not
  one(4097, 'xda:dynamicArrayProperties', [flags(2, 'fDynamic')], { front: 4096, uri: DYNAMIC_ARRAYS, version: 0x20002 }),
  one(5003, 'xlrd:rvb', [skip(4), u32('i')], { front: 5002, uri: RICH_VALUES, version: 0x20001 }),
  many(337, 338, 'x:cellMetadata', [count('x:bk'), KIND], {
    as: (_, reader) => (reader.skip(4).u32() ? 'x:cellMetadata' : 'x:valueMetadata'),
  }),
  many(337, 338, 'x:valueMetadata', [count('x:bk'), KIND], { only: 'writing' }),
  one(51, 'x:bk', [ENTRY], { inside: 'x:cellMetadata' }),
  one(51, 'x:bk', [ENTRY], { inside: 'x:valueMetadata' }),
];
