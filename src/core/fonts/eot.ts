// Embedded OpenType, how fonts are put into files that are no packages (www.w3.org/submissions/EOT): a header with what
// the font is called and what it looks like, and the font, which may be packed. sfnt.ts takes the font out.
import type { Media } from '../document/document.ts';
import { bytes, concat, utf16 } from '../package/bytes.ts';
import { provide } from './extras.ts';
import { unpackMtx } from './mtx.ts';
import { FontError, openFonts, unwrapFont, viewOf } from './sfnt.ts';
import { readNames } from './tables.ts';

export interface EotFont {
  readonly bold: boolean;
  readonly italic: boolean;
  readonly data: Uint8Array<ArrayBuffer>;  // the font as a file of its own
}

const HEADER = 82, MAGIC = 0x504c, VERSION = 0x00020001, BOLD = 600, ITALIC_AT = 27, WEIGHT_AT = 28, MAGIC_AT = 34;

// Those that stand one after the other: the faces of a family. Ends where there is no font any more, or a damaged one.
export function* readEots(data: Uint8Array): Generator<EotFont> {
  provide({ unpack: unpackMtx });
  const view = viewOf(data);
  for (let at = 0; at + HEADER < data.length && view.getUint16(at + MAGIC_AT, true) === MAGIC;) {
    const size = view.getUint32(at, true), end = at + size;
    if (size < HEADER || end > data.length) return;
    yield {
      bold: view.getUint32(at + WEIGHT_AT, true) >= BOLD, italic: data[at + ITALIC_AT] !== 0,
      data: unwrapFont(data.subarray(at, end)),
    };
    at = end;
  }
}

export const EOT_FILE = 'application/x-fontdata'; // the type of these files in packages

// A font of a document as PowerPoint takes it, whatever it came as. Undefined if it is damaged.
export function packedFont({ type, data }: Media): Uint8Array | undefined {
  try {
    return type === EOT_FILE ? data : writeEot(data);
  } catch (error) {
    if (error instanceof RangeError || error instanceof FontError) return undefined;
    throw error;
  }
}

const NO_TABLE = new Uint8Array(128);

// The font as it is, not packed.
export function writeEot(file: Uint8Array): Uint8Array<ArrayBuffer> {
  provide({ unpack: unpackMtx });
  const font = unwrapFont(file), [sfnt] = openFonts(font), { family, style, full } = readNames(sfnt!);
  const table = (tag: string): DataView => viewOf(concat([sfnt!.table(tag) ?? NO_TABLE, NO_TABLE]));
  const os2 = table('OS/2'), head = table('head'), selection = os2.getUint16(62);
  const numbers = (from: number, count: number): number[] => Array.from({ length: count }, (_, i) => os2.getUint32(from + 4 * i));
  const names = concat([family, style, '', full, ''].flatMap((name) => [bytes('u2', 0, name.length * 2), utf16(name)]));
  return concat([
    bytes('u4', 80 + names.length + font.length, font.length, VERSION, 0), new Uint8Array(os2.buffer, 32, 10), bytes(
      'u1 u1 u4 u2 u2', 1, selection & 1, os2.getUint16(4), os2.getUint16(8), MAGIC,
    ),
    bytes('u4', ...numbers(42, 4), ...numbers(78, 2), head.getUint32(8), 0, 0, 0, 0), names, font,
  ]);
}
