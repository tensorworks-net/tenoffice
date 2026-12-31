// The pictures of old drawings, and the files that are embedded in them. Both formats have the bytes alone: bitmaps without
// the header that they have as files, and compound files with the picture of what is in them in a stream of its own.
import { entryOf, setEntry } from '../../core/entries.ts';
import type { Media } from '../../core/document/document.ts';
import { FILE_HEADER, isBmp, isDib, readDibHeader } from '../../core/image/dib-header.ts';
import { isEmf, readEmfHeader } from '../../core/image/emf-header.ts';
import { isWmf, readWmfHeader } from '../../core/image/wmf-header.ts';
import { sniff } from '../../core/image/sniff.ts';
import { bytes, concat } from '../../core/package/bytes.ts';
import { crc32 } from '../../core/package/checksum.ts';
import { isCfb, readCfb, readStream, writeCfb, type CfbStorage } from '../../core/package/cfb.ts';
import { PACKAGES } from '../../core/package/embedded.ts';
import { sniffZip } from '../../core/package/kinds.ts';
import { isZip } from '../../core/package/zip.ts';
import { DocumentError } from '../../core/error.ts';
import type { ShapeImage } from '../model.ts';

export const CONTROL = 'application/vnd.ms-office.activeX';
const OLE = 'application/vnd.openxmlformats-officedocument.oleObject';
const ENDINGS: Readonly<Record<string, string>> = { 'image/jpeg': 'jpeg', 'image/x-emf': 'emf', 'image/x-wmf': 'wmf', 'image/tiff': 'tiff', 'image/gif': 'gif', 'image/bmp': 'bmp', 'image/png': 'png' };

// Compared only within one length bucket.
function sameBytes(data: Uint8Array, other: Uint8Array): boolean {
  for (let i = 0; i < data.length; i++) if (data[i] !== other[i]) return false;
  return true;
}

export class Pictures {
  readonly media: Record<string, Media>;
  readonly #objects = new WeakMap<Uint8Array, Map<boolean, string>>();
  readonly #previews = new WeakMap<Uint8Array, { root?: CfbStorage; views: Map<number, string | undefined> }>();
  readonly #images = new WeakMap<Uint8Array, string>();
  readonly #known = new Map<string, string | Map<number, string[]>>();
  #count = 0;

  constructor(media: Record<string, Media> = {}) { this.media = media; }

