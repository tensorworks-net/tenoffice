// The rows of the data that pivot tables are of: a record with the places of values in the lists of their fields, and then
// one for each value of the other fields. In SpreadsheetML an x:r each, here as text, because there can be very many.
import { escapeAttribute, writeXml, type XmlNode } from '../../../core/package/xml.ts';
import type { Reader } from '../../../core/ole/biff/bytes.ts';
import type { Kinds } from './values.ts';

export interface Column {
  readonly isListed: boolean;              // rows have the places of its items instead of values
  readonly isWide: boolean;                // in two bytes
  readonly kinds: Kinds;
}

export class RowReader {
  readonly #columns: readonly Column[];
  readonly #free: readonly number[];       // those with values
  readonly #rows: XmlNode[] = [];
  #cells: string[] = [];
  #filled = 0;                             // of the free ones

  constructor(columns: readonly Column[]) {
    this.#columns = columns;
    this.#free = columns.flatMap(({ isListed }, i) => (isListed ? [] : [i]));
  }

  places(reader: Reader): void {
    this.#cells = this.#columns.map(({ isListed, isWide }) => (isListed ? `<x:x v="${isWide ? reader.u16() : reader.u8()}"/>` : ''));
    this.#filled = 0;
    this.#end();
  }

  value(name: string, value: string | undefined): void {
    const at = this.#free[this.#filled];
    if (at === undefined) return;
    this.#cells[at] = value === undefined ? `<${name}/>` : `<${name} v="${escapeAttribute(value)}"/>`;
    this.#columns[at]!.kinds.add(name, value);
    this.#filled++;
    this.#end();
  }

  #end(): void {
    if (this.#filled < this.#free.length) return;
    this.#rows.push({ raw: `<x:r>${this.#cells.join('')}</x:r>` });
    this.#cells = [];
    this.#filled = 0;
  }

  finish(): string | undefined {
    const { length } = this.#rows;
    const root = { name: 'x:pivotCacheRecords', attributes: { count: String(length) }, children: this.#rows };
    return length ? writeXml(root, { prefix: 'x' }) : undefined;
  }
}
