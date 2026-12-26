// Values that are richer than what is in cells: errors that came later than the format, and pictures. A cell has a number for
// its own (`vm`), which leads by way of xl/metadata.xml to the parts in xl/richData (MS-XLSX 2.3.6.1).
import { entryOf } from '../../core/entries.ts';
import { attribute, child, elements, textContent, xml, type XmlElement } from '../../core/package/xml.ts';
import type { CellPicture, ErrorCode } from '../model.ts';
import { COPIED } from './metadata.ts';

const PIXEL = 0.75;                        // in points
const RICH = 'XLRICHVALUE';

// ---- reading ----

// The errors that came with newer functions are #VALUE! in cells, and something richer beside them (MS-XLSX 2.3.6.1.3). The
// numbers go from a cell's `vm` to its metadata, to a value in the list of `values`, and to what `structures` calls its parts.
const ERRORS: Readonly<Record<string, ErrorCode>> = {
  4: '#NAME?', 8: '#SPILL!', 9: '#CONNECT!', 10: '#BLOCKED!', 11: '#UNKNOWN!', 12: '#FIELD!', 13: '#CALC!', 14: '#BUSY!',
  17: '#BUSY!', 18: '#PYTHON!', 19: '#TIMEOUT!',
};

export interface RichParts {
  readonly metadata?: XmlElement | undefined;
  readonly values?: XmlElement | undefined;
  readonly structures?: XmlElement | undefined;
}
interface RichValue { readonly type: string; part(name: string): string | undefined }

// The values that are richer than what is in cells, by the `vm` of these.
function richValues({ metadata, values, structures }: RichParts): ReadonlyMap<number, RichValue> {
  const shapes = [...elements(structures, 'xlrd:s')].map((shape) => ({
    type: attribute(shape, 't') ?? '',
    names: [...elements(shape, 'xlrd:k')].map((key) => attribute(key, 'n')),
  }));
  const rich = [...elements(values, 'xlrd:rv')].map((value): RichValue | undefined => {
    const shape = shapes[Number(attribute(value, 's'))], parts = [...elements(value, 'xlrd:v')];
    return (
      shape && {
        type: shape.type,
        part: (name) => {
          const part = parts[shape.names.indexOf(name)];
          return part && textContent(part);
        },
      }
    );
  });
  const types = [...elements(child(metadata, 'x:metadataTypes'), 'x:metadataType')].map((type) => attribute(type, 'name'));
  const entries = [
    ...elements(
      [...elements(metadata, 'x:futureMetadata')].find((list) => attribute(list, 'name') === RICH),
      'x:bk',
    ),
  ].map((block) =>
    Number(
      [...elements(child(block, 'x:extLst'), 'x:ext')]
        .map((extension) => attribute(child(extension, 'xlrd:rvb'), 'i'))
        .find((i) => i !== undefined) ?? -1,
    ),
  );
  return new Map([...elements(child(metadata, 'x:valueMetadata'), 'x:bk')].flatMap((block, i) => {
    const record = [...elements(block, 'x:rc')].find(({ attributes: { t } }) => types[Number(t) - 1] === RICH),
      value = record && rich[entries[Number(record.attributes['v'])] ?? -1];
    return value ? [[i + 1, value] as const] : [];
  }));
}

const pick = <T, R>(map: ReadonlyMap<number, T>, get: (value: T) => R | undefined): ReadonlyMap<number, R> =>
  new Map(
    [...map].flatMap(([key, value]) => {
      const found = get(value);
      return found === undefined ? [] : [[key, found] as const];
    }),
  );

export const readErrors = (parts: RichParts): ReadonlyMap<number, ErrorCode> =>
  pick(richValues(parts), ({ type, part }) => (type === '_error' ? entryOf(ERRORS, part('errorType') ?? '') : undefined));

// Pictures placed in cells, and those that IMAGE() found. Each is a number in a list of its own (MS-XLSX 2.3.6.1).
export interface PictureLists {
  placed(index: number): string | undefined; // the id of the media
  found(index: number): string | undefined;
}
export const readPictures = (parts: RichParts, { placed, found }: PictureLists): ReadonlyMap<number, CellPicture> =>
  pick(richValues(parts), ({ type, part }) => {
    const media =
      type === '_localImage'
        ? placed(Number(part('_rvRel:LocalImageIdentifier')))
        : type === '_webimage'
          ? found(Number(part('WebImageIdentifier')))
          : undefined;
    if (media === undefined) return undefined;
    const text = part('Text'),
      width = Number(part('ImageWidth')),
      height = Number(part('ImageHeight')),
      sizing = part('ImageSizing');
    const size =
      sizing === '1'
        ? 'fill'
        : sizing === '2'
          ? 'original'
          : sizing === '3' && width > 0 && height > 0
            ? { width: width * PIXEL, height: height * PIXEL }
            : undefined;
    return { media, ...(text && { text }), ...(size && { size }) };
  });

