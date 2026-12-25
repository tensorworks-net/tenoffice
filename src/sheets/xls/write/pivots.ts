// Pivot tables and the data they are of. What nobody has changed since the file was read is put back as it was, for it may
// say more than the model does, as how to ask a database for the data. Everything else is made anew.
import { equal } from '../../../core/equal.ts';
import { child, elements, type XmlElement } from '../../../core/package/xml.ts';
import { RECORD, Records, RecordWriter } from '../../../core/ole/biff/records.ts';
import { UNICODE } from '../../../core/ole/biff/text.ts';
import type { PivotCache, Sheet, Workbook } from '../../model.ts';
import { builtinCode } from '../../number/builtin.ts';
import { parseRange } from '../../refs.ts';
import { restoreCodes } from '../../xlsx/codes.ts';
import { parseExtra } from '../../xlsx/extra.ts';
import { completed, writePivotCache, type WrittenCache } from '../../xlsx/pivot-cache-write.ts';
import { writePivotTable } from '../../xlsx/pivot-write.ts';
import { partName, renumberFormats, splitFormats } from '../kept.ts';
import { isOfCells, writeData, writeSource } from '../pivots/cache-write.ts';
import { readPivotCaches, readPivotTables } from '../pivots/index.ts';
import { STORAGE, streamName } from '../pivots/shapes.ts';
import { writeTable } from '../pivots/table-write.ts';
import type { Context } from '../read/context.ts';
import type { Kept } from './kept.ts';
import type { LinkTable } from './links.ts';
import type { Losses } from './losses.ts';
import { LAST_COLUMN, LAST_ROW } from './ranges.ts';
import type { StyleTable } from './styles.ts';

export type PivotStreams = readonly (readonly [name: string, data: Uint8Array])[];
interface Target { readonly kept: Kept; readonly styles: StyleTable; readonly links: LinkTable; readonly losses: Losses }

const CONTEXT: Context = { biff: 8, text: UNICODE, warn() {} };
const streamPath = (number: number): string => `${STORAGE[8]}/${streamName(number)}`;

// One that can be written: with the records it had, or with its elements.
interface Cache {
  readonly key: string;
  readonly cache: PivotCache;
  readonly number: number;                 // of its stream
  readonly records?: Uint8Array;
  readonly written?: WrittenCache;
}

export class PivotWriter {
  readonly #workbook: Workbook;
  readonly #target: Target;
  readonly #caches: Cache[] = [];

  constructor(workbook: Workbook, target: Target) {
    this.#workbook = workbook;
    this.#target = target;
    const { pivotCaches = {}, calculation } = workbook, { kept } = target;
    const old = piecesOf(kept.get(partName('caches')) ?? new Uint8Array(0), RECORD.SXStreamID), taken = new Set<number>();
    const found = Object.entries(pivotCaches).map(([key, cache]) => {
      const records = old[Number(key)];
      if (!records) return { key, cache };
      const read = readPivotCaches(records, (number) => kept.get(streamPath(number)), CONTEXT, calculation.date1904 === true)['0'];
      if (!equal(read, cache)) return { key, cache };
      const number = numberOf(records);
      taken.add(number);
      return { key, cache, records, number };
    });
    let last = 0;
    for (const { number = 0, ...one } of found) {
      if (one.records) {
        this.#caches.push({ ...one, number });
        continue;
      }
      const cache = completed(one.cache, workbook), written = this.#elementsOf(cache);
      if (!written) continue;
      do last++; while (taken.has(last));
      this.#caches.push({ key: one.key, cache, written, number: last });
    }
  }

  readonly #idOf = (code: string): number => this.#target.styles.code(code);

  // What was kept, with the number formats as this file has them.
  #keptOf({ xml }: { readonly xml?: string }): XmlElement | undefined {
    const kept = parseExtra(xml);
    return kept && restoreCodes(kept, this.#idOf);
  }

