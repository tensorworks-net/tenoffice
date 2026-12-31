/**
 * Says what an office file is by looking inside, never by trusting its name. Independent of the library under test on
 * purpose: this decides what the library is tested with. The extension only settles what the content leaves open
 * (.pps against .ppt, the kind of an encrypted package, and text formats without a signature).
 */
import { constants, inflateRawSync } from 'node:zlib';

export type App = 'word' | 'sheets' | 'slides' | 'visio';

export interface Sniffed {
  format: string;
  app: App;
  flags: Flag[];
}

export type Flag = 'encrypted' | 'macro' | 'strict' | 'corrupt' | 'legacy';

const APPS: Record<App, string[]> = {
  word: ['docx', 'docm', 'dotx', 'dotm', 'doc', 'dot', 'rtf', 'odt', 'ott', 'fodt', 'xml-word2003', 'flat-docx', 'epub', 'pages'],
  sheets: [
    'xlsx',
    'xlsm',
    'xltx',
    'xltm',
    'xlsb',
    'xlam',
    'xls',
    'xlt',
    'ods',
    'ots',
    'fods',
    'csv',
    'tsv',
    'slk',
    'dif',
    'xml-excel2003',
    'flat-xlsx',
    'numbers',
  ],
  slides: ['pptx', 'pptm', 'potx', 'potm', 'ppsx', 'ppsm', 'ppam', 'ppt', 'pot', 'pps', 'odp', 'otp', 'fodp', 'flat-pptx'],
  visio: ['vsdx', 'vsdm', 'vstx', 'vstm', 'vssx', 'vssm', 'vsd', 'vss', 'vst', 'vdx', 'vsx', 'vtx', 'excalidraw'],
};

export const APP_OF = new Map(
  Object.entries(APPS).flatMap(([app, formats]) => formats.map((format) => [format, app as App] as const)),
);

const OOXML = 'application/vnd.openxmlformats-officedocument.';
/** Content type of a package's main part, to format. */
const MAIN_TYPES: [string, string][] = [
  [`${OOXML}wordprocessingml.document.main+xml`, 'docx'],
  [`${OOXML}wordprocessingml.template.main+xml`, 'dotx'],
  ['application/vnd.ms-word.document.macroEnabled.main+xml', 'docm'],
  ['application/vnd.ms-word.template.macroEnabledTemplate.main+xml', 'dotm'],
  [`${OOXML}spreadsheetml.sheet.main+xml`, 'xlsx'],
  [`${OOXML}spreadsheetml.template.main+xml`, 'xltx'],
  ['application/vnd.ms-excel.sheet.macroEnabled.main+xml', 'xlsm'],
  ['application/vnd.ms-excel.template.macroEnabled.main+xml', 'xltm'],
  ['application/vnd.ms-excel.sheet.binary.macroEnabled.main', 'xlsb'],
  ['application/vnd.ms-excel.addin.macroEnabled.main+xml', 'xlam'],
  [`${OOXML}presentationml.presentation.main+xml`, 'pptx'],
  [`${OOXML}presentationml.template.main+xml`, 'potx'],
  [`${OOXML}presentationml.slideshow.main+xml`, 'ppsx'],
  ['application/vnd.ms-powerpoint.presentation.macroEnabled.main+xml', 'pptm'],
  ['application/vnd.ms-powerpoint.template.macroEnabled.main+xml', 'potm'],
  ['application/vnd.ms-powerpoint.slideshow.macroEnabled.main+xml', 'ppsm'],
  ['application/vnd.ms-powerpoint.addin.macroEnabled.main+xml', 'ppam'],
  ['application/vnd.ms-visio.drawing.main+xml', 'vsdx'],
  ['application/vnd.ms-visio.drawing.macroEnabled.main+xml', 'vsdm'],
  ['application/vnd.ms-visio.template.main+xml', 'vstx'],
  ['application/vnd.ms-visio.template.macroEnabled.main+xml', 'vstm'],
  ['application/vnd.ms-visio.stencil.main+xml', 'vssx'],
  ['application/vnd.ms-visio.stencil.macroEnabled.main+xml', 'vssm'],
];

const ODF_TYPES: Record<string, string> = {
  text: 'odt',
  'text-template': 'ott',
  'text-master': 'odt',
  spreadsheet: 'ods',
  'spreadsheet-template': 'ots',
  presentation: 'odp',
  'presentation-template': 'otp',
};