// ---- writing ----

const RELATIONSHIPS = 'http://schemas.microsoft.com/office/2017/06/relationships/', TYPE = 'application/vnd.ms-excel.';
export const RICH_PARTS = {
  values: {
    part: '/xl/richData/rdrichvalue.xml',
    type: `${TYPE}rdrichvalue+xml`,
    relationship: 'rdRichValue',
    uri: `${RELATIONSHIPS}rdRichValue`,
    prefix: 'xlrd',
  },
  structures: {
    part: '/xl/richData/rdrichvaluestructure.xml',
    type: `${TYPE}rdrichvaluestructure+xml`,
    relationship: 'rdRichValueStructure',
    uri: `${RELATIONSHIPS}rdRichValueStructure`,
    prefix: 'xlrd',
  },
  pictures: {
    part: '/xl/richData/richValueRel.xml',
    type: `${TYPE}richvaluerel+xml`,
    relationship: 'richValueRel', uri: 'http://schemas.microsoft.com/office/2022/10/relationships/richValueRel',
    prefix: 'xlrvrel',
  },
} as const;
const ENTRY = '{3e2802c4-a4d2-4d8b-9148-e3be6c30e623}', PLACED = 5; // how a picture got into its cell: by hand

export interface RichPartsWritten {
  readonly metadata: XmlElement;
  readonly values: XmlElement;
  readonly structures: XmlElement;
  readonly pictures?: XmlElement;
}

// Finds the numbers of cells, among what the file had and what is new.
export class RichValues {
  readonly #kept: RichParts & { readonly pictures?: XmlElement | undefined };
  readonly #partOf: (media: string) => string | undefined;
  readonly #count: number; // of the numbers that the file had
  readonly #known = new Map<number, string>();
  readonly #numbers = new Map<string, number>();
  readonly #added: ({ readonly error: ErrorCode } | { readonly part: string; readonly text: string | undefined })[] = [];

