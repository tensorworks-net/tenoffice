// Pictures, sounds and other files in an OpenDocument package ↔ a document's media. A medium's id is its file's name.
import type { Media } from '../document/document.ts';
import { toBase64 } from '../base64.ts';
import { entryOf, setEntry } from '../entries.ts';
import { xml, type XmlElement } from '../package/xml.ts';
import { binaryData, type OdfFile } from './package.ts';

type Signature = readonly [type: string, at: number, bytes: string];
const SIGNATURES: readonly Signature[] = [
  ['image/png', 0, '\x89PNG'], ['image/jpeg', 0, '\xff\xd8\xff'], ['image/gif', 0, 'GIF8'], ['image/bmp', 0, 'BM'], ['image/tiff', 0, 'II*\0'], ['image/tiff', 0, 'MM\0*'],
  ['image/webp', 8, 'WEBP'], ['image/x-emf', 40, ' EMF'], ['image/x-wmf', 0, '\xd7\xcd\xc6\x9a'], ['image/x-wmf', 0, '\x01\0\x09\0'], ['application/pdf', 0, '%PDF'],
  ['image/x-svm', 0, 'VCLMTF'], ['font/ttf', 0, '\0\x01\0\0'], ['font/otf', 0, 'OTTO'],
];
const EXTENSIONS: Readonly<Record<string, string>> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/bmp': 'bmp', 'image/tiff': 'tif', 'image/webp': 'webp', 'image/svg+xml': 'svg',
  'image/x-emf': 'emf', 'image/x-wmf': 'wmf', 'image/emf': 'emf', 'image/wmf': 'wmf', 'application/pdf': 'pdf', 'image/x-svm': 'svm', 'image/x-eps': 'eps',
  'font/ttf': 'ttf', 'font/otf': 'otf', 'application/x-font-ttf': 'ttf', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/mp4': 'm4a',
  'audio/ogg': 'ogg', 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/ogg': 'ogv', 'video/quicktime': 'mov', 'video/x-msvideo': 'avi', 'video/x-ms-wmv': 'wmv', 'video/mpeg': 'mpg',
  'application/x-openoffice-wmf;windows_formatname="Image WMF"': 'wmf',
};
const TYPES: Readonly<Record<string, string>> = {
  ...Object.fromEntries(Object.entries(EXTENSIONS).map(([type, extension]) => [extension, type])),
  jpeg: 'image/jpeg', tiff: 'image/tiff', ttf: 'font/ttf', otf: 'font/otf', emf: 'image/x-emf', wmf: 'image/x-wmf', wav: 'audio/wav',
};

const extensionOf = (name: string): string => /\.(\w{1,5})$/.exec(name)?.[1]?.toLowerCase() ?? '';

// By what the bytes are, before what the file is called or said to be, for those are often wrong.
export function typeOf(data: Uint8Array, name = '', said = ''): string {
  const found = SIGNATURES.find(([, at, bytes]) => data.length > at + bytes.length && [...bytes].every((byte, i) => data[at + i] === byte.charCodeAt(0)));
  if (found) return found[0];
  if (/^\s*(<\?xml|<!DOCTYPE svg|<svg|<!--)/i.test(String.fromCharCode(...data.subarray(0, 64))) && /<svg\b/.test(new TextDecoder().decode(data.subarray(0, 4096)))) return 'image/svg+xml';
  // Older Impress manifests give sounds and movies the same plug-in type.
  if (said === 'application/vnd.sun.star.media') {
    const type = entryOf(TYPES, extensionOf(name));
    return type && /^(audio|video)\//.test(type) ? type : said;
  }
  return said && !said.startsWith('application/x-openoffice') ? said : entryOf(TYPES, extensionOf(name)) ?? 'application/octet-stream';
}

export class OdfMediaReader {
  readonly media: Record<string, Media> = {};
  readonly #ids = new Map<string, string>(); // by path, or by content in flat files

