// Puts back what was kept of the file: see ../kept.ts.
import type { KeptPart } from '../../../core/document/document.ts';
import { entryOf } from '../../../core/entries.ts';
import { readCfb, type CfbSource } from '../../../core/package/cfb.ts';
import type { Workbook } from '../../model.ts';
import { FORMAT, partName, STORAGES, type Group } from '../kept.ts';
import { STORAGE } from '../pivots/shapes.ts';
import type { RecordWriter } from '../../../core/ole/biff/records.ts';

const PROJECT = '_VBA_PROJECT_CUR';
export const MACROS = STORAGES[PROJECT];

export class Kept {
  readonly #parts: Readonly<Record<string, KeptPart>>;
  readonly #macros: Uint8Array | undefined;                    // of a file of a later version, which has them as a compound file

  constructor({ kept }: Workbook) {
    this.#parts = kept?.format === FORMAT ? kept.parts : {};
    this.#macros = kept && kept.format !== FORMAT ? Object.values(kept.parts).find(({ type }) => type === MACROS)?.data
      : undefined;
  }

  get(name: string): Uint8Array | undefined { return entryOf(this.#parts, name)?.data; }

  write({ out }: RecordWriter, group: Group, sheet?: string): void {
    const data = this.get(partName(group, sheet));
    if (data) out.bytes(data);
  }

  get hasMacros(): boolean { return this.#macros !== undefined; }

  // Without those of pivot tables, for these may have changed.
  get storages(): CfbSource['entries'] {
    const root: Branch = new Map();
    for (const [path, { data }] of Object.entries(this.#parts)) {
      const names = path.split('/'), last = names.pop()!;
      if (!Object.hasOwn(STORAGES, names[0] ?? last) || names[0] === STORAGE[8]) continue;
      let at = root;
      for (const name of names) {
        const inner = at.get(name);
        if (inner instanceof Map) at = inner;
        else at.set(name, (at = new Map()));
      }
      at.set(last, data);
    }
    const kept = entriesOf(root);
    return this.#macros ? [...kept, [PROJECT, readCfb(this.#macros)]] : kept;
  }
}

type Branch = Map<string, Branch | Uint8Array>;
const entriesOf = (branch: Branch): [string, CfbSource | Uint8Array][] =>
  [...branch].map(([name, inside]) => [name, inside instanceof Map ? { entries: entriesOf(inside) } : inside]);
