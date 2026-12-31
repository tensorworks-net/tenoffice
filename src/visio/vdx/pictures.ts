// The pictures of old drawings, and the files that are embedded in them. Both formats have the bytes alone: bitmaps without
// the header that they have as files, and compound files with the picture of what is in them in a stream of its own.
import { entryOf, setEntry } from '../../core/entries.ts';
import type { Media } from '../../core/document/document.ts';
import { FILE_HEADER, isDib, readDibHeader } from '../../core/image/dib-header.ts';
import { sniff } from '../../core/image/sniff.ts';
import { bytes, concat } from '../../core/package/bytes.ts';
import { crc32 } from '../../core/package/checksum.ts';
import { isCfb, readCfb, readStream, type CfbStorage } from '../../core/package/cfb.ts';
import { DocumentError } from '../../core/error.ts';
import type { ShapeImage } from '../model.ts';

const OLE = 'application/vnd.openxmlformats-officedocument.oleObject';
const ENDINGS: Readonly<Record<string, string>> = { 'image/jpeg': 'jpeg', 'image/x-emf': 'emf', 'image/x-wmf': 'wmf', 'image/tiff': 'tiff', 'image/gif': 'gif', 'image/bmp': 'bmp', 'image/png': 'png' };

export class Pictures {
  readonly media: Record<string, Media> = {};
  readonly #known = new Map<string, string[]>();
  #count = 0;

  // Equal-sized metafiles often have identical headers and footers. Only reuse an image after comparing all its bytes.
  #put(data: Uint8Array, type: string, name: string, more: Partial<Media> = {}): string {
    const key = `${type} ${data.length} ${crc32(data)}`, known = this.#known.get(key);
    if (known) for (const id of known) {
      const other = this.media[id]!.data;
      let at = 0;
      while (at < data.length && other[at] === data[at]) at++;
      if (at === data.length) return id;
    }
    const id = `${name}${++this.#count}.${type === OLE ? 'bin' : entryOf(ENDINGS, type) ?? 'bin'}`;
    setEntry(this.media, id, { type, data, ...more });
    if (known) known.push(id);
    else this.#known.set(key, [id]);
    return id;
  }

  // A picture, whatever kind it is. Undefined if it is none that anybody knows.
  picture(data: Uint8Array): string | undefined {
    const whole = asFile(data), type = sniff(whole)?.type;
    return type === undefined ? undefined : this.#put(whole, type, 'image');
  }

  // What stands for an embedded file, and the file itself.
  object(data: Uint8Array): Pick<ShapeImage, 'media' | 'object'> {
    const shown = previewOf(data), media = shown && this.picture(shown);
    return { ...(media !== undefined && { media }), object: this.#put(data, OLE, 'oleObject', media === undefined ? {} : { relationships: [{ id: 'rId1', type: 'image', target: media }] }) };
  }
}

// A bitmap as a file has 14 bytes more: how long it is, and where its pixels are.
export function asFile(data: Uint8Array): Uint8Array {
  if (!isDib(data)) return data;
  const { size, depth, colors, compression } = readDibHeader(data), masks = size === 40 && compression === 3 ? 12 : 0;
  const palette = (colors || (depth <= 8 ? 2 ** depth : 0)) * (size === 12 ? 3 : 4), pixels = Math.min(data.length, size + masks + palette);
  return concat([bytes('u1 u1 u4', 0x42, 0x4d, FILE_HEADER + data.length, 0, FILE_HEADER + pixels), data]);
}
export const withoutFileHeader = (data: Uint8Array): Uint8Array => data.subarray(FILE_HEADER);

// ---- what an embedded object looks like ([MS-OLEDS] 2.3.4) ----

const METAFILE = 3, BITMAP = 8, ENHANCED = 14;

function previewOf(data: Uint8Array): Uint8Array | undefined {
  if (!isCfb(data)) return undefined;
  try {
    return previewIn(readCfb(data));
  } catch (error) {
    if (error instanceof DocumentError || error instanceof RangeError) return undefined;
    throw error;
  }
}

export function previewIn(root: CfbStorage): Uint8Array | undefined {
  const name = [...root.entries.keys()].filter((one) => one.startsWith('\x02OlePres')).sort()[0], data = name === undefined ? undefined : readStream(root, name);
  if (!data) return undefined;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let at = 0;
  const u32 = (): number => { const value = view.getUint32(at, true); at += 4; return value; };
  const marker = u32();
  if (marker !== 0xffffffff && marker !== 0xfffffffe) return undefined; // a format that has a name of its own
  const format = u32(), device = u32();
  at += Math.max(0, device - 4) + 4 * 4;   // for which printer it was made, how it is shown, and three numbers that say nothing
  const width = u32(), height = u32(), size = u32(), content = data.subarray(at, at + size);
  if (format === ENHANCED || format === BITMAP) return content;
  return format === METAFILE ? asMetafile(content, width, height) : undefined;
}

// A metafile that says how large it is, as files of them do: 22 bytes in front, in 1000 to the inch. Here it is hundredths of a millimeter.
export function asMetafile(data: Uint8Array, width: number, height: number): Uint8Array {
  const long = (value: number): number => Math.min(0x7fff, Math.round(value / 2.54)), words = [0xcdd7, 0x9ac6, 0, 0, 0, long(width), long(height), 1000, 0, 0];
  return concat([bytes('u2', ...words, words.reduce((sum, word) => sum ^ word, 0)), data]);
}
