// What a document says about the fonts it uses: what to take for one that is missing, and those that are in its file.
//
//   const own = fontsFor(document, fonts);    // for its layout and for painting it
//
// A browser needs those in the file before that: `await addDocumentFonts(document)`.
import type { FontInfo, OfficeDocument } from '../document/document.ts';
import { entryOf } from '../entries.ts';
import { crc32 } from '../package/checksum.ts';
import { addFace, facesHere, type FaceSet } from './faces.ts';
import type { Fonts } from './fonts.ts';
import { extra, loadExtra } from './extras.ts';
import { FontError, isPackedEot, unwrapFont } from './sfnt.ts';
import { canonicalName, type EastAsianScript, type FontHint, type FontKind, kindByPanose, plain } from './substitutes.ts';

export interface DocumentFonts {
  readonly hints: ReadonlyMap<string, FontHint>;                    // by family, in small letters
  readonly embedded: ReadonlyMap<string, readonly EmbeddedFace[]>;
  readonly instead?: string;                                         // of one that nobody knows
}

// Named as `FontFace` wants it. The family has a name of its own: another document may have the same with other letters.
export interface EmbeddedFace {
  readonly family: string;
  readonly weight: 'normal' | 'bold';
  readonly style: 'normal' | 'italic';
  // Unpacked when it is first asked for. Empty if it is damaged, or if what unpacks it has not been loaded yet.
  readonly data: Uint8Array<ArrayBuffer>;
  readonly isPacked: boolean;
}

type Source = Pick<OfficeDocument, 'fonts' | 'media'> & { readonly slides?: unknown };

// PowerPoint 2021 takes Calibri for every font that is not there, whatever kind the file says it is (asked with 14 names, 7 kinds each).
const FOR_SLIDES: DocumentFonts = { hints: new Map(), embedded: new Map(), instead: 'Calibri' };

// `Fonts` for one document. They share what they know with those for all, and are the same object if the document says
// nothing, or nothing new since the last time.
export function fontsFor(document: Source, fonts: Fonts): Fonts {
  const own = documentFonts(document);
  return (own && fonts.with?.(own)) ?? fonts;
}

// Gives the browser the fonts in the file, once. For those that it refuses others will stand in.
export async function addDocumentFonts(document: Source, faces: FaceSet | undefined = facesHere()): Promise<void> {
  await Promise.all([...documentFonts(document)?.embedded.values() ?? []].flat().map(async (face) => {
    if (!faces || added.has(face)) return;
    added.add(face);
    if (face.isPacked) await loadExtra('unpack');
    const { family, data, weight, style } = face;
    try { await addFace(faces, family, data, { weight, style }); } catch (error) { console.warn(`The browser refuses ${family}`, error); }
  }));
}
const added = new WeakSet<EmbeddedFace>();

const known = new WeakMap<object, { readonly own: DocumentFonts | undefined }>();

export function documentFonts({ fonts, media, slides }: Source): DocumentFonts | undefined {
  const usual = slides ? FOR_SLIDES : undefined;
  if (!fonts) return usual;
  let found = known.get(fonts);
  if (!found) known.set(fonts, (found = { own: collect(fonts, media, usual) }));
  return found.own;
}

function collect(fonts: Readonly<Record<string, FontInfo>>, media: Source['media'], usual: DocumentFonts | undefined): DocumentFonts | undefined {
  const hints = new Map<string, FontHint>(), embedded = new Map<string, readonly EmbeddedFace[]>();
  for (const [name, info] of Object.entries(fonts)) {
    const hint = hintOf(name, info), faces = facesOf(name, info, media);
    if (hint) hints.set(plain(name), hint);
    if (faces.length) embedded.set(plain(name), faces);
  }
  return hints.size || embedded.size ? { ...usual, hints, embedded } : usual;
}

// ---- hints ----

const KINDS: Readonly<Partial<Record<NonNullable<FontInfo['family']>, FontKind>>> = {
  roman: 'serif', swiss: 'sans', script: 'script',
};
const SYMBOLS = 0x02;
const SCRIPTS: Readonly<Record<number, EastAsianScript>> = {
  0x80: 'Jpan', 0x81: 'Hang', 0x82: 'Hang', 0x86: 'Hans', 0x88: 'Hant',
  0x4e: 'Jpan', 0x4f: 'Hang', 0x50: 'Hans', 0x51: 'Hant',     // those of the Macintosh
};

function hintOf(name: string, { alternative, panose = '', charset, family, pitch }: FontInfo): FontHint | undefined {
  const characters = Number.parseInt(charset ?? '', 16), script = SCRIPTS[characters];
  const alternatives = (alternative ?? '').split(/[,;]/).map((other) => other.trim())
    .filter((other) => other && canonicalName(other) !== canonicalName(name));
  // Fonts of East Asia are of one width, or say so, without looking like a typewriter's.
  const isMono = !script && (pitch === 'fixed' || (family === 'modern' && pitch !== 'variable'));
  const kind = characters === SYMBOLS
    ? 'symbol'
    : kindByPanose((panose.match(/../g) ?? []).map((byte) => Number.parseInt(byte, 16)))
    ?? (isMono ? 'mono' : family && KINDS[family]);
  return alternatives.length || kind || script
    ? { ...(alternatives.length && { alternatives }), ...(kind && { kind }), ...(script && { script }) } : undefined;
}

// ---- fonts in the file ----

const SLOTS = [['regular', 'normal', 'normal'], ['bold', 'bold', 'normal'], ['italic', 'normal', 'italic'],
  ['boldItalic', 'bold', 'italic']] as const;

function facesOf(name: string, { embedded = {} }: FontInfo, media: Source['media']): EmbeddedFace[] {
  const files = SLOTS.flatMap(([slot, weight, style]) => {
    const file = entryOf(media, embedded[slot] ?? '')?.data;
    return file ? [{ weight, style, file }] : [];
  });
  const mark = files.reduce((sum, { file }) => (sum ^ crc32(file)) >>> 0, 0).toString(16).padStart(8, '0');
  return files.map(({ weight, style, file }) => {
    let data: Uint8Array<ArrayBuffer> | undefined;
    const isPacked = isPackedEot(file);
    return { family: `${name} ${mark}`, weight, style, isPacked, get data() { return data ?? (isPacked && !extra('unpack') ? new Uint8Array() : (data = unpacked(file))); } };
  });
}

function unpacked(file: Uint8Array): Uint8Array<ArrayBuffer> {
  try {
    return unwrapFont(file);
  } catch (error) {
    if (error instanceof FontError || error instanceof RangeError) return new Uint8Array();
    throw error;
  }
}