  // `placed` and `found` give the parts of the pictures that the file had, and `partOf` that of any medium.
  constructor(
    kept: RichParts & { readonly pictures?: XmlElement | undefined },
    lists: PictureLists,
    partOf: (media: string) => string | undefined,
  ) {
    this.#kept = kept;
    this.#partOf = partOf;
    this.#count = [...elements(child(kept.metadata, 'x:valueMetadata'), 'x:bk')].length;
    const known = [...readErrors(kept)].map(([number, error]) => [number, keyOf(error)] as const);
    for (const [number, key] of [
      ...known,
      ...[...readPictures(kept, lists)].map(([number, picture]) => [number, keyOf(picture)] as const),
    ]) {
      this.#known.set(number, key);
      if (!this.#numbers.has(key)) this.#numbers.set(key, number);
    }
  }

  // `mark` is the number that the cell had in its file: it stays if it stands for the same, or for something else than errors
  // and pictures. IMAGE() finds its picture again, so a new one is only written for a cell without a formula.
  index(value: ErrorCode | CellPicture | undefined, mark: number | undefined, hasFormula: boolean): number | undefined {
    const isPicture = typeof value === 'object',
      part = isPicture ? this.#partOf(value.media) : undefined;
    const key = isPicture ? part && keyOf({ ...value, media: part }) : value && keyOf(value),
      was = mark === undefined ? undefined : this.#known.get(mark);
    if (mark !== undefined && mark <= this.#count && (was === undefined ? !isPicture : was === key)) return mark;
    if (!value || !key) return undefined;
    const known = this.#numbers.get(key);
    if (known !== undefined || (isPicture && hasFormula)) return known;
    const number = this.#count + this.#added.push(isPicture ? { part: part!, text: value.text } : { error: value });
    this.#numbers.set(key, number);
    return number;
  }

  // The parts with what is new, if anything is. `metadata` is that part as it is by now; `relate` gives the id for a picture.
  write(metadata: XmlElement | undefined, relate: (part: string) => string): RichPartsWritten | undefined {
    if (!this.#added.length) return undefined;
    const values = [...elements(this.#kept.values)],
      structures = [...elements(this.#kept.structures)],
      pictures = [...elements(this.#kept.pictures)],
      first = values.length;
    const structure = (type: string, names: readonly (readonly [name: string, kind: string])[]): number => {
      const made = xml(
        'xlrd:s',
        { t: type },
        names.map(([n, t]) => xml('xlrd:k', { n, t })),
      );
      const at = structures.findIndex((one) => attribute(one, 't') === type && sameNames(one, names));
      return at < 0 ? structures.push(made) - 1 : at;
    };
    for (const one of this.#added) {
      let parts: readonly (readonly [name: string, kind: string, value: string | number])[],
        type = '_error';
      if ('error' in one)
        parts =
          one.error === '#SPILL!'
            ? [
                ['colOffset', 'i', 0],
                ['errorType', 'i', 8],
                ['rwOffset', 'i', 0],
                ['subType', 'i', 1],
              ]
            : [
                ['errorType', 'i', errorNumber(one.error)],
                ['subType', 'i', 0],
              ];
      else {
        type = '_localImage';
        parts = [
          ['_rvRel:LocalImageIdentifier', 'i', pictures.push(xml('xlrvrel:rel', { 'r:id': relate(one.part) })) - 1],
          ['CalcOrigin', 'i', PLACED],
          ...(one.text === undefined ? [] : [['Text', 's', one.text] as const]),
        ];
      }
      values.push(
        xml(
          'xlrd:rv',
          {
            s: structure(
              type,
              parts.map(([name, kind]) => [name, kind]),
            ),
          },
          parts.map(([, , value]) => xml('xlrd:v', null, String(value))),
        ),
      );
    }
    return {
      metadata: this.#metadata(metadata, first),
      values: xml('xlrd:rvData', { count: values.length }, values),
      structures: xml('xlrd:rvStructures', { count: structures.length }, structures),
      ...(pictures.length && { pictures: xml('xlrvrel:richValueRels', null, pictures) }),
    };
  }

  #metadata(root: XmlElement | undefined, first: number): XmlElement {
    const types = [...elements(child(root, 'x:metadataTypes'))],
      known = types.findIndex((type) => attribute(type, 'name') === RICH);
    const type = known < 0 ? types.push(xml('x:metadataType', { name: RICH, ...COPIED })) : known + 1;
    const lists = [...elements(root, 'x:futureMetadata')],
      entries = [...elements(lists.find((list) => attribute(list, 'name') === RICH))],
      before = entries.length;
    entries.push(
      ...this.#added.map((_, i) =>
        xml('x:bk', null, xml('x:extLst', null, xml('x:ext', { uri: ENTRY }, xml('xlrd:rvb', { i: first + i })))),
      ),
    );
    const cells = [
      ...elements(child(root, 'x:valueMetadata')),
      ...this.#added.map((_, i) => xml('x:bk', null, xml('x:rc', { t: type, v: before + i }))),
    ];
    const rest = (...names: string[]): XmlElement[] => [...elements(root)].filter(({ name }) => names.includes(name));
    return xml(
      'x:metadata', null,
      xml('x:metadataTypes', { count: types.length }, types),
      rest('x:metadataStrings', 'x:mdxMetadata'),
      lists.filter((list) => attribute(list, 'name') !== RICH),
      xml('x:futureMetadata', { name: RICH, count: entries.length }, entries),
      rest('x:cellMetadata'),
      xml('x:valueMetadata', { count: cells.length }, cells),
      rest('x:extLst'),
    );
  }
}

const keyOf = (value: ErrorCode | CellPicture): string =>
  typeof value === 'object' ? JSON.stringify([value.media, value.text, value.size]) : value;
const errorNumber = (error: ErrorCode): string => Object.entries(ERRORS).find(([, name]) => name === error)?.[0] ?? '0';
function sameNames(structure: XmlElement, names: readonly (readonly [name: string, kind: string])[]): boolean {
  const own = [...elements(structure, 'xlrd:k')];
  return (
    own.length === names.length &&
    own.every((key, i) => attribute(key, 'n') === names[i]![0] && (attribute(key, 't') ?? 'd') === names[i]![1])
  );
}
