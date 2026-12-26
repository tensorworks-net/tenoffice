// What Excel 2007 and later say of a look beside the records of a chart (newer.ts) counts for them only as long as a
// checksum over those records is right (MS-XLS 2.5.236 and 2.5.268): a program that changes the records and does not know of
// the rest leaves it behind. The sum is over a few of their fields, in an order and with sizes of its own.
import { bytesOf, type Reader, type Writer } from '../biff/bytes.ts';
import { checksum } from '../checksum.ts';
import { records } from '../records.ts';
import { NO_LINE } from './looks.ts';
import { AXIS_LOOKS, MARKER } from './newer.ts';
import { C, inside, type Node } from './records.ts';

// ---- lines and areas ----

// The line that comes behind a record with its number.
function lineBehind(node: Node, type: number, number: number): Node | undefined {
  const at = node.children.findIndex((one) => one.type === type && one.data().u16() === number), line = node.children[at + 1];
  return at >= 0 && line?.type === C.LineFormat ? line : undefined;
}

function addLine(out: Writer, line: Node | undefined): void {
  if (!line) return;
  const reader = line.data(), color = reader.u32(), pattern = reader.u16(), width = reader.u16(), flags = reader.u16();
  out.u8(reader.u16()).u8(pattern === NO_LINE ? 0xff : pattern).u8(width + 1).u8(flags & 1).u32(color);
}

// `marker` has the colors for one.
function addArea(out: Writer, node: Node, marker?: Node): void {
  const area = inside(node, C.AreaFormat), exact = inside(node, C.GelFrame);
  if (!area) return;
  const reader = area.data(), front = reader.u32(), back = reader.u32(), pattern = reader.u16(), isAutomatic = (reader.u16() & 1) !== 0;
  if (isAutomatic) return;
  if (exact) addFill(out, exact.data());
  else {
    const own = marker?.data(), border = own?.u32(), inner = own?.u32();
    out.u32(inner ?? front).u32(border ?? back).u8(pattern);
  }
}

// The properties of a fill (MS-ODRAW 2.3.7), and what they are where a file does not say.
const FIRST_FILL = 0x180, SHADE_TYPE = 0x19c, FILL_FLAGS = 0x1bf, BLIP = 0x186, STOPS = 0x197, COMPLEX = 0x8000;
const USUAL: Readonly<Record<number, number>> = {
  0x181: 0xffffff, 0x182: 0x10000, 0x183: 0xffffff, 0x184: 0x10000, 0x185: 0x20000000, [SHADE_TYPE]: 0x40000003, 0x19e: 0xffffffff,
  0x19f: 0xffffffff, 0x1a0: 0x20000000, 0x1a2: 0xffffffff, 0x1a3: 0xffffffff, 0x1a4: 0x20000000, 0x1a6: 0xffffffff, 0x1a7: 0xffffffff,
};
const LAST_FILL = 0x1a7;
const FLAGS = [[0x1bb, 4, true], [0x1bd, 2, true], [0x1be, 1, false]] as const; // their numbers, bits and usual values

function addFill(out: Writer, { data, at, end }: Reader): void {
  const values = new Map<number, number>(), long = new Map<number, Uint8Array>();
  for (const { instance, data: table } of records(data.subarray(at, end))) {
    const view = new DataView(table.buffer, table.byteOffset, table.length);
    let behind = instance * 6;
    for (let i = 0; i < instance; i++) {
      const id = view.getUint16(i * 6, true), value = view.getUint32(i * 6 + 2, true);
      values.set(id & 0x3fff, value);
      if (id & COMPLEX) long.set(id & 0x3fff, table.subarray(behind, behind += value));
    }
  }
  for (let id = FIRST_FILL; id <= LAST_FILL; id++) {
    if (id === SHADE_TYPE + 1) continue;
    const more = long.get(id);
    out.u32(id);
    if (more?.length) out.bytes(id === BLIP ? more.subarray(8, 24) : id === STOPS ? more.subarray(6) : more); // of a picture its digest
    else out.u32(values.get(id) ?? USUAL[id] ?? 0);
  }
  const flags = values.get(FILL_FLAGS) ?? 0;
  for (const [id, bit, usual] of FLAGS) out.u32(id).u32(Number(flags & (bit << 16 << 2) ? (flags & (bit << 2)) !== 0 : usual));
}

const CONNECTING = [0, 1, 3, 2];          // the lines of a plot, as their own record counts them
// The bytes for the look `of` something (AXIS_LOOKS, PLOT_LOOKS, MARKER) in the node.
export function shapeData(node: Node, of: number): Uint8Array {
  return bytesOf((out) => {
    if (node.type === C.Axis) {
      addLine(out, lineBehind(node, C.AxisLine, of));
      if (of === AXIS_LOOKS.wall) addArea(out, node);
    } else if (node.type === C.ChartFormat) addLine(out, lineBehind(node, C.CrtLine, CONNECTING[of]!));
    else if (node.type === C.DataFormat && of === MARKER) addArea(out, node, inside(node, C.MarkerFormat));
    else {
      addLine(out, inside(node, C.LineFormat));
      addArea(out, node);
    }
  });
}

export const shapeChecksum = (node: Node, of: number): number => checksum(shapeData(node, of));

// ---- text ----

// Where the text of a node says how it looks: its own, or that of the whole chart.
const PIXELS = 20 * 72 / 96;               // twips in one
export function textData(text: Node | undefined, font: Uint8Array | undefined): Uint8Array {
  return bytesOf((out) => {
    if (font) {
      const view = new DataView(font.buffer, font.byteOffset, font.length), height = view.getUint16(0, true), flags = view.getUint16(2, true);
      const weight = view.getUint16(6, true), script = view.getUint16(8, true), [underline = 0, family = 0, charset = 0] = font.subarray(10, 13);
      const count = font[14]!, wide = font[15]! & 1;
      for (let i = 0; i < count; i++) out.u16(wide ? view.getUint16(16 + i * 2, true) : font[16 + i]!);
      const bits = (weight > 400 ? 1 : 0) | (flags & 2) | (underline ? 4 : 0) | (flags & 0x10 ? 8 : 0) | (flags & 0x20 ? 16 : 0)
        | (flags & 0x40 ? 32 : 0) | (flags & 0x80 ? 64 : 0) | (flags & 8 ? 128 : 0) | 0x100 | (height / PIXELS < 6 ? 0x200 : 0);
      out.u32(height).u16(bits).u16(weight).u16(script).u8(underline).u8(family).u8(charset).u8(0).u32(view.getUint16(4, true));
    }
    if (!text) return;
    const reader = text.data(), across = reader.u8(), down = reader.u8(), mode = reader.u16(), more = reader.skip(24).u16() >> 14;
    out.u32(mode === 1 ? 0x10d : 0x20d).u8(reader.u16()).u32(across).u32(down).u8(more);
  });
}