  // Equal-sized metafiles often have identical headers and footers. Only reuse an image after comparing all its bytes.
  #put(data: Uint8Array, type: string, name: string, more: Partial<Media> = {}): string {
    // Most large pictures have distinct lengths. Only compute checksums if
    // there is more than one different picture of the same type and size.
    const key = `${type} ${data.length}`;
    let known = this.#known.get(key), candidates: string[] | undefined;
    if (typeof known === 'string') {
      const first = entryOf(this.media, known)!.data;
      if (sameBytes(data, first)) return known;
      this.#known.set(key, known = new Map([[crc32(first), [known]]]));
    }
    if (known) {
      const sum = crc32(data);
      candidates = known.get(sum);
      if (!candidates) known.set(sum, candidates = []);
      else for (const id of candidates) if (sameBytes(data, entryOf(this.media, id)!.data)) return id;
    }
    const ending = type === OLE ? 'bin' : entryOf(ENDINGS, type) ?? PACKAGES.find(([, known]) => known === type)?.[3] ?? 'bin';
    let id: string;
    do { id = `${name}${++this.#count}.${ending}`; } while (Object.hasOwn(this.media, id));
    setEntry(this.media, id, { type, data, ...more });
    if (candidates) candidates.push(id);
    else this.#known.set(key, id);
    return id;
  }

  // A picture, whatever kind it is. Undefined if it is none that anybody knows.
  picture(data: Uint8Array): string | undefined {
    const known = this.#images.get(data);
    if (known !== undefined) return known;
    const whole = asFile(data), type = sniff(whole)?.type;
    if (type === undefined) return undefined;
    const id = this.#put(whole, type, 'image');
    this.#images.set(data, id);
    return id;
  }

  // In a package, many shapes can share a single embedded file with no separate preview part.
  preview(data: Uint8Array, attributes: Attributes): string | undefined {
    const aspect = aspectOf(attributes);
    let stored = this.#previews.get(data);
    if (!stored) this.#previews.set(data, stored = { root: storageOf(data), views: new Map() });
    const { root, views } = stored;
    if (views.has(aspect)) return views.get(aspect);
    const shown = root && previewOf(root, aspect), media = shown && this.picture(shown);
    views.set(aspect, media);
    return media;
  }

  // What stands for an embedded file, and the file itself.
  object(data: Uint8Array, attributes: ShapeImage['attributes'] = {}): Pick<ShapeImage, 'media' | 'object'> {
    const control = (Number(attributes['ObjectType']) & 0x400) !== 0, media = this.preview(data, attributes);
    let ids = this.#objects.get(data);
    if (!ids) this.#objects.set(data, ids = new Map());
    let object = ids.get(control);
    if (object === undefined) {
      const file = control ? undefined : packageOf(data, this.#previews.get(data)?.root, media !== undefined);
      object = this.#put(file?.data ?? data, control ? CONTROL : file?.type ?? OLE, control ? 'activeX' : file ? 'package' : 'oleObject',
        media === undefined ? {} : { relationships: [{ id: 'rId1', type: 'image', target: media }] });
      ids.set(control, object);
    }
    return { ...(media !== undefined && { media }), object };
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
const REGISTERED = new Map([['image/png', 'PNG'], ['image/jpeg', 'JFIF'], ['image/gif', 'GIF']]);

// The clipboard format can be a number or a counted, NUL-terminated ANSI name (MS-OLEDS 2.3.1).
function matches(name: string, content: Uint8Array): boolean {
  const info = sniff(content);
  if (!info || !REGISTERED.has(info.type) || !info.width || !info.height) return false;
  return name === REGISTERED.get(info.type) || name === info.type.toUpperCase() || (name === 'JPEG' && info.type === 'image/jpeg');
}

type Attributes = NonNullable<ShapeImage['attributes']>;
export const aspectOf = ({ ShowAsIcon }: Attributes): number => ShowAsIcon === '1' || ShowAsIcon === 'true' ? 4 : 1;
const presentations = (root: CfbStorage): string[] => [...root.entries.keys()].filter((one) => /^\x02OlePres\d{3}$/i.test(one)).sort();

function storageOf(data: Uint8Array): CfbStorage | undefined {
  try { return isCfb(data) ? readCfb(data) : undefined; }
  catch (error) {
    if (error instanceof DocumentError || error instanceof RangeError) return undefined;
    throw error;
  }
}

// Extract a packaged document only when the wrapper contains nothing else to preserve.
// Some writers put the ZIP itself in ForeignData, in which case no preview can be stored with it.
function packageOf(data: Uint8Array, root: CfbStorage | undefined, preview: boolean): Media | undefined {
  try {
    if (!root) {
      if (!isZip(data)) return undefined;
      const format = sniffZip(data)?.format, type = PACKAGES.find(([, , , extension]) => format === extension)?.[1];
      return type ? { type, data } : undefined;
    }
    if (root.entries.size !== (preview ? 2 : 1) || !root.entries.has('Package')) return undefined;
    const type = PACKAGES.find(([, , clsid]) => clsid === root.clsid)?.[1];
    const content = type && readStream(root, 'Package');
    return type && content && isZip(content) ? { type, data: content } : undefined;
  } catch (error) {
    if (error instanceof DocumentError || error instanceof RangeError) return undefined;
    throw error;
  }
}

function previewOf(root: CfbStorage, aspect: number): Uint8Array | undefined {
  try {
    return previewIn(root, aspect);
  } catch (error) {
    if (error instanceof DocumentError || error instanceof RangeError) return undefined;
    throw error;
  }
}

// A file can have both an icon and a picture of its contents, and several versions of each.
export function previewIn(root: CfbStorage, aspect = 1): Uint8Array | undefined {
  let best: Uint8Array | undefined, score = -1;
  for (const name of presentations(root).reverse()) {
    const data = readStream(root, name);
    if (!data || data.length < 40) continue;
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength), u32 = (at: number): number => view.getUint32(at, true);
    const marker = u32(0), named = marker !== 0xffffffff && marker !== 0xfffffffe;
    const device = named ? 4 + marker : 8;
    if (device + 32 > data.length || (named && (marker < 2 || marker > 0x201 || data[device - 1] !== 0))) continue;
    const format = named ? String.fromCharCode(...data.subarray(4, device - 1)).toUpperCase() : u32(4);
    const at = device + u32(device); // skip the device it was made for
    if (at < device + 4 || at + 28 > data.length) continue;
    const content = data.subarray(at + 28, at + 28 + u32(at + 24)), enhanced = format === ENHANCED && isEmf(content);
    // Newer views of that aspect replace earlier ones. Prefer a vector if the requested aspect is absent.
    const rank = u32(at) === aspect ? 2 : Number(enhanced);
    if (rank <= score) continue;
    if (enhanced || (typeof format === 'string' && matches(format, content))) best = content;
    else if (format === BITMAP && isDib(content) && content.length >= content[0]!) best = content;
    // Some Excel objects say EMF but wrap the EMF in WMF comment records. The WMF reader plays the embedded EMF.
    else if ((format === METAFILE || format === ENHANCED) && isWmf(content)) best = asMetafile(content, u32(at + 16), u32(at + 20));
    else continue;
    score = rank;
    if (score === 2) break;
  }
  return best;
}

