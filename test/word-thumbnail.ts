// Where Word has put the text of a first page, as it says itself: the preview that some files have in them is a metafile, in
// which each piece of a line is written at its baseline. Coordinates there are whole pixels of 1/96 inch, and in files of
// Word 2007 of 1/600. The scenes that src/core/image makes of metafiles are fitted to the page, so the records are read here.
import { Package } from '../src/core/package/opc.ts';
import { glyphText, symbolCharacters } from '../src/core/image/charsets.ts';
import { isEmf } from '../src/core/image/emf-header.ts';
import { Reader } from '../src/core/image/reader.ts';
import { embedded } from '../src/core/image/wmf.ts';
import type { Fonts } from '../src/core/fonts/fonts.ts';
import { IDENTITY, multiply, transformPoint, type Matrix } from '../src/core/paint/scene.ts';

export interface WordText {
  readonly text: string;
  readonly x: number;                      // points, from the corner of the page
  readonly y: number;                      // of the baseline
  readonly end: number;                    // where the next letter would be
  readonly size: number;
  readonly font: string;
  readonly turned: boolean;
}
export interface WordPage {
  readonly unit: number;                   // what the places are rounded to, in points
  readonly texts: readonly WordText[];     // in the order they were drawn in
}

const WINDOW_EXTENT = 9, WINDOW_ORIGIN = 10, VIEW_EXTENT = 11, VIEW_ORIGIN = 12, ALIGN = 22, SAVE = 33, RESTORE = 34, SET_WORLD = 35, CHANGE_WORLD = 36,
  SELECT = 37, DELETE = 40, FONT = 82, TEXT = 84, SMALL_TEXT = 108;
const GLYPHS = 0x10, NO_RECT = 0x100, ONE_BYTE = 0x200, WITH_Y = 0x2000, ON_BASELINE = 24, SYMBOLS = 2;
const PER_INCH = [96, 120, 144, 192, 300, 600, 720, 1200, 1440];

interface Font { readonly size: number; readonly family: string; readonly charset: number; readonly turned: boolean }
interface State { window: [number, number]; origin: [number, number]; view: [number, number]; viewOrigin: [number, number]; world: Matrix; font?: Font; align: number }

export function wordPage(data: Uint8Array, pageWidth: number, fonts: Fonts): WordPage | undefined {
  const source = Package.read(data), name = source.names.find((part) => /thumbnail\.[ew]mf$/i.test(part)), found = name && source.data(name);
  const picture = found && (isEmf(found) ? found : embedded(found));
  return picture ? textsOf(picture, pageWidth, fonts) : undefined;
}

