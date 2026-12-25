import { readFileSync } from 'node:fs';
import { read } from '../src/sheets/index.ts';
const book = await read(readFileSync(process.argv[2]!));
for (const [name, { type, relationships, data, ...rest }] of Object.entries(book.kept?.parts ?? {}) as [string, any][]) console.log(name, type, data?.length, JSON.stringify(rest).slice(0, 300), JSON.stringify(relationships)?.slice(0, 200));
