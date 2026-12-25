// How fast XML is read, on that of a large sheet or on given files, of archives on their largest part:
//   ./dev node tools/bench/xml.ts [file...]
import { decodeXml, parseXml, scanXml } from '../../src/core/package/xml.ts';
import { inputs } from './sheet.ts';
import { reference, time } from './time.ts';

console.log(`reference ${reference().toFixed(0)} ms`);
for (const [name, data] of inputs(60e6)) {
  console.log(name);
  const row = (what: string, work: () => unknown): void => {
    const ms = time(work);
    console.log(`  ${what.padEnd(8)} ${ms.toFixed(0).padStart(6)} ms ${(data.length / 1000 / ms).toFixed(0).padStart(5)} MB/s`);
  };
  const text = decodeXml(data);
  let count = 0;
  row('decode', () => decodeXml(data));
  row('scan', () => scanXml(text, { open(name, attributes) { if (attributes['r']) count++; if (name === 'x:c') count++; }, close() {}, text(text) { count += text.length; } }));
  if (data.length < 20e6) row('parse', () => parseXml(text));
}
