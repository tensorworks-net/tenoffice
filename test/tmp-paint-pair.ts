import { inflateSync } from 'node:zlib';
import { findDocuments, readDocument } from '../tools/documents.ts';
import { sample } from '../tools/compare/sample.ts';
const chunks = (b: Uint8Array): string[] => { const v = new DataView(b.buffer, b.byteOffset, b.length), out: string[] = []; for (let at = 8; at + 8 <= b.length; ) { const n = v.getUint32(at), t = String.fromCharCode(...b.subarray(at + 4, at + 8)); if (t === 'gAMA') out.push(`gAMA ${v.getUint32(at + 8)}`); else if (t === 'cHRM') out.push(`cHRM ${Array.from({ length: 8 }, (_, i) => v.getUint32(at + 8 + 4 * i)).join(',')}`); else if (t === 'sRGB') out.push(t); else if (t === 'iCCP') { const p = b.subarray(at + 8, at + 8 + n), z = p.indexOf(0) + 2; let what = '?'; try { const icc = inflateSync(p.subarray(z)); what = icc.subarray(16, 20).toString('latin1') + icc.length; } catch {} out.push(`iCCP ${String.fromCharCode(...p.subarray(0, z - 2))} ${what}`); } if (t === 'IDAT') break; at += 12 + n; } return out; };
const jpegProfile = (b: Uint8Array): string | undefined => { const at = Buffer.from(b.buffer, b.byteOffset, Math.min(b.length, 65536)).indexOf('ICC_PROFILE'); if (at < 0) return undefined; const icc = Buffer.from(b.subarray(at + 14, at + 14 + 4000)), d = icc.indexOf('desc', 132); const place = d > 0 ? icc.readUInt32BE(d + 4) : 0; return `${icc.subarray(16, 20).toString('latin1')} ${icc.subarray(place + 12, place + 40).toString('latin1').replace(/[^ -~]/g, '')}`; };
const count = new Map<string, number>(); let pngs = 0, jpegs = 0;
const documents = [...await findDocuments('hbcu_leadershipsummit_cooper_.pptx'), ...await sample('slides', 40, ['pptx', 'ppt']), ...await sample('word', 40, ['docx', 'doc'])];
for (const document of documents) {
  let opened; try { opened = await readDocument(document); } catch (e) { console.log(String(e).slice(0, 90)); continue; }
  for (const [name, media] of Object.entries((opened.document as any).document?.media ?? (opened.document as any).media ?? (opened as any).media ?? {}) as [string, any][]) {
    const data: Uint8Array = media.data, png = data[0] === 0x89 && data[1] === 0x50, jpg = data[0] === 0xff && data[1] === 0xd8;
    if (!png && !jpg) continue;
    if (png) pngs++; else jpegs++;
    const what = png ? chunks(data).filter((c) => !c.startsWith('cHRM') || document === documents[0]).join(' + ') : jpegProfile(data);
    if (what) count.set(`${png ? 'png' : 'jpeg'} ${what}`, (count.get(`${png ? 'png' : 'jpeg'} ${what}`) ?? 0) + 1);
    if (document === documents[0] && name) console.log(name, what);
  }
}
console.log(documents.length, { pngs, jpegs }); for (const [what, n] of [...count].sort((a, b) => b[1] - a[1]).slice(0, 30)) console.log(n, what);