  // The medium an element's href means, or whose bytes are inside it. An address of something outside is no medium.
  add(file: OdfFile, href: string | undefined, element?: XmlElement): string | undefined {
    const path = href ? file.path(href) : undefined;
    if (path !== undefined) return this.#ids.get(path) ?? this.#keep(path, file.at(path), path, file.typeAt(path));
    const data = binaryData(element);
    if (!data?.length) return undefined;
    const key = `${data.length}:${toBase64(data)}`;
    return this.#ids.get(key) ?? this.#keep(key, data);
  }

  // Only the bytes: the medium is none of the document's.
  data(file: OdfFile, href: string | undefined, element?: XmlElement): Uint8Array | undefined {
    const path = href ? file.path(href) : undefined;
    return path !== undefined ? file.at(path) : binaryData(element);
  }

  #keep(key: string, data: Uint8Array | undefined, path?: string, said?: string): string | undefined {
    if (!data) return undefined;
    const type = typeOf(data, path, said), extension = entryOf(EXTENSIONS, type) ?? 'bin';
    const name = path?.slice(path.lastIndexOf('/') + 1) || `image${Object.keys(this.media).length + 1}.${extension}`;
    const dot = name.lastIndexOf('.');
    let id = name;
    for (let i = 2; Object.hasOwn(this.media, id); i++) id = dot < 0 ? `${name}-${i}` : `${name.slice(0, dot)}-${i}${name.slice(dot)}`;
    this.#ids.set(key, id);
    setEntry(this.media, id, { type, data, ...(path && { name: path }) });
    return id;
  }
}

// Where the media go that a file being written refers to: into the package, or into the element of a flat file.
export class OdfMediaWriter {
  readonly files = new Map<string, { readonly type: string; readonly data: Uint8Array }>();
  readonly all: Readonly<Record<string, Media>>; // of the document, also those that it does not refer to
  readonly #paths = new Map<string, string>();
  readonly #made = new Map<string, Media>();
  readonly flat: boolean;

  constructor(media: Readonly<Record<string, Media>>, flat = false) {
    this.all = media;
    this.flat = flat;
  }

  get(id: string | undefined): Media | undefined {
    return id === undefined ? undefined : this.#made.get(id) ?? entryOf(this.all, id);
  }

  path(id: string | undefined, directory = 'Pictures'): string | undefined {
    const medium = this.get(id);
    if (id === undefined || !medium) return undefined;
    let path = this.#paths.get(id);
    if (path === undefined) {
      const folder = directory ? `${directory}/` : '', was = medium.name?.startsWith(folder) && medium.name.indexOf('/', folder.length) < 0 && !/\.xml$|^mimetype$/.test(medium.name) ? medium.name : undefined;
      const extension = entryOf(EXTENSIONS, medium.type) ?? (extensionOf(id) || 'bin');
      path = was && !this.files.has(was) ? was : `${folder}${/^[\w-][\w. -]*\.\w{1,5}$/.test(id) ? id : `image1.${extension}`}`;
      for (let i = 2; this.files.has(path); i++) path = `${folder}image${i}.${extension}`;
      this.#paths.set(id, path);
      this.files.set(path, medium);
    }
    return path;
  }

  // One that is made while writing.
  add(id: string, medium: Media): { readonly attributes: Record<string, string>; readonly children: readonly XmlElement[] } {
    this.#made.set(id, medium);
    return this.link(id)!;
  }

  // What says where a medium is, for draw:image and the like: attributes, and in flat files the bytes themselves.
  link(id: string | undefined, url?: string, directory?: string): { readonly attributes: Record<string, string>; readonly children: readonly XmlElement[] } | undefined {
    const medium = this.get(id);
    if (medium && this.flat) return { attributes: {}, children: [xml('office:binary-data', null, toBase64(medium.data))] };
    const href = medium ? this.path(id, directory) : url;
    return href === undefined ? undefined : { attributes: { 'xlink:href': href, 'xlink:type': 'simple', 'xlink:show': 'embed', 'xlink:actuate': 'onLoad' }, children: [] };
  }
}
