// Which of Pages, Numbers and Keynote a zip archive is of. Since 2013 they have parts of the same names, which all may be in one directory
// or in an archive in the archive. The type of the first object, that of the whole document, says which it is: Pages is the only one
// whose type has a number of its own. Those of 2009 are XML, with a name for each part of a document.
import { found, type FileFormat, type Sniffed } from './kinds.ts';
import { readZip, type ZipEntry } from './zip.ts';

const PAGES = [0x08, 0x90, 0x4e];          // field 1 is 10000
const FORMATS: ReadonlySet<string> = new Set(['pages', 'numbers', 'key'] satisfies FileFormat[]);
const isFormat = (extension: string): extension is 'pages' | 'numbers' | 'key' => FORMATS.has(extension);

export function sniffApple(data: Uint8Array, extension: string): Sniffed | undefined {
  const entries = readZip(data), inside = part(entries, /^(?:[^/]+\/)?Index\.zip$/), parts = inside ? readZip(inside.read()) : entries, document = part(parts, /(?:^|\/)Index\/Document\.iwa$/);
  // What a password hides is not even known by its type.
  if (part(entries, /^(?:[^/]+\/)?\.iw(?:ph|pv2)$/)) return found(isFormat(extension) ? extension : 'pages', { encrypted: true });
  if (part(parts, /(?:^|\/)Index\/(?:Presentation|Slide)[^/]*\.iwa$/) || part(entries, /^(?:[^/]+\/)?index\.apxl(?:\.gz)?$/)) return found('key');
  if (document) {
    const start = document.read().subarray(0, 40);
    return found(start.some((_, at) => PAGES.every((byte, i) => start[at + i] === byte)) ? 'pages' : 'numbers');
  }
  if (!part(entries, /^(?:[^/]+\/)?index\.xml(?:\.gz)?$/) || !part(entries, /^(?:[^/]+\/)?(?:buildVersionHistory\.plist|QuickLook\/)/)) return undefined;
  return found(isFormat(extension) ? extension : 'pages');
}

const part = (entries: ReadonlyMap<string, ZipEntry>, name: RegExp): ZipEntry | undefined => { for (const [each, entry] of entries) if (name.test(each)) return entry; return undefined; };
