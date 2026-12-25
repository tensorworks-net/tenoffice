// Zip archives, the container of OOXML and OpenDocument files. Reading only looks at the directory; an entry is
// inflated when it is asked for, so opening a large file costs what is used of it.
import { inflateSync, zipSync, type Zippable } from 'fflate';

export interface ZipEntry {
  readonly name: string;
  readonly size: number;
  read(): Uint8Array;
}

export class ZipError extends Error {
  override name = 'ZipError';
}

const END = 0x06054b50, END64 = 0x06064b50, LOCATOR64 = 0x07064b50, CENTRAL = 0x02014b50, LOCAL = 0x04034b50;
const utf8 = new TextDecoder();

export const isZip = (data: Uint8Array): boolean =>
  data[0] === 0x50 && data[1] === 0x4b && (data[2] === 3 || data[2] === 5 || data[2] === 7);

// The entries by name, in the order of the archive's directory. A later entry replaces an earlier one of its name.
export function readZip(data: Uint8Array): Map<string, ZipEntry> {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let end = data.length - 22;
  const lowest = Math.max(0, end - 0xffff);
  while (end >= lowest && view.getUint32(end, true) !== END) end--;
  if (end < lowest || end < 0) return recover(data, view);

  let count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  if ((count === 0xffff || at === 0xffffffff) && end >= 20 && view.getUint32(end - 20, true) === LOCATOR64) {
    const end64 = Number(view.getBigUint64(end - 12, true));
    if (end64 + 56 <= data.length && view.getUint32(end64, true) === END64) {
      count = Number(view.getBigUint64(end64 + 32, true));
      at = Number(view.getBigUint64(end64 + 48, true));
    }
  }

  const entries = new Map<string, ZipEntry>();
  for (let i = 0; i < count; i++) {
    if (at + 46 > data.length || view.getUint32(at, true) !== CENTRAL) return entries.size ? entries : recover(data, view);
    const method = view.getUint16(at + 10, true);
    let packed = view.getUint32(at + 20, true);
    let size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    let offset = view.getUint32(at + 42, true);
    const name = utf8.decode(data.subarray(at + 46, at + 46 + nameLength)).replaceAll('\\', '/');

    // Zip64: the real values of whichever fields are saturated, in this order.
    for (let extra = at + 46 + nameLength, stop = extra + extraLength; extra + 4 <= stop; ) {
      const id = view.getUint16(extra, true), length = view.getUint16(extra + 2, true);
      let field = extra + 4;
      if (id === 1) {
        if (size === 0xffffffff) { size = Number(view.getBigUint64(field, true)); field += 8; }
        if (packed === 0xffffffff) { packed = Number(view.getBigUint64(field, true)); field += 8; }
        if (offset === 0xffffffff) offset = Number(view.getBigUint64(field, true));
      }
      extra += 4 + length;
    }
    if (!name.endsWith('/')) entries.set(name, entry(data, view, name, method, offset, packed, size));
    at += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

function entry(data: Uint8Array, view: DataView, name: string, method: number, offset: number, packed: number, size: number): ZipEntry {
  return {
    name,
    size,
    read() {
      if (offset + 30 > data.length || view.getUint32(offset, true) !== LOCAL) throw new ZipError(`${name} is damaged`);
      const start = offset + 30 + view.getUint16(offset + 26, true) + view.getUint16(offset + 28, true);
      const body = data.subarray(start, start + packed);
      if (method === 0) return body;
      if (method !== 8) throw new ZipError(`${name} is compressed in a way that is not supported (${method})`);
      return inflateSync(body, { out: new Uint8Array(size) });
    },
  };
}

// An archive cut short has no directory: walk its local headers instead, and take what is whole.
function recover(data: Uint8Array, view: DataView): Map<string, ZipEntry> {
  const entries = new Map<string, ZipEntry>();
  let at = 0;
  while (at + 30 <= data.length && view.getUint32(at, true) === LOCAL) {
    const flags = view.getUint16(at + 6, true);
    const packed = view.getUint32(at + 18, true);
    const nameLength = view.getUint16(at + 26, true);
    const start = at + 30 + nameLength + view.getUint16(at + 28, true);
    if (flags & 8 || start + packed > data.length) break;
    const name = utf8.decode(data.subarray(at + 30, at + 30 + nameLength));
    entries.set(name, entry(data, view, name, view.getUint16(at + 8, true), at, packed, view.getUint32(at + 22, true)));
    at = start + packed;
  }
  if (!entries.size) throw new ZipError('Not a zip archive, or one that is damaged');
  return entries;
}

export interface ZipFile {
  readonly name: string;
  readonly data: Uint8Array;
  readonly store?: boolean; // kept uncompressed, as OpenDocument's `mimetype` must be and pictures might as well
}

// The same files always give the same bytes: entries carry no time of their own.
export function writeZip(files: Iterable<ZipFile>): Uint8Array<ArrayBuffer> {
  const zippable: Zippable = {};
  for (const { name, data, store } of files) zippable[name] = [data, { level: store ? 0 : 6 }];
  return zipSync(zippable, { mtime: '1980-01-01T00:00:00' }) as Uint8Array<ArrayBuffer>;
}
