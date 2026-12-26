// Which of Pages, Numbers and Keynote a zip archive is of. Since 2013 they have parts of the same names, which all may be in one directory
// or in an archive in the archive. The type of the first object, that of the whole document, says which it is: Pages is the only one
// whose type has a number of its own. Those of 2009 are XML and cannot be read here, nor can Keynote.
import { found, type Sniffed } from './kinds.ts';
import type { OtherFormat } from './others.ts';
import { readZip, type ZipEntry } from './zip.ts';

const PAGES = [0x08, 0x90, 0x4e];          // field 1 is 10000
const SLIDES = /(?:^|\/)Index\/(?:Presentation|Slide)[^/]*\.iwa$/;

const parts = (entries: ReadonlyMap<string, ZipEntry>): ReadonlyMap<string, ZipEntry> => { const inside = part(entries, /^(?:[^/]+\/)?Index\.zip$/); return inside ? readZip(inside.read()) : entries; };
const part = (entries: ReadonlyMap<string, ZipEntry>, name: RegExp): ZipEntry | undefined => { for (const [each, entry] of entries) if (name.test(each)) return entry; return undefined; };

export function sniffApple(data: Uint8Array): Sniffed | undefined {
  const entries = parts(readZip(data)), document = part(entries, SLIDES) ? undefined : part(entries, /(?:^|\/)Index\/Document\.iwa$/);
  if (!document) return undefined;
  const start = document.read().subarray(0, 40);
  return found(start.some((_, at) => PAGES.every((byte, i) => start[at + i] === byte)) ? 'pages' : 'numbers');
}

export function otherApple(data: Uint8Array, extension: string): OtherFormat | undefined {
  const entries = readZip(data);
  if (part(parts(entries), SLIDES) || part(entries, /^(?:[^/]+\/)?index\.apxl(?:\.gz)?$/)) return 'key';
  if (!part(entries, /^(?:[^/]+\/)?index\.xml(?:\.gz)?$/) || !part(entries, /^(?:[^/]+\/)?(?:buildVersionHistory\.plist|QuickLook\/)/)) return undefined;
  return extension === 'numbers' ? 'numbers09' : 'pages09';
}
