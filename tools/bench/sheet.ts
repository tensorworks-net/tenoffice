import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { isZip, readZip } from '../../src/core/package/zip.ts';

// What to measure with: the files named on the command line, of archives the largest part, else a sheet of that size.
export function inputs(size: number): [name: string, data: Uint8Array][] {
  const files = process.argv.slice(2);
  if (!files.length) return [[`a sheet of ${size / 1e6} MB`, new TextEncoder().encode(sheetXml(size))]];
  return files.map((file) => {
    const data = new Uint8Array(readFileSync(file)), parts = isZip(data) ? [...readZip(data).values()].sort((a, b) => b.size - a.size) : [];
    const content = parts[0]?.read() ?? data;
    return [`${basename(file)}${parts[0] ? ` ${parts[0].name}` : ''}, ${(content.length / 1e6).toFixed(0)} MB`, content];
  });
}

// The XML of a worksheet much like the ones Excel writes, about as large as asked: numbers, dates, shared strings,
// formulas, some styles.
export function sheetXml(size: number): string {
  let state = 1;
  const next = (): number => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) | 0;
    return (Math.imul(state ^ (state >>> 13), 0x297a2d39) >>> 0) / 2 ** 32;
  };
  const out = ['<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetData>'];
  for (let row = 1, length = 0; length < size; row++) {
    const text = `<row r="${row}" spans="1:9" x14ac:dyDescent="0.25"><c r="A${row}" s="1"><v>${row}</v></c><c r="B${row}" s="2"><v>${41000 + Math.floor(next() * 3000)}</v></c>`
      + `<c r="C${row}" t="s"><v>${Math.floor(next() * 5000)}</v></c><c r="D${row}" t="s"><v>${Math.floor(next() * 40)}</v></c><c r="E${row}" s="3"><v>${(next() * 1e4).toFixed(2)}</v></c>`
      + `<c r="F${row}" s="3"><v>${next() * 100}</v></c><c r="G${row}" s="4"><f>E${row}*F${row}</f><v>${next() * 1e6}</v></c><c r="H${row}" s="4"/><c r="I${row}" t="str"><f>IF(A${row}&gt;5,"yes","no")</f><v>yes</v></c></row>`;
    out.push(text);
    length += text.length;
  }
  out.push('</sheetData></worksheet>');
  return out.join('');
}
