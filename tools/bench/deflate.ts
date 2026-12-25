// How fast inflate and deflate are, next to the zlib in Node, on the XML of a large sheet or on given files, of
// archives on their largest part:  ./dev node tools/bench/deflate.ts [file...]
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { deflate } from '../../src/core/package/deflate.ts';
import { inflate } from '../../src/core/package/inflate.ts';
import { inputs } from './sheet.ts';
import { reference, time } from './time.ts';

console.log(`reference ${reference().toFixed(0)} ms`);
for (const [name, data] of inputs(40e6)) {
  const packed = new Uint8Array(deflateRawSync(data, { level: 6 }));
  console.log(name);
  const row = (what: string, ms: number, size = 0): void => {
    console.log(`  ${what.padEnd(18)} ${(data.length / 1e3 / ms).toFixed(0).padStart(5)} MB/s ${size || ''}`);
  };
  row('inflate', time(() => inflate(packed, data.length)));
  row('zlib', time(() => inflateRawSync(packed)));
  for (const effort of ['fast', 'normal'] as const) row(`deflate ${effort}`, time(() => deflate(data, effort), 3), deflate(data, effort).length);
  for (const level of [1, 6]) row(`zlib level ${level}`, time(() => deflateRawSync(data, { level }), 3), deflateRawSync(data, { level }).length);
}
