// How fast inflate and deflate are, next to the zlib in Node, on the XML of a large sheet or on given files.
//   ./dev node tools/bench/deflate.ts [file...]
import { readFileSync } from 'node:fs';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { deflate } from '../../src/core/package/deflate.ts';
import { inflate } from '../../src/core/package/inflate.ts';
import { sheetXml } from './sheet.ts';

function time(work: () => unknown, times = 7): number {
  const results = Array.from({ length: times }, () => {
    const start = performance.now();
    work();
    return performance.now() - start;
  });
  return Math.min(...results);
}

const files = process.argv.slice(2);
const inputs: [string, Uint8Array][] = files.length
  ? files.map((file) => [file, new Uint8Array(readFileSync(file))])
  : [['sheet, 40 MB', new TextEncoder().encode(sheetXml(40e6))]];

for (const [name, data] of inputs) {
  const packed = new Uint8Array(deflateRawSync(data, { level: 6 }));
  const speed = (ms: number) => `${(data.length / 1e3 / ms).toFixed(0)} MB/s`.padStart(10);
  console.log(name, data.length);
  const row = (what: string, ms: number, size = 0): void => {
    console.log(`  ${what.padEnd(18)} ${(data.length / 1e3 / ms).toFixed(0).padStart(5)} MB/s ${size || ''}`);
  };
  row('inflate', time(() => inflate(packed, data.length)));
  row('zlib', time(() => inflateRawSync(packed)));
  for (const effort of ['fast', 'normal'] as const) row(`deflate ${effort}`, time(() => deflate(data, effort), 3), deflate(data, effort).length);
  for (const level of [1, 6]) row(`zlib level ${level}`, time(() => deflateRawSync(data, { level }), 3), deflateRawSync(data, { level }).length);
}
