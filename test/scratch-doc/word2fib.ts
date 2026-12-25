import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LAB } from '../../tools/corpus/source.ts';
const data = readFileSync(join(LAB, 'corpus', process.argv[2]!));
const text = (from: number, count: number): string => data.subarray(from, from + count).toString('latin1').replace(/[^\x20-\x7e]/g, (c) => `<${c.charCodeAt(0).toString(16)}>`);
console.log('head', data.subarray(0, 0x58).toString('hex').replace(/(....)/g, '$1 '));
for (let i = 0; i < 48; i++) { const at = 0x58 + i * 6, fc = data.readUInt32LE(at), cb = data.readUInt16LE(at + 4); if (cb && fc + cb <= data.length) console.log(i, at.toString(16), fc, cb, text(fc, Math.min(cb, i === 0 || i === 1 || i === 15 ? 700 : 60))); }
