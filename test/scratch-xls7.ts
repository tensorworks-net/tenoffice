import { readFileSync } from 'node:fs';
import { Session } from 'node:inspector/promises';
import { xls } from '../src/sheets/xls/index.ts';
import { findDocuments } from '../tools/documents.ts';
const [found] = await findDocuments(process.argv[2]!), data = new Uint8Array(readFileSync(found!.path)), session = new Session();
session.connect();
await session.post('Profiler.enable'); await session.post('Profiler.start');
const start = process.cpuUsage().user;
await xls.read!(data);
console.log('cpu ms', (process.cpuUsage().user - start) / 1000);
const { profile } = await session.post('Profiler.stop'), self = new Map<string, number>(), step = (profile.endTime - profile.startTime) / profile.samples!.length / 1000;
const nodes = new Map(profile.nodes.map((node) => [node.id, node]));
for (const id of profile.samples!) { const { functionName, url, lineNumber } = nodes.get(id)!.callFrame, key = `${functionName} ${url.split('/').slice(-2).join('/')}:${lineNumber + 1}`; self.set(key, (self.get(key) ?? 0) + step); }
for (const [name, ms] of [...self].sort((a, b) => b[1] - a[1]).slice(0, 22)) console.log(ms.toFixed(0).padStart(7), name);
