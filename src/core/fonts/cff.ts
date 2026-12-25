// The outlines of OpenType fonts with PostScript glyphs, the 'CFF ' table: an index of little programs that draw cubic
// curves (Type 2 charstrings, Adobe technical notes 5176 and 5177).
import type { PathCommand } from '../paint/scene.ts';
import { FontError, viewOf } from './sfnt.ts';

// A list of byte strings, and where it ends.
export interface Index {
  readonly items: readonly Uint8Array[];
  readonly end: number;
}

export type Dict = ReadonlyMap<number, readonly number[]>; // operators of two bytes are 1200 + the second

export const TOP = { charset: 15, encoding: 16, charStrings: 17, private: 18, fontMatrix: 1207, registry: 1230, fdArray: 1236,
  fdSelect: 1237 } as const;
const SUBROUTINES = 19;

export function readIndex(data: Uint8Array, at: number): Index {
  const view = viewOf(data), count = view.getUint16(at);
  if (!count) return { items: [], end: at + 2 };
  const size = view.getUint8(at + 2), base = at + 3 + (count + 1) * size - 1;
  if (size < 1 || size > 4) throw new FontError('Damaged CFF index');
  const offset = (i: number): number => {
    let value = 0;
    for (let j = 0, from = at + 3 + i * size; j < size; j++) value = value * 256 + view.getUint8(from + j);
    return base + value;
  };
  return { items: Array.from({ length: count }, (_, i) => data.subarray(offset(i), offset(i + 1))), end: offset(count) };
}

export function readDict(data: Uint8Array): Dict {
  const dict = new Map<number, readonly number[]>();
  let operands: number[] = [];
  for (let at = 0; at < data.length; ) {
    const byte = data[at++]!;
    if (byte <= 21) {
      dict.set(byte === 12 ? 1200 + data[at++]! : byte, operands);
      operands = [];
    } else if (byte === 28) { operands.push(((data[at]! << 24) | (data[at + 1]! << 16)) >> 16); at += 2; }
    else if (byte === 29) {
      operands.push((data[at]! << 24) | (data[at + 1]! << 16) | (data[at + 2]! << 8) | data[at + 3]!);
      at += 4;
    }
    else if (byte === 30) {
      let text = '';
      for (let done = false; !done && at < data.length; at++) {
        for (const nibble of [data[at]! >> 4, data[at]! & 15]) {
          if (nibble === 15) { done = true; break; }
          text += nibble < 10 ? nibble : ['.', 'e', 'e-', '', '-'][nibble - 10] ?? '';
        }
      }
      operands.push(Number(text) || 0);
    } else if (byte >= 32 && byte <= 246) operands.push(byte - 139);
    else if (byte >= 247 && byte <= 250) operands.push((byte - 247) * 256 + data[at++]! + 108);
    else if (byte >= 251 && byte <= 254) operands.push(-(byte - 251) * 256 - data[at++]! - 108);
  }
  return dict;
}

interface Subroutines { readonly local: readonly Uint8Array[]; readonly global: readonly Uint8Array[] }
export interface Calls { readonly local: Set<number>; readonly global: Set<number> } // the numbers of subroutines

export interface CffTable {
  readonly data: Uint8Array;
  readonly names: Index;
  readonly tops: Index;
  readonly strings: Index;
  readonly globals: Index;
  readonly top: Dict;
  readonly charStrings: readonly Uint8Array[];
  readonly isCid: boolean;
  outline(glyph: number, calls?: Calls): PathCommand[]; // in the units of the font, y upwards. `calls` gets what it takes to draw it
  fontOf(glyph: number): number;           // which of the fonts within a CID font it is of
}

export function readCff(data: Uint8Array): CffTable {
  const names = readIndex(data, data[2]!), tops = readIndex(data, names.end), strings = readIndex(data, tops.end),
    globals = readIndex(data, strings.end);
  if (!tops.items[0]) throw new FontError('Damaged CFF table');
  const top = readDict(tops.items[0]), at = top.get(TOP.charStrings)?.[0];
  if (!at) throw new FontError('CFF table without glyphs');
  const charStrings = readIndex(data, at).items;
  const localsOf = (dict: Dict): readonly Uint8Array[] => {
    const [size, start] = dict.get(TOP.private) ?? [];
    if (!size || !start) return [];
    const offset = readDict(data.subarray(start, start + size)).get(SUBROUTINES)?.[0];
    return offset ? readIndex(data, start + offset).items : [];
  };
  const isCid = top.has(TOP.registry), array = top.get(TOP.fdArray)?.[0], select = top.get(TOP.fdSelect)?.[0];
  const locals = isCid && array ? readIndex(data, array).items.map((item) => localsOf(readDict(item))) : [localsOf(top)];
  const fontOf = isCid && select ? readSelect(data, select) : () => 0;
  return {
    data, names, tops, strings, globals, top, charStrings, isCid, fontOf,
    outline(glyph, calls) {
      const program = charStrings[glyph];
      return program ? run(program, { local: locals[fontOf(glyph)] ?? [], global: globals.items }, calls) : [];
    },
  };
}

