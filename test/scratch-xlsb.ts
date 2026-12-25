// survey: record numbers per part type
import { readFileSync } from 'node:fs';
import { Package } from '../src/core/package/opc.ts';
import { corpus } from '../tools/documents.ts';
const files = new Map<string, Set<string>>(), total = new Map<string, number>(), types = new Map<string, number>();
for (const { path } of (await corpus()).filter((one) => /\.xlsb$/i.test(one.path))) {
  let file: Package;
  try { file = Package.read(new Uint8Array(readFileSync(process.env.HOME + '/tenoffice/corpus/' + path))); } catch (error) { console.log(path.split('/').slice(-2).join('/'), String(error).slice(0, 90)); continue; }
  for (const part of file.names) {
    const type = file.type(part).replace(/^application\/(vnd\.)?/, '');
    types.set(type, (types.get(type) ?? 0) + 1);
    if (!part.endsWith('.bin') || !/excel|sheet/.test(type) || /printer/i.test(type)) continue;
    const data = file.data(part)!;
    let at = 0;
    while (at < data.length) {
      let number = data[at++]!;
      if (number & 0x80) number = (number & 0x7f) | ((data[at++]! & 0x7f) << 7);
      let size = 0;
      for (let shift = 0; shift < 28; shift += 7) { const byte = data[at++]!; size |= (byte & 0x7f) << shift; if (!(byte & 0x80)) break; }
      at += size;
      const key = `${type.replace(/ms-excel\./, '')} ${number}`;
      total.set(key, (total.get(key) ?? 0) + 1);
      let set = files.get(key); if (!set) files.set(key, set = new Set()); set.add(path);
    }
  }
}
const names = JSON.parse(readFileSync("/home/tw/tenoffice/tmp/xls/brt.json", "utf8")) as Record<string, [string, string]>;
console.log([...types].sort().map(([a, b]) => `${b} ${a}`).join('\n'));
for (const [key, set] of [...files].sort((a, b) => a[0].localeCompare(b[0], 'en', { numeric: true }))) { const [type, number] = key.split(" ") as [string, string]; console.log(type, number, names[number]?.join(" ") ?? "?", set.size, total.get(key)); };
