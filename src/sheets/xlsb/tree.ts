// Records as a tree of SpreadsheetML elements, and back. A `Shape` says which record is which element; some elements begin
// with one record and end with another, and have others inside. What no shape names is left out.
import { entryOf } from '../../core/entries.ts';
import type { Allowance } from '../../core/limits.ts';
import { elements, xml, type XmlElement, type XmlNode } from '../../core/package/xml.ts';
import type { Reader } from '../../core/ole/biff/bytes.ts';
import { add, childOf, type Book, type Building, type Field, type Frame, type Source } from './fields.ts';
import { RECORD, type Records, type RecordWriter } from './records.ts';

export interface Shape {
  readonly name: string;
  readonly record: number;
  readonly end?: number;                   // the record that ends it, if there may be others inside
  readonly fields: readonly Field[];
  readonly inside?: string;                // the parent, or the root, in which the record is this element
  readonly group?: string;                 // an element around all of them, which has no record
  readonly front?: number;                 // an empty record that stands in front of it
  readonly back?: number;                  // and one behind its end
  readonly first?: string;                 // the element that begins it, of which there is a record even where there is none
  readonly uri?: string;                   // of the extension it is in
  readonly version?: number;               // of the Excel that first had this extension
  readonly extra?: string;                 // the attribute it is written for, in front of the element's usual record
  readonly as?: (parent: Frame, reader: Reader) => string; // which of several elements it is
  readonly when?: (element: Source) => boolean; // whether it is written
  readonly only?: 'reading' | 'writing';   // for the other way there is another shape
  readonly isMore?: true;                  // no element: it says more of the one that it is in, whose name it has
}
type Options = Partial<Pick<Shape, 'inside' | 'group' | 'front' | 'back' | 'first' | 'uri' | 'version' | 'extra' | 'as' | 'when' | 'only'>>;

export const one = (record: number, name: string, fields: readonly Field[] = [], options: Options = {}): Shape => ({
  record, name, fields, ...options,
});
export const many = (record: number, end: number, name: string, fields: readonly Field[] = [], options: Options = {}): Shape =>
  ({ record, end, name, fields, ...options });
export const more = (record: number, end: number, name: string, fields: readonly Field[], options: Options = {}): Shape =>
  ({ record, end, name, fields, inside: name, isMore: true, ...options });

const VERSION = 0x0e00;                    // of Excel 2010, which first had extensions

export class Shapes {
  readonly #byRecord = new Map<number, Shape[]>();
  readonly #byName = new Map<string, Shape[]>();
  readonly #more = new Map<string, Shape[]>();
  readonly #groups = new Set<string>();
  readonly #versions = new Map<string, number>();
  readonly skipped: ReadonlyMap<number, number>;