const sniffed = (format: string, ...flags: (Flag | false | undefined)[]): Sniffed => ({
  format,
  app: APP_OF.get(format)!,
  flags: [...new Set(flags.filter((flag): flag is Flag => Boolean(flag)))],
});

export interface ZipEntry {
  name: string;
  read: () => Buffer | undefined;
}

/** The entries of a zip file; `intact` is false when its directory is missing or damaged and the entries were searched for. */
export function readZip(data: Buffer): { entries: ZipEntry[]; intact: boolean } {
  const entry = (name: string, method: number, compressed: number, local: number): ZipEntry => ({
    name,
    read: () => {
      if (local + 30 > data.length || data.readUInt32LE(local) !== 0x04034b50) return undefined;
      const start = local + 30 + data.readUInt16LE(local + 26) + data.readUInt16LE(local + 28);
      const raw = compressed ? data.subarray(start, start + compressed) : data.subarray(start);
      if (method === 0) return raw;
      try {
        // Sync flush: give what there is of a truncated entry.
        return inflateRawSync(raw, { finishFlush: constants.Z_SYNC_FLUSH, maxOutputLength: 1 << 28 });
      } catch {
        return undefined;
      }
    },
  });

  const entries: ZipEntry[] = [];
  const end = data.lastIndexOf('PK\x05\x06', data.length, 'latin1');
  if (end >= 0 && end + 22 <= data.length) {
    const size = data.readUInt32LE(end + 12);
    const offset = data.readUInt32LE(end + 16);
    // Offsets are off by the length of whatever was put before the archive.
    const shift = Math.max(0, end - size - offset);
    let at = offset + (data.length > offset + shift + 4 && data.readUInt32LE(offset) !== 0x02014b50 ? shift : 0);
    const base = at - offset;
    while (at + 46 <= data.length && data.readUInt32LE(at) === 0x02014b50) {
      const length = data.readUInt16LE(at + 28);
      const name = data.toString('utf8', at + 46, at + 46 + length).replace(/\\/g, '/');
      entries.push(entry(name, data.readUInt16LE(at + 10), data.readUInt32LE(at + 20), data.readUInt32LE(at + 42) + base));
      at += 46 + length + data.readUInt16LE(at + 30) + data.readUInt16LE(at + 32);
    }
    if (entries.length) return { entries, intact: true };
  }
  for (
    let at = data.indexOf('PK\x03\x04', 0, 'latin1');
    at >= 0 && at + 30 <= data.length;
    at = data.indexOf('PK\x03\x04', at + 4, 'latin1')
  ) {
    const length = data.readUInt16LE(at + 26);
    entries.push(
      entry(data.toString('utf8', at + 30, at + 30 + length), data.readUInt16LE(at + 8), data.readUInt32LE(at + 18), at),
    );
  }
  return { entries, intact: false };
}

export interface CfbEntry {
  name: string;
  /** 1 storage, 2 stream, 5 root. */
  type: number;
  /** It is in no storage, such as that of a document inside this one. */
  isTop: boolean;
  /** The first bytes of a stream, up to `limit`. */
  head: (limit: number) => Buffer;
}

