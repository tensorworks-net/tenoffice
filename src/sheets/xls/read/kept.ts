// Collects what is kept of a file: see ../kept.ts.
import type { KeptPart } from '../../../core/document/document.ts';
import { findStorage, readStream, type CfbStorage } from '../../../core/package/cfb.ts';
import { concat } from '../../../core/ole/records.ts';
import { IN_BOOK, IN_SHEET, keptRecords, MORE, partName, STORAGES, type Group } from '../kept.ts';
import { isBof, RECORD, type Records } from '../../../core/ole/biff/records.ts';

export class RecordKeeper {
  readonly #groups = new Map<Group, Uint8Array[]>();
  readonly #known: ReadonlyMap<number, Group>;
  #last: Group | undefined;

  constructor(place: 'sheet' | 'workbook') { this.#known = place === 'sheet' ? IN_SHEET : IN_BOOK; }

  // Takes the record if it is one of these. A custom view is made of records that mean something else outside of it.
  take(records: Records): boolean {
    const { type } = records, group = this.#known.get(type) ?? (MORE.has(type) ? this.#last : undefined);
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

  #keep(group: Group, { data, at, end }: Records): void {
    const kept = this.#groups.get(group) ?? [];
    kept.push(data.subarray(at - 4, end));
    this.#groups.set(group, kept);
  }

  get(group: Group): Uint8Array | undefined { const kept = this.#groups.get(group); return kept && concat(kept); }

  *parts(sheet?: string): Generator<[name: string, part: KeptPart]> {
    for (const [group, kept] of this.#groups) yield [partName(group, sheet), keptRecords(concat(kept))];
  }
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
