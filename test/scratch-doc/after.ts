import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { corpus } from '../../tools/documents.ts';
import { LAB } from '../../tools/corpus/source.ts';
import { open } from '../../src/word/doc/open.ts';
import { Drawings } from '../../src/word/doc/drawings.ts';
import { recordAt, records } from '../../src/core/ole/records.ts';
import { readShape } from '../../src/core/ole/art/index.ts';
const kinds: Record<string, number> = {}, first: Record<string, string> = {}, original = Drawings.prototype.inline;
let path = '', data = new Uint8Array();
Drawings.prototype.inline = function (at: number) {
  const result = original.call(this, at), drawing = result?.drawing as { type: string; image?: { media?: string } } | undefined;
  if (drawing?.type === 'picture' && !drawing.image?.media) {
    const view = new DataView(data.buffer, data.byteOffset), length = view.getUint32(at, true), header = view.getUint16(at + 4, true), mm = view.getUint16(at + 6, true);
    let content = data.subarray(at + header, at + length); if (mm === 0x66) content = content.subarray(1 + content[0]!);
    const container = recordAt(content, 0)!, shape = readShape(container), rest = content.subarray(8 + container.data.length);
    const key = `mm ${mm.toString(16)} pib ${typeof shape.props.pib === 'number' ? shape.props.pib : typeof shape.props.pib} pibName ${JSON.stringify(shape.props.pibName)?.slice(0, 20) && 'yes'} pibFlags ${shape.props.pibFlags} rest ${rest.length ? '' : 'nothing'} ${records(rest).map((r) => `${r.type.toString(16)}/${r.instance.toString(16)}${r.type === 0xf007 ? `[${r.data.length > 44 ? recordAt(r.data, 36 + r.data[33]!)?.type.toString(16) : 'empty'}]` : ''}`).join(' ')}`;
    kinds[key] = (kinds[key] ?? 0) + 1; first[key] ??= `${path} @${at}`;
  }
  return result;
};
const { read } = await import('../../src/word/doc/read.ts');
for (const { path: name, password, format } of await corpus()) {
  if (format !== 'doc' && format !== 'dot') continue;
  try { path = name; const file = readFileSync(join(LAB, 'corpus', name)), options = password === undefined ? {} : { password }; data = open(file, options).streams.data as Uint8Array<ArrayBuffer>; read(file, options); } catch { /* told by the other script */ }
}
for (const [key, n] of Object.entries(kinds).sort((a, b) => b[1] - a[1]).slice(0, 25)) console.log(n, key, '--', first[key]);