/** The directory of an OLE compound file; undefined when it cannot be followed. */
export function readCfb(data: Buffer): CfbEntry[] | undefined {
  try {
    const sector = 1 << data.readUInt16LE(30);
    const mini = 1 << data.readUInt16LE(32);
    const cutoff = data.readUInt32LE(56);
    const place = (id: number) => (id + 1) * sector;
    const fat: number[] = [];
    const addFat = (id: number) => {
      for (let i = 0; i < sector; i += 4)
        fat.push(place(id) + i + 4 <= data.length ? data.readUInt32LE(place(id) + i) : 0xffffffff);
    };
    for (let i = 0; i < 109; i++) {
      const id = data.readUInt32LE(76 + i * 4);
      if (id < 0xfffffffa) addFat(id);
    }
    for (let id = data.readUInt32LE(68), n = 0; id < 0xfffffffa && n < 4096; n++) {
      for (let i = 0; i < sector - 4; i += 4) {
        const next = data.readUInt32LE(place(id) + i);
        if (next < 0xfffffffa) addFat(next);
      }
      id = data.readUInt32LE(place(id) + sector - 4);
    }
    const chain = (id: number, table: number[], limit: number) => {
      const ids: number[] = [];
      for (; id < 0xfffffffa && ids.length < limit; id = table[id] ?? 0xffffffff) ids.push(id);
      return ids;
    };
    const read = (id: number, limit: number) =>
      Buffer.concat(chain(id, fat, Math.ceil(limit / sector)).map((id) => data.subarray(place(id), place(id) + sector)));
    const directory = read(data.readUInt32LE(48), 1 << 24);
    if (directory.length < 128) return undefined;
    const miniFat = read(data.readUInt32LE(60), 1 << 26);
    const miniTable = Array.from({ length: Math.floor(miniFat.length / 4) }, (_, i) => miniFat.readUInt32LE(i * 4));
    const miniStream = read(directory.readUInt32LE(116), 1 << 28);
    const tops = new Set<number>(), waiting = [directory.readUInt32LE(76)];
    for (let id = waiting.pop(); id !== undefined; id = waiting.pop()) {
      if (tops.has(id) || (id + 1) * 128 > directory.length) continue;
      tops.add(id);
      waiting.push(directory.readUInt32LE(id * 128 + 68), directory.readUInt32LE(id * 128 + 72));
    }
    const entries: CfbEntry[] = [];
    for (let at = 0; at + 128 <= directory.length; at += 128) {
      const length = directory.readUInt16LE(at + 64);
      const type = directory[at + 66];
      if (!type || length < 2 || length > 64) continue;
      const name = directory.toString('utf16le', at, at + length - 2);
      const start = directory.readUInt32LE(at + 116);
      const size = directory.readUInt32LE(at + 120);
      entries.push({
        name,
        type,
        isTop: tops.has(at / 128),
        head: (limit) => {
          const wanted = Math.min(size, limit);
          if (size >= cutoff) return read(start, wanted).subarray(0, wanted);
          const parts = chain(start, miniTable, Math.ceil(wanted / mini)).map((id) =>
            miniStream.subarray(id * mini, (id + 1) * mini),
          );
          return Buffer.concat(parts).subarray(0, wanted);
        },
      });
    }
    return entries.length ? entries : undefined;
  } catch {
    return undefined;
  }
}

function sniffZip(data: Buffer, extension: string): Sniffed | undefined {
  const { entries, intact } = readZip(data);
  const find = (name: string) => entries.find((entry) => entry.name.toLowerCase() === name.toLowerCase());
  const text = (name: string) => find(name)?.read()?.toString('utf8') ?? '';
  const damaged = intact ? undefined : 'corrupt';

  const mimetype = text('mimetype').slice(0, 200).trim();
  const manifest = text('META-INF/manifest.xml');
  const odf =
    /application\/vnd\.oasis\.opendocument\.([a-z-]+)/.exec(mimetype) ??
    /full-path="\/"[^>]*application\/vnd\.oasis\.opendocument\.([a-z-]+)|application\/vnd\.oasis\.opendocument\.([a-z-]+)"[^>]*full-path="\/"/.exec(
      manifest,
    );
  if (odf) {
    const format = ODF_TYPES[odf[1] ?? odf[2] ?? ''];
    if (!format) return undefined;
    const macro = entries.some(({ name }) => /^(Basic|Scripts)\/.+\/.+/.test(name));
    return sniffed(format, damaged, macro && 'macro', manifest.includes('encryption-data') && 'encrypted');
  }

  if (mimetype.startsWith('application/epub+zip') || text('META-INF/container.xml').includes('oebps-package')) return sniffed('epub', damaged);
  const apple = sniffApple(entries, extension);
  if (apple) return sniffed(apple, damaged, find('.iwph') && 'encrypted');

  const types = text('[Content_Types].xml');
  if (types || find('_rels/.rels')) {
    const rels = text('_rels/.rels');
    const strict = /purl\.oclc\.org\/ooxml/.test(rels);
    const macro = entries.some(({ name }) => /vbaProject\.bin$/i.test(name));
    const lower = types.toLowerCase();
    const main = MAIN_TYPES.find(([type]) => lower.includes(`"${type.toLowerCase()}"`));
    // Without a usable list of types, the main part's usual place still tells.
    const usual = { 'word/': 'docx', 'xl/': 'xlsx', 'ppt/': 'pptx' };
    const format =
      main?.[1] ??
      Object.entries(usual).find(([directory]) => entries.some(({ name }) => name.startsWith(directory)))?.[1] ??
      (MAIN_TYPES.some(([, format]) => format === extension) ? extension : undefined);
    if (!format) return undefined;
    return sniffed(format, main ? damaged : 'corrupt', strict && 'strict', macro && 'macro');
  }
  return undefined;
}

