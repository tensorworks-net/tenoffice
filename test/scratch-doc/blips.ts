import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { corpus } from '../../tools/documents.ts';
import { LAB } from '../../tools/corpus/source.ts';
import { open } from '../../src/word/doc/open.ts';
import { read } from '../../src/word/doc/read.ts';
import { recordAt, records, findRecord } from '../../src/core/ole/records.ts';
const totals: Record<string, number> = {};
const add = (key: string, n = 1): void => { totals[key] = (totals[key] ?? 0) + n; };
for (const { path, password, format } of await corpus()) {
  if (format !== 'doc' && format !== 'dot') continue;
  try {
    const data = readFileSync(join(LAB, 'corpus', path)), failed: string[] = [];
    const document = read(data, { ...(password !== undefined && { password }), onWarning: ({ message }) => { if (/icture|roup|shape/i.test(message)) failed.push(message); } });
    for (const { type } of Object.values(document.media)) add(type);
    if (!failed.length) continue;
    const { fib, streams } = open(data, password === undefined ? {} : { password }), [at, length] = fib.parts.get('drawings') ?? [0, 0];
    const group = recordAt(streams.table.subarray(at, at + length), 0), store = group && findRecord(records(group), 0xf001), entries = store ? records(store) : [];
    console.log(path, `main ${streams.main.length}`);
    for (const message of failed) {
      const index = Number(/Picture (\d+)/.exec(message)?.[1]), entry = entries[index - 1];
      if (!entry) { console.log('  ', message); continue; }
      const view = new DataView(entry.data.buffer, entry.data.byteOffset, entry.data.length), offset = entry.data.length >= 36 ? view.getUint32(28, true) : -1, there = offset >= 0 ? recordAt(streams.main, offset) : undefined;
      console.log('  ', message, `entry ${entry.type.toString(16)} length ${entry.data.length} blip type ${entry.data[0]}/${entry.data[1]} size ${view.getUint32(20, true)} refs ${view.getUint32(24, true)} offset ${offset.toString(16)}`, there ? `there ${there.type.toString(16)}/${there.instance.toString(16)} ${there.data.length}` : 'nothing there');
    }
  } catch { /* told by the other script */ }
}
console.log(totals);