function textsOf(data: Uint8Array, pageWidth: number, fonts: Fonts): WordPage | undefined {
  const tools = new Map<number, Font>(), saved: State[] = [], texts: Omit<WordText, 'end'>[] = [], ends: number[] = [];
  let state: State = { window: [1, 1], origin: [0, 0], view: [1, 1], viewOrigin: [0, 0], world: IDENTITY, align: 0 }, page: Matrix | undefined, unit = 0;
  // From the coordinates of a record to pixels of the picture.
  const placed = (world = state.world): Matrix => {
    const { window, origin, view, viewOrigin } = state, across = view[0] / window[0], down = view[1] / window[1];
    return multiply([across, 0, 0, down, viewOrigin[0] - origin[0] * across, viewOrigin[1] - origin[1] * down], world);
  };
  const put = (x: number, y: number, text: string, advance: number | undefined): void => {
    if (!page) {
      page = placed(IDENTITY);
      const perInch = (Math.abs(state.window[0]) / pageWidth) * 72;
      unit = 72 / PER_INCH.reduce((best, one) => (Math.abs(one - perInch) < Math.abs(best - perInch) ? one : best));
    }
    const own = placed(), at = transformPoint(own, x, y), toPage = (value: number, axis: 0 | 1): number => ((value - page![axis + 4]!) / page![axis * 3]!) * unit;
    const { font } = state, height = (Math.hypot(own[2], own[3]) / Math.abs(page[3])) * (font?.size ?? 0) * unit;
    texts.push({ text, x: toPage(at[0], 0), y: toPage(at[1], 1), size: height, font: font?.family ?? '', turned: Math.abs(own[1]) > 1e-6 || own[3] / page[3] <= 0 || font?.turned === true || (state.align & ON_BASELINE) !== ON_BASELINE });
    ends.push(advance === undefined ? NaN : toPage(transformPoint(own, x + advance, y)[0], 0));
  };
  const shown = (bytes: Uint8Array, options: number): string => {
    let text = new TextDecoder('utf-16le').decode(bytes);
    if (options & GLYPHS) text = glyphText(text, state.font?.family ?? '', fonts);
    return state.font?.charset === SYMBOLS ? symbolCharacters(text) : text;
  };
  const pair = (reader: Reader): [number, number] => [reader.i32(), reader.i32()], matrix = (reader: Reader): Matrix => [reader.f32(), reader.f32(), reader.f32(), reader.f32(), reader.f32(), reader.f32()];
  const play: Readonly<Record<number, (reader: Reader) => void>> = {
    [WINDOW_EXTENT]: (reader) => { state.window = pair(reader); },
    [WINDOW_ORIGIN]: (reader) => { state.origin = pair(reader); },
    [VIEW_EXTENT]: (reader) => { state.view = pair(reader); },
    [VIEW_ORIGIN]: (reader) => { state.viewOrigin = pair(reader); },
    [ALIGN]: (reader) => { state.align = reader.u32(); },
    [SAVE]: () => { saved.push({ ...state }); },
    [RESTORE]: (reader) => {
      const which = reader.i32(), at = which < 0 ? saved.length + which : which - 1;
      if (saved[at]) { state = saved[at]; saved.length = at; }
    },
    [SET_WORLD]: (reader) => { state.world = matrix(reader); },
    [CHANGE_WORLD]: (reader) => {
      const change = matrix(reader), how = reader.u32();
      state.world = how === 1 ? IDENTITY : how === 2 ? multiply(state.world, change) : how === 3 ? multiply(change, state.world) : change;
    },
    [SELECT]: (reader) => { state.font = tools.get(reader.u32()) ?? state.font; },
    [DELETE]: (reader) => { tools.delete(reader.u32()); },
    [FONT]: (reader) => {
      const which = reader.u32(), height = reader.i32(), angle = reader.skip(4).i32(), charset = reader.skip(11).u8();
      const [family = ''] = new TextDecoder('utf-16le').decode(reader.skip(4).bytes(64)).split('\0');
      tools.set(which, { size: Math.abs(height), family, charset, turned: angle !== 0 });
    },
    [TEXT]: (reader) => {
      const [x, y] = pair(reader.seek(36)), length = reader.u32(), offset = reader.u32(), options = reader.u32(), distances = reader.skip(16).u32();
      const step = options & WITH_Y ? 2 : 1, given = distances ? reader.seek(distances).list(length * step, 4, () => reader.i32()).filter((_, i) => i % step === 0) : undefined;
      put(x, y, shown(reader.seek(offset).bytes(length * 2), options), given?.reduce((sum, one) => sum + one, 0));
    },
    [SMALL_TEXT]: (reader) => {
      const [x, y] = pair(reader), length = reader.u32(), options = reader.u32();
      reader.skip(options & NO_RECT ? 12 : 28);
      put(x, y, options & ONE_BYTE ? String.fromCharCode(...reader.bytes(length)) : shown(reader.bytes(length * 2), options), undefined);
    },
  };
  for (const file = new Reader(data); file.left >= 8; ) {
    const type = file.u32(), size = file.u32();
    if (size < 8 || size - 8 > file.left) break;
    file.at -= 8;
    const record = file.sub(size);
    try { play[type]?.(record.skip(8)); } catch (error) { if (!(error instanceof RangeError)) throw error; }
  }
  return texts.length ? { unit, texts: texts.map((text, i) => ({ ...text, end: ends[i]! })) } : undefined;
}