/** Pages and Numbers since 2013. They differ in nothing but what is in the objects of their `.iwa` files, so their names count. */
function sniffApple(entries: readonly ZipEntry[], extension: string): string | undefined {
  const has = (name: RegExp) => entries.some((entry) => name.test(entry.name));
  return has(/(^|\/)Index(\/Document\.iwa|\.zip)$/) && ['pages', 'numbers'].includes(extension) ? extension : undefined;
}

/** Walks BIFF records from the start of a workbook stream. */
function sniffBiff(stream: Buffer): { encrypted: boolean; template: boolean } {
  const found = { encrypted: false, template: false };
  for (let at = 0; at + 4 <= stream.length; at += 4 + stream.readUInt16LE(at + 2)) {
    const id = stream.readUInt16LE(at);
    if (id === 0x2f) found.encrypted = true;
    if (id === 0x60) found.template = true;
    if (id === 0x0a || found.encrypted) break;
  }
  return found;
}

const MAIN_STREAMS = ['EncryptedPackage', 'WordDocument', 'PowerPoint Document', 'PP97_DUALSTORAGE', 'PP40', 'Workbook', 'Book', 'VisioDocument'];

function sniffCfb(data: Buffer, extension: string): Sniffed | undefined {
  const entries = readCfb(data);
  if (!entries) {
    const format = { doc: 'doc', dot: 'dot', xls: 'xls', xlt: 'xlt', ppt: 'ppt', pps: 'pps', pot: 'pot', vsd: 'vsd', vss: 'vss', vst: 'vst' }[extension];
    return format ? sniffed(format, 'corrupt') : undefined;
  }
  const named = (from: readonly CfbEntry[], name: string) => from.find((entry) => entry.name.toLowerCase() === name.toLowerCase());
  // Not what a document inside it is, unless there is nothing else.
  const tops = entries.filter(({ isTop }) => isTop);
  const among = MAIN_STREAMS.some((name) => named(tops, name)) ? tops : entries;
  const find = (name: string) => named(among, name);
  const macro = ['Macros', '_VBA_PROJECT_CUR', 'VBA'].some((name) => named(entries, name)?.type === 1) && 'macro';

  if (find('EncryptedPackage')) {
    const ooxml = /^(doc|dot)[xm]$|^(xls|xlt)[xmb]$|^(ppt|pot|pps)[xm]$/.test(extension);
    const fallback = { doc: 'docx', dot: 'dotx', xls: 'xlsx', xlt: 'xltx', ppt: 'pptx', pps: 'ppsx', pot: 'potx' }[extension];
    return ooxml || fallback ? sniffed(ooxml ? extension : fallback!, 'encrypted') : undefined;
  }
  const word = find('WordDocument');
  if (word) {
    const fib = word.head(32);
    const bits = fib.length >= 12 ? fib.readUInt16LE(10) : 0;
    const old = fib.length >= 4 && fib.readUInt16LE(2) < 0xc1;
    return sniffed(
      bits & 1 ? 'dot' : 'doc',
      bits & 0x100 ? 'encrypted' : undefined,
      macro,
      old && 'legacy',
      !fib.length && 'corrupt',
    );
  }
  const slides = find('PowerPoint Document') ?? find('PP97_DUALSTORAGE') ?? find('PP40');
  if (slides) {
    const user = find('Current User')?.head(20);
    const encrypted = user && user.length >= 16 && user.readUInt32LE(12) === 0xf3d1c4df;
    const format = extension === 'pps' || extension === 'pot' ? extension : 'ppt';
    return sniffed(format, encrypted && 'encrypted', macro, slides.name === 'PP40' && 'legacy');
  }
  const book = find('Workbook') ?? find('Book');
  if (book) {
    const { encrypted, template } = sniffBiff(book.head(1 << 20));
    return sniffed(
      template ? 'xlt' : 'xls',
      encrypted && 'encrypted',
      macro,
      book.name === 'Book' && !find('Workbook') && 'legacy',
    );
  }
  if (find('VisioDocument')) return sniffed(extension === 'vss' || extension === 'vst' ? extension : 'vsd', macro);
  return undefined;
}