// Which of the fonts within a CID font a glyph is of.
function readSelect(data: Uint8Array, at: number): (glyph: number) => number {
  if (data[at] === 0) return (glyph) => data[at + 1 + glyph] ?? 0;
  const view = viewOf(data), count = view.getUint16(at + 1);
  return (glyph) => {
    let low = 0, high = count - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (view.getUint16(at + 3 + 3 * middle) <= glyph) low = middle;
      else high = middle - 1;
    }
    return view.getUint8(at + 5 + 3 * low);
  };
}

// The most that a glyph may take: a damaged font can have programs that call each other without end.
const MAX_CALLS = 10, MAX_STEPS = 400_000, MAX_STACK = 600;

// What is added to the number of a subroutine to call it, so that most numbers are short. It depends on how many there are.
export const biasOf = (count: number): number => (count < FEW ? 107 : count < MANY ? 1131 : 32768);
export const FEW = 1240, MANY = 33900;

function run(program: Uint8Array, { local, global }: Subroutines, calls?: Calls): PathCommand[] {
  const path: PathCommand[] = [], stack: number[] = [], memory: number[] = [];
  let x = 0, y = 0, hints = 0, open = false, started = false, steps = 0;
  const move = (dx: number, dy: number): void => {
    if (open) path.push(['Z']);
    open = true;
    path.push(['M', (x += dx), (y += dy)]);
  };
  const lineTo = (dx: number, dy: number): void => void path.push(['L', (x += dx), (y += dy)]);
  const curve = (dx1: number, dy1: number, dx2: number, dy2: number, dx3: number, dy3: number): void => {
    const x1 = x + dx1, y1 = y + dy1, x2 = x1 + dx2, y2 = y1 + dy2;
    path.push(['C', x1, y1, x2, y2, (x = x2 + dx3), (y = y2 + dy3)]);
  };
  // The first operator that clears the stack may have the glyph's width under its operands.
  const dropWidth = (operands: number, even = false): void => {
    if (!started && (even ? stack.length % 2 === 1 : stack.length > operands)) stack.shift();
    started = true;
  };
  const stems = (): void => { dropWidth(0, true); hints += stack.length >> 1; stack.length = 0; };

  function execute(code: Uint8Array, depth: number): boolean {  // whether the glyph is finished
    for (let at = 0; at < code.length; ) {
      if (++steps > MAX_STEPS || stack.length > MAX_STACK) return true;
      const op = code[at++]!;
      if (op >= 32 || op === 28) {
        if (op === 28) { stack.push(((code[at]! << 24) | (code[at + 1]! << 16)) >> 16); at += 2; }
        else if (op <= 246) stack.push(op - 139);
        else if (op <= 250) stack.push((op - 247) * 256 + code[at++]! + 108);
        else if (op <= 254) stack.push(-(op - 251) * 256 - code[at++]! - 108);
        else { stack.push(((code[at]! << 24) | (code[at + 1]! << 16) | (code[at + 2]! << 8) | code[at + 3]!) / 65536); at += 4; }
        continue;
      }
      switch (op) {
        case 1: case 3: case 18: case 23: stems(); break;                     // hstem, vstem, hstemhm, vstemhm
        case 19: case 20: stems(); at += (hints + 7) >> 3; break;             // hintmask, cntrmask
        case 21: dropWidth(2); move(stack[0]!, stack[1]!); stack.length = 0; break;
        case 22: dropWidth(1); move(stack[0]!, 0); stack.length = 0; break;
        case 4: dropWidth(1); move(0, stack[0]!); stack.length = 0; break;
        case 5: for (let i = 0; i + 1 < stack.length; i += 2) lineTo(stack[i]!, stack[i + 1]!); stack.length = 0; break;
        case 6: case 7: for (let i = 0; i < stack.length; i++) if ((op === 6) === (i % 2 === 0)) lineTo(stack[i]!, 0);
          else lineTo(0, stack[i]!); stack.length = 0; break;
        case 8: case 24: {                                                    // rrcurveto, rcurveline
          let i = 0;
          for (; i + 5 < stack.length; i += 6)
            curve(stack[i]!, stack[i + 1]!, stack[i + 2]!, stack[i + 3]!, stack[i + 4]!, stack[i + 5]!);
          if (op === 24) lineTo(stack[i]!, stack[i + 1]!);
          stack.length = 0;
          break;
        }
        case 25: {                                                            // rlinecurve
          let i = 0;
          for (; i + 7 < stack.length; i += 2) lineTo(stack[i]!, stack[i + 1]!);
          curve(stack[i]!, stack[i + 1]!, stack[i + 2]!, stack[i + 3]!, stack[i + 4]!, stack[i + 5]!);
          stack.length = 0;
          break;
        }
        case 26: case 27: {                                                   // vvcurveto, hhcurveto
          let i = stack.length % 4 ? 1 : 0, first = i ? stack[0]! : 0;
          for (; i + 3 < stack.length; i += 4, first = 0) {
            if (op === 26) curve(first, stack[i]!, stack[i + 1]!, stack[i + 2]!, 0, stack[i + 3]!);
            else curve(stack[i]!, first, stack[i + 1]!, stack[i + 2]!, stack[i + 3]!, 0);
          }
          stack.length = 0;
          break;
        }
        case 30: case 31: {                                                   // vhcurveto, hvcurveto
          for (let i = 0, across = op === 31; i + 3 < stack.length; i += 4, across = !across) {
            const last = stack.length - i === 5 ? stack[i + 4]! : 0;
            if (across) curve(stack[i]!, 0, stack[i + 1]!, stack[i + 2]!, last, stack[i + 3]!);
            else curve(0, stack[i]!, stack[i + 1]!, stack[i + 2]!, stack[i + 3]!, last);
          }
          stack.length = 0;
          break;
        }
        case 10: case 29: {                                                   // callsubr, callgsubr
          const list = op === 10 ? local : global, number = stack.pop()! + biasOf(list.length), called = list[number];
          if (called) calls?.[op === 10 ? 'local' : 'global'].add(number);
          if (called && depth < MAX_CALLS && execute(called, depth + 1)) return true;
          break;
        }
        case 11: return false;
        case 14:
          // four operands would be an accented letter, long out of use
          dropWidth(0);
          if (open) path.push(['Z']);
          open = false;
          return true;
        case 12: extended(code[at++]!); break;
        default: stack.length = 0;
      }
    }
    return false;
  }

  function extended(op: number): void {
    const s = stack;
    switch (op) {
      // hflex
      case 34: curve(s[0]!, 0, s[1]!, s[2]!, s[3]!, 0); curve(s[4]!, 0, s[5]!, -s[2]!, s[6]!, 0); s.length = 0; return;
      // flex
      case 35: curve(s[0]!, s[1]!, s[2]!, s[3]!, s[4]!, s[5]!); curve(s[6]!, s[7]!, s[8]!, s[9]!, s[10]!, s[11]!); s.length = 0;
        return;
      // hflex1
      case 36: curve(s[0]!, s[1]!, s[2]!, s[3]!, s[4]!, 0); curve(s[5]!, 0, s[6]!, s[7]!, s[8]!, -(s[1]! + s[3]! + s[7]!));
        s.length = 0; return;
      // flex1
      case 37: {
        const dx = s[0]! + s[2]! + s[4]! + s[6]! + s[8]!, dy = s[1]! + s[3]! + s[5]! + s[7]! + s[9]!,
          across = Math.abs(dx) > Math.abs(dy);
        curve(s[0]!, s[1]!, s[2]!, s[3]!, s[4]!, s[5]!);
        curve(s[6]!, s[7]!, s[8]!, s[9]!, across ? s[10]! : -dx, across ? -dy : s[10]!);
        s.length = 0;
        return;
      }
    }
    const b = s.pop() ?? 0;
    const two = (result: (a: number, b: number) => number): void => void s.push(result(s.pop() ?? 0, b));
    switch (op) {
      case 3: two((a) => Number(a !== 0 && b !== 0)); break;
      case 4: two((a) => Number(a !== 0 || b !== 0)); break;
      case 5: s.push(Number(b === 0)); break;
      case 9: s.push(Math.abs(b)); break;
      case 10: two((a) => a + b); break;
      case 11: two((a) => a - b); break;
      case 12: two((a) => a / b); break;
      case 14: s.push(-b); break;
      case 15: two((a) => Number(a === b)); break;
      case 18: break;                                                                                  // drop
      case 20: memory[b] = s.pop() ?? 0; break;                                                        // put
      case 21: s.push(memory[b] ?? 0); break;                                                          // get
      case 22: { const v1 = s.pop() ?? 0, s2 = s.pop() ?? 0, s1 = s.pop() ?? 0; s.push(v1 <= b ? s1 : s2); break; } // ifelse
      case 23: s.push(b, 0.5); break;                                                                  // random
      case 24: two((a) => a * b); break;
      case 26: s.push(Math.sqrt(b)); break;
      case 27: s.push(b, b); break;                                                                    // dup
      case 28: { const a = s.pop() ?? 0; s.push(b, a); break; }                                        // exch
      case 29: s.push(s.at(-1 - Math.max(0, b)) ?? 0); break;                                          // index
      // roll
      case 30: { const count = s.pop() ?? 0;
        if (count > 0) { const part = s.splice(-count), by = ((b % count) + count) % count;
        s.push(...part.slice(count - by), ...part.slice(0, count - by)); } break; }
    }
  }

  execute(program, 0);
  if (open) path.push(['Z']);
  return path;
}