  // `skipped`: records that begin something that is left out with all that is in it, and those that end it.
  constructor(shapes: readonly Shape[], skipped: readonly (readonly [number, number])[]) {
    const put = <K>(map: Map<K, Shape[]>, key: K, shape: Shape): void => { map.set(key, [...map.get(key) ?? [], shape]); };
    for (const shape of shapes) {
      if (shape.only !== 'writing') put(this.#byRecord, shape.record, shape);
      if (shape.only !== 'reading') put(shape.isMore ? this.#more : this.#byName, shape.name, shape);
      if (shape.group) this.#groups.add(shape.group);
      if (shape.uri !== undefined) this.#versions.set(shape.uri.toUpperCase(), shape.version ?? VERSION);
    }
    this.skipped = new Map(skipped);
  }

  ofRecord(record: number, parent: string | undefined, root: string | undefined): Shape | undefined {
    const all = this.#byRecord.get(record);
    return all && (all.find(({ inside }) => inside !== undefined && (inside === parent || inside === root))
      ?? all.find(({ inside }) => inside === undefined));
  }

  // One after the other are written.
  ofName(name: string, parent: string | undefined, root: string | undefined): readonly Shape[] {
    const all = this.#byName.get(name) ?? [];
    const own = all.filter(({ inside }) => inside !== undefined && (inside === parent || inside === root));
    return own.length ? own : all.filter(({ inside }) => inside === undefined);
  }

  moreOf(name: string): readonly Shape[] { return this.#more.get(name) ?? []; }
  isFirst(name: string, parent: string): boolean { return this.ofName(parent, undefined, undefined).some(({ first }) => first === name); }
  isGroup(name: string): boolean { return this.#groups.has(name); }
  versionOf(uri = ''): number { return this.#versions.get(uri.toUpperCase()) ?? VERSION; }
}

// Takes a record that is none of an element's, such as those of cells.
export type OwnRecords = (records: Records, frame: Frame | undefined) => boolean;

interface Open { readonly frame: Frame; readonly end: number | undefined }

// Reads the first element of the part. `damaged` is told of records that end too early.
export function readTree(
  records: Records, shapes: Shapes, book: Book, damaged: (record: number) => void, own?: OwnRecords, rootName?: string, room?: Allowance,
): XmlElement | undefined {
  const stack: Open[] = [];
  let root: Building | undefined;
  while (records.move()) {
    const { type } = records, top = stack.at(-1);
    if (own?.(records, top?.frame)) continue;
    const until = shapes.skipped.get(type);
    if (until !== undefined) {
      while (records.move() && records.type !== until);
      continue;
    }
    const shape = shapes.ofRecord(type, top?.frame.element.name, root?.name);
    if (!shape) {
      const at = stack.findLastIndex(({ end }) => end === type);
      if (at === 0) break;
      if (at > 0) stack.length = at;
      continue;
    }
    if (!shape.isMore && room?.take() === false) break;
    const element = top ? (shape.isMore ? top.frame.element : place(top.frame, shape, records.reader()))
      : { name: rootName ?? shape.name, attributes: {}, children: [] };
    const frame: Frame = shape.isMore && top ? top.frame : { element, parent: top?.frame, marks: new Map() };
    const reader = records.reader();
    root ??= element;
    try {
      for (const field of shape.fields) {
        if (!reader.left) break;           // older programs know fewer fields
        field.read(reader, frame, book);
      }
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      damaged(type);
    }
    if (shape.isMore) continue;
    if (top && !element.children.length && shapes.isFirst(shape.name, top.frame.element.name)) {
      top.frame.element.children.splice(top.frame.element.children.indexOf(element), 1);
      continue;
    }
    if (shape.end !== undefined || !top) stack.push({ frame, end: shape.end });
    // What older programs know of the same follows
    else if (shape.extra !== undefined
      && shapes.ofRecord(records.following, top.frame.element.name, root.name)?.name === shape.name) records.move();
  }
  return root;
}

function place(frame: Frame, { name: usual, group, uri, as }: Shape, reader: Reader): Building {
  const parent = frame.element, name = as?.(frame, reader) ?? usual;
  if (uri !== undefined) {
    const list = childOf(parent, 'x:extLst');
    const found = [...elements(list, 'x:ext')].find(({ attributes }) => attributes['uri']?.toUpperCase() === uri.toUpperCase());
    return childOf(found ? (found as Building) : add(list, 'x:ext', { uri }), name);
  }
  return add(group === undefined ? parent : childOf(parent, group), name);
}

export type OwnElements = (element: XmlElement, records: RecordWriter) => boolean;

export function writeTree(records: RecordWriter, root: XmlElement, shapes: Shapes, book: Book, own?: OwnElements): void {
  const write = (element: XmlElement, parent: Source | undefined): void => {
    if (own?.(element, records)) return;
    const { name, attributes, children } = element, found = shapes.ofName(name, parent?.element.name, root.name);
    const source: Source = { element, parent };
    if (!found.length) {
      if (shapes.isGroup(name)) inside(children, parent);
      else if (name === 'mc:AlternateContent') inside(inOldWords(element), parent);
      else if (/^x\d*:extLst$/.test(name)) for (const extension of elements(element, 'x:ext')) writeExtension(extension, parent);
      return;
    }
    for (const { record, end, front, back, first, fields, extra, when } of found) {
      if ((extra !== undefined && entryOf(attributes, extra) === undefined) || when?.(source) === false) continue;
      if (front !== undefined) records.record(front);
      records.record(record, (out) => { for (const field of fields) field.write(out, source, book); });
      if (end === undefined) continue;
      if (first && !elements(element, first).length) for (const { record, fields } of shapes.ofName(first, name, root.name)) records.record(record, (out) => { for (const field of fields) field.write(out, { element: xml(first), parent: source }, book); });
      for (const { record, end, fields, when } of shapes.moreOf(name)) {
        if (when?.(source) === false) continue;
        records.record(record, (out) => { for (const field of fields) field.write(out, source, book); });
        if (end !== undefined) records.record(end);
      }
      inside(children, source);
      if (end !== RECORD.FRTEnd) records.record(end);
      if (back !== undefined) records.record(back);
    }
  };
  const inside = (children: readonly XmlNode[], parent: Source | undefined): void => {
    for (const node of children) if (typeof node === 'object' && 'name' in node) write(node, parent);
  };
  const writeExtension = (extension: XmlElement, parent: Source | undefined): void => {
    const shapesOf = ({ name }: XmlElement): readonly Shape[] => shapes.ofName(name, parent?.element.name, root.name);
    const known = [...elements(extension)].filter((element) => shapesOf(element).length > 0);
    if (!known.length) return;
    records.record(RECORD.FRTBegin, (out) => out.u32(shapes.versionOf(extension.attributes['uri'])));
    for (const element of known) write(element, parent);
    records.record(RECORD.FRTEnd);
  };
  write(root, undefined);
}

// What stands for something newer: records have no other words for it.
function inOldWords(alternates: XmlElement): readonly XmlNode[] {
  const all = [...elements(alternates)];
  return (all.find(({ name, children }) => name === 'mc:Fallback' && children.length) ?? all[0])?.children ?? [];
}