/** The start of a text file as a string, whichever Unicode encoding it is in; undefined for binary data. */
export function decodeStart(data: Buffer, limit = 1 << 16): string | undefined {
  const head = data.subarray(0, limit);
  if (head[0] === 0xff && head[1] === 0xfe) return head.toString('utf16le', 2);
  if (head[0] === 0xfe && head[1] === 0xff)
    return Buffer.from(head.subarray(2, 2 + ((head.length - 2) & ~1)))
      .swap16()
      .toString('utf16le');
  const start = head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf ? 3 : 0;
  return head.includes(0) ? undefined : head.toString('utf8', start);
}

function sniffXml(text: string, extension: string): Sniffed | undefined {
  const root = /<(?![?!])([\w.-]+:)?([\w.-]+)([^>]*)/.exec(text);
  if (!root) return undefined;
  const [, , name, attributes = ''] = root;
  if (name === 'document' && text.includes('urn:oasis:names:tc:opendocument:xmlns:office:1.0')) {
    const type =
      /office:mimetype\s*=\s*["']application\/vnd\.oasis\.opendocument\.([a-z-]+)/.exec(attributes)?.[1] ??
      /<office:(text|spreadsheet|presentation)\b/.exec(text)?.[1];
    const format = type && ODF_TYPES[type];
    return format
      ? sniffed({ odt: 'fodt', ott: 'fodt', ods: 'fods', ots: 'fods', odp: 'fodp', otp: 'fodp' }[format]!)
      : undefined;
  }
  if (name === 'Workbook' && text.includes('urn:schemas-microsoft-com:office:spreadsheet')) return sniffed('xml-excel2003');
  if (name === 'wordDocument' && text.includes('schemas.microsoft.com/office/word/2003/wordml')) return sniffed('xml-word2003');
  if (name === 'VisioDocument') return sniffed(extension === 'vsx' || extension === 'vtx' ? extension : 'vdx');
  if (name === 'package' && text.includes('schemas.microsoft.com/office/2006/xmlPackage')) {
    const main = MAIN_TYPES.find(([type]) => text.includes(`"${type}"`))?.[1] ?? 'docx';
    return sniffed(`flat-${{ word: 'docx', sheets: 'xlsx', slides: 'pptx', visio: 'vsdx' }[APP_OF.get(main)!]}`);
  }
  return undefined;
}

/** What a file is, or undefined when it is no office document this lab knows. */
export function sniff(data: Buffer, extension = ''): Sniffed | undefined {
  const delimited = (extension === 'csv' || extension === 'tsv') && data.length > 0 ? sniffed(extension) : undefined;
  if (data.length < 4) return delimited;
  const magic = data.readUInt32BE(0);
  if (magic === 0x504b0304 || magic === 0x504b0506) return sniffZip(data, extension);
  if (magic === 0xd0cf11e0) return sniffCfb(data, extension);
  if (magic === 0x56697369 && data.toString('latin1', 0, 20) === 'Visio (TM) Drawing\r\n' && data[0x24] === 0x14)
    return sniffed(extension === 'vss' || extension === 'vst' ? extension : 'vsd', 'legacy');
  // Word before 6.0, and the workbooks of Excel before 5.0, which had no container.
  if ([0xdba5, 0xdca5, 0x9ba5, 0x31be].includes(magic >>> 16)) return sniffed('doc', 'legacy');
  if ([0x0900, 0x0902, 0x0904, 0x0908].includes(magic >>> 16) && data.readUInt16LE(2) >= 4 && data.readUInt16LE(2) <= 16)
    return sniffed('xls', 'legacy');

  const text = decodeStart(data);
  if (/^\s*\{\\rtf/.test(data.toString('latin1', 0, 64))) return sniffed('rtf');
  // Damaged beyond its signature, but still what a reader of RTF would be given.
  if (extension === 'rtf' && data[0] === 0x7b) return sniffed('rtf', 'corrupt');
  // Text in an encoding without a byte order mark looks binary.
  if (text === undefined) return delimited;
  if (/^\s*</.test(text)) return sniffXml(text, extension) ?? (/^\s*<(\?xml|!doctype|html)/i.test(text) ? undefined : delimited);
  if (/^ID;P/.test(text) || (extension === 'slk' && /^(ID|C|F|B|P);/m.test(text))) return sniffed('slk');
  if (/^\s*TABLE\r?\n\s*0,\s*1/i.test(text)) return sniffed('dif');
  if (text.startsWith('version https://git-lfs')) return undefined;
  if (/^\s*\{[^]*?"type"\s*:\s*"excalidraw(?:\/clipboard)?"/.test(text)) return sniffed('excalidraw');
  return delimited;
}
