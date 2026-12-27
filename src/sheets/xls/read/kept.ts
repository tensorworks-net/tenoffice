// Collects what is kept of a file: see ../kept.ts.
import type { KeptPart } from '../../../core/document/document.ts';
import { findStorage, readStream, type CfbStorage } from '../../../core/package/cfb.ts';
import { concat } from '../../../core/ole/records.ts';
import { IN_BOOK, IN_SHEET, keptRecords, MORE, partName, Qsir, STORAGES, type Group } from '../kept.ts';
import { isBof, RECORD, type Records } from '../../../core/ole/biff/records.ts';

export class RecordKeeper {
  readonly #groups = new Map<Group, Uint8Array[]>();
  readonly #known: ReadonlyMap<number, Group>;
  #last: Group | undefined;

  constructor(place: 'sheet' | 'workbook') { this.#known = place === 'sheet' ? IN_SHEET : IN_BOOK; }

  // Takes the record if it is one of these. A custom view is made of records that mean something else outside of it.
  take(records: Records): boolean {
    const { type } = records, group = this.#groupOf(records);
    this.#last = group;
    if (!group) return false;
    this.#keep(group, records);
    if (type !== RECORD.UserSViewBegin) return true;
    while (records.following !== RECORD.EOF && !isBof(records.following) && records.move()) {
      this.#keep(group, records);
      if (records.type === RECORD.UserSViewEnd) break;
    }
    return true;
  }

  // Excel also writes the extensions of a query or pivot at the end of the sheet, after the window,
  // code name or phonetic settings. QsiSXTag says which with fSx, SXAddl with its class (SXCQsi).
  #groupOf({ type, at, end, view }: Records): Group | undefined {
    if (at + 6 <= end && this.#known === IN_SHEET) {
      if (type === RECORD.QsiSXTag) {
        const group = view.getUint16(at + 4, true) === 1 ? 'pivots' : 'queries';
        return this.#groups.has(group) ? group : undefined;
      }
      if (type === RECORD.SXAddl && view.getUint8(at + 4) === 5 && this.#groups.has('queries')) return 'queries';
    }
    return this.#known.get(type) ?? (MORE.has(type) ? this.#last : undefined);
  }

  #keep(group: Group, { data, at, end }: Records): void {
    const kept = this.#groups.get(group) ?? [];
    kept.push(data.subarray(at - 4, end));
    this.#groups.set(group, kept);
  }

  get(group: Group): Uint8Array | undefined {
    const kept = this.#groups.get(group);
    return kept && concat(group === 'queries' ? orderedQueries(kept) : kept);
  }

  *parts(sheet?: string): Generator<[name: string, part: KeptPart]> {
    for (const group of this.#groups.keys()) yield [partName(group, sheet), keptRecords(this.get(group)!)];
  }
}

// QUERYTABLE ends with Qsir and its fields. Put late SXAddl records before them, keeping continuations together.
function orderedQueries(records: readonly Uint8Array[]): Uint8Array[] {
  const result: Uint8Array[] = [];
  let fields: Uint8Array[] = [], inFields = false;
  for (const record of records) {
    const type = record[0]! | (record[1]! << 8);
    if (type === RECORD.Qsi && fields.length) { result.push(concat(fields)); fields = []; }
    if (type === Qsir) inFields = true;
    if (type === RECORD.Qsi || type === RECORD.SXAddl) inFields = false;
    (inFields ? fields : result).push(record);
  }
  if (fields.length) result.push(concat(fields));
  return result;
}

export function* keptStreams(root: CfbStorage | undefined): Generator<[path: string, part: KeptPart]> {
  if (!root) return;
  for (const [name, type] of Object.entries(STORAGES)) {
    const storage = findStorage(root, name), alone = readStream(root, name);
    if (alone) yield [name, { type, data: alone }];
    if (storage) for (const [path, data] of streamsOf(storage, name)) yield [path, { type, data }];
  }
}

function* streamsOf({ entries }: CfbStorage, path: string): Generator<[path: string, data: Uint8Array]> {
  for (const [name, entry] of entries) {
    if ('read' in entry) yield [`${path}/${name}`, entry.read()];
    else yield* streamsOf(entry, `${path}/${name}`);
  }
}