interface Presentation { readonly format: number | string; readonly content: Uint8Array; readonly width: number; readonly height: number }

// OLE presentation streams store metafile extents in hundredths of a millimeter and bitmaps without their file header.
function presentationOf(picture: Uint8Array): Presentation | undefined {
  const metric = 2540 / 72;
  if (isEmf(picture)) {
    const { width, height } = readEmfHeader(picture);
    return { format: ENHANCED, content: picture, width: width * metric, height: height * metric };
  }
  if (isWmf(picture)) {
    const { width = 0, height = 0 } = readWmfHeader(picture) ?? {}, content = metafileData(picture);
    if (isWmf(content)) return { format: METAFILE, content, width: width * metric, height: height * metric };
  }
  const content = isBmp(picture) ? withoutFileHeader(picture) : picture;
  if (!isDib(content)) {
    const info = sniff(picture), format = info && REGISTERED.get(info.type);
    if (!info || !format || !info.width || !info.height) return undefined;
    return { format, content: picture, width: info.width, height: info.height };
  }
  const { width, height, dpi = [96, 96] } = readDibHeader(content);
  return { format: BITMAP, content, width: width * 2540 / dpi[0], height: Math.abs(height) * 2540 / dpi[1] };
}

// A separate picture in a VSDX must travel inside the object in a VDX. Keep every existing stream, including
// other presentations, and leave the original compound file untouched if it already carries the right picture.
export function withPreview({ data, type }: Media, picture: Uint8Array | undefined, attributes: Attributes): Uint8Array {
  // An OOXML object in a VSDX is a ZIP part. In a VDX it occupies the Package stream beside the presentation.
  const packaged = isZip(data), clsid = packaged ? PACKAGES.find(([, known]) => known === type)?.[2] : undefined;
  const original = (): Uint8Array => packaged ? writeCfb({ clsid, entries: [['Package', data]] }) : data;
  if (!picture || (!packaged && !isCfb(data))) return original();
  try {
    const presentation = presentationOf(picture);
    if (!presentation) return original();
    const { format, content, width, height } = presentation;
    const root = packaged ? undefined : readCfb(data), aspect = aspectOf(attributes), current = root && previewIn(root, aspect), expected = format === BITMAP ? content : picture;
    if (current && current.length === expected.length && current.every((byte, index) => byte === expected[index])) return data;
    const names = root ? presentations(root) : [], next = names.length ? Number(names.at(-1)!.slice(-3)) + 1 : 0;
    if (next > 999 || names.length >= 999) return data;
    const clipboard = typeof format === 'number' ? bytes('u4', 0xffffffff, format)
      : concat([bytes('u4', format.length + 1), new TextEncoder().encode(format + '\0')]);
    const header = bytes('u4', 4, aspect, 0xffffffff, 2, 0, Math.round(width), Math.round(height), content.length);
    const name = `\x02OlePres${String(next).padStart(3, '0')}`;
    const body = format === METAFILE ? [clipboard, header, content, new Uint8Array(18)] : [clipboard, header, content]; // [MS-OLEDS] Reserved2
    const stream = concat(body);
    return root ? writeCfb({ ...root, entries: [...root.entries, [name, stream]] })
      : writeCfb({ clsid, entries: [['Package', data], [name, stream]] });
  } catch (error) {
    if (error instanceof DocumentError || error instanceof RangeError) return original();
    throw error;
  }
}

const PLACEABLE = 22, isPlaceable = (data: Uint8Array): boolean => data[0] === 0xd7 && data[1] === 0xcd && data[2] === 0xc6 && data[3] === 0x9a;
export function metafileData(data: Uint8Array): Uint8Array {
  if (!isPlaceable(data)) return data;
  const body = data.subarray(PLACEABLE);
  return !isWmf(body) && isWmf(body.subarray(2)) ? body.subarray(2) : body; // GDI+ sometimes pads the header
}

// A metafile that says how large it is, as files of them do: 22 bytes in front, in 1000 to the inch. Here it is hundredths of a millimeter.
export function asMetafile(data: Uint8Array, width: number, height: number): Uint8Array {
  if (isPlaceable(data)) return data;
  const long = (value: number): number => Math.min(0x7fff, Math.round(value / 2.54)), words = [0xcdd7, 0x9ac6, 0, 0, 0, long(width), long(height), 1000, 0, 0];
  return concat([bytes('u2', ...words, words.reduce((sum, word) => sum ^ word, 0)), data]);
}