  #elementsOf(cache: PivotCache): WrittenCache | undefined {
    const written = writePivotCache(cache, this.#workbook, this.#keptOf(cache), this.#idOf);
    return written && isOfCells(written.definition) && hasRoom(written.definition) ? written : undefined;
  }

  // The records for the workbook, and the streams with the data.
  writeCaches(): { readonly records: Uint8Array; readonly streams: PivotStreams } {
    const records = new RecordWriter(), { kept, links } = this.#target;
    const streams = this.#caches.flatMap(({ cache, number, records: old, written }): [string, Uint8Array][] => {
      if (!written) {
        records.out.bytes(old!);
        const data = kept.get(streamPath(number));
        return data ? [[streamName(number), data]] : [];
      }
      const { definition: root } = written;
      const rows = cache.records === undefined ? written.records : child(parseExtra(cache.records), 'x:pivotCacheRecords');
      writeSource(records, root, number);
      return [[streamName(number), writeData(root, rows, number, (text) => links.formula(text, 0, { as: 'V' }))]];
    });
    return { records: records.out.done, streams };
  }

  writeTables(records: RecordWriter, { id, pivots = [] }: Sheet): void {
    if (!pivots.length) return;
    const { kept, styles, losses } = this.#target, { differentials = [], pivotCaches: caches = {} } = this.#workbook;
    const { codes, data } = splitFormats(kept.get(partName('pivots', id)) ?? new Uint8Array(0));
    const old = piecesOf(data, RECORD.SxView).map((piece) => ({
      piece, table: readPivotTables(piece, {
        context: CONTEXT, caches, code: (id) => codes.get(id) ?? builtinCode(id),
        differential: (format) => differentials.findIndex((one) => equal(one, format)),
      })[0],
    }));
    for (const pivot of pivots) {
      const at = this.#caches.findIndex(({ key }) => key === pivot.cache), cache = this.#caches[at]?.cache;
      const same = old.find(({ table }) => equal(table, pivot)), range = parseRange(pivot.range);
      if (!cache || !range || range.bottom > LAST_ROW || range.right > LAST_COLUMN) losses.add('pivots');
      else if (same) records.out.bytes(renumberFormats(placed(same.piece, at), codes, this.#idOf));
      else {
        writeTable(writePivotTable(pivot, cache, { cacheId: at, kept: this.#keptOf(pivot), idOf: this.#idOf }), {
          records, cache: at, names: cache.fields.map(({ name }) => name),
          isCalculated: (field) => cache.fields[field]?.formula !== undefined,
          differential: (format) => differentials[format], color: styles.color,
        });
      }
    }
  }
}

const MOST_ITEMS = 32_500;
const hasRoom = (root: XmlElement): boolean =>
  elements(child(root, 'x:cacheFields')).every((field) => elements(child(field, 'x:sharedItems')).length <= MOST_ITEMS);

// ---- records as they were ----

// They are divided where this one comes.
function piecesOf(data: Uint8Array, first: number): Uint8Array[] {
  const records = new Records(data), starts: number[] = [];
  while (records.move()) if (records.type === first) starts.push(records.at - 4);
  return starts.map((start, i) => data.subarray(start, starts[i + 1]));
}

function numberOf(cache: Uint8Array): number {
  const records = new Records(cache);
  return records.move() ? records.reader().u16() : 0;
}

// Of a table: where its data is now. And its page fields have no buttons, for those were among the drawings.
const CACHE_AT = 14, BUTTON_AT = 4, PAGE_LENGTH = 6, NO_BUTTON = 0xffff;
function placed(table: Uint8Array, cache: number): Uint8Array {
  const data = table.slice(), records = new Records(data);
  while (records.move()) {
    const { type, at, end } = records;
    if (type === RECORD.SxView && at + CACHE_AT + 2 <= end) records.view.setUint16(at + CACHE_AT, cache, true);
    if (type === RECORD.SXPI) {
      for (let button = at + BUTTON_AT; button + 2 <= end; button += PAGE_LENGTH) records.view.setUint16(button, NO_BUTTON, true);
    }
  }
  return data;
}
