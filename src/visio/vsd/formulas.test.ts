import { expect, test } from 'vitest';
import { bytesOf, type Writer } from '../../core/ole/biff/bytes.ts';
import { constantIn, curveAt, readFormula, type Names } from './formulas.ts';

const NAMES: Names = { isWide: true, isOld: false, sheet: 7, nameOf: (number) => ['Margin', 'Weight'][number] };
const said = (write: (out: Writer) => Writer, names = NAMES): string | undefined => readFormula(bytesOf((out) => { write(out).u8(0xfe); }), names);
const width = (out: Writer): Writer => out.u8(0x75).u32(0x60000002), number = (out: Writer, value: number, unit = 0x20): Writer => out.u8(unit).f64(value), text = (out: Writer, letters: string): Writer => out.u8(0x60).u8(letters.length).utf16(`${letters}\0`);

test('what is worked out stands before what is done with it', () => {
  expect(said((out) => number(width(out), 0.5).u8(0x05))).toBe('Width*0.5');
  expect(said((out) => number(number(width(out), 5, 0x46).u8(0x04).u8(0xe4), 2).u8(0x06).u8(0x7a).u32(0x40000041))).toBe('GUARD((Width-127MM)/2)');
  expect(said((out) => number(out, 0.25, 0x21).u8(0x13))).toBe('-25%');
  expect(said((out) => text(out, 'say "x"'))).toBe('"say ""x"""');
});

test('text literals and constants use the same regional encoding as the rest of an ANSI drawing', () => {
  const names = { ...NAMES, isWide: false, charset: 204 };
  const bytes = bytesOf((out) => out.u8(0x60).u8(3).latin('\xcc\xe8\xf0\0').u8(0xfe));
  expect(readFormula(bytes, names)).toBe('"Мир"');
  expect(constantIn(bytes, names)).toEqual({ value: 'Мир' });
});

test('inch marks and other quoted text in binary tokens are already escaped', () => {
  const suffix = '\\""';
  expect(said((out) => text(width(out), suffix).u8(0x08))).toBe('Width&"\\"""');
  const single = bytesOf((out) => text(out, '1 ft 8""').u8(0xfe));
  expect(constantIn(single, NAMES)).toEqual({ value: '1 ft 8"' });
  const list = '""One"" and """"';
  const long = bytesOf((out) => out.u8(0x69).u32(list.length).latin(list + '\0').u8(0xfe));
  const narrow = { ...NAMES, isWide: false };
  expect(readFormula(long, narrow)).toBe(`"${list}"`);
  expect(constantIn(long, narrow)).toEqual({ value: '"One" and ""' });
});

test('functions with a fixed number of arguments, and those that say how many they have', () => {
  expect(said((out) => number(width(out), 1).u8(0x7b).u32(2).u32(0x40000009))).toBe('MAX(Width,1)');
  expect(said((out) => number(number(width(out).u8(0xa0).u32(9), 1).u8(0xa1).u32(9), 2).u8(0x90))).toBe('IF(Width,1,2)');
  expect(said((out) => width(out).u8(0x7b).u32(2).u32(0x40000009))).toBeUndefined(); // there is only one
  expect(said((out) => out.u8(0x7a).u32(0x40ffffff))).toBeUndefined();               // which nobody knows
});

test('data graphics and themes can name a master by its unique ID', () => {
  const id = Uint8Array.of(0xb4, 0x10, 0x16, 0x4c, 6, 0, 0, 0, 0x8e, 0x40, 0, 0x60, 0x8c, 0xf3, 5, 0xb2);
  expect(said((out) => out.u8(0x5f).bytes(id).u8(0x7b).u32(1).u32(0x4000008b))).toBe('USE("{4C1610B4-0006-0000-8E40-00608CF305B2}")');
  expect(said((out) => out.u8(0x5f).bytes(id.subarray(0, 12)))).toBeUndefined();
});

test('floor plan controls, event cells and theme checks are editable formulas', () => {
  expect(said((out) => out.u8(0x74).u32(0x60000002).u32(5).u8(0x80).u32(0x400000c8))).toBe('FORMULAEXISTS(Sheet.5!Width)');
  expect(said((out) => number(out, 0.5).u8(0x80).u32(0x40000058))).toBe('ACOS(0.5)');
  expect(said((out) => out.u8(0x75).u32(0x6000004f))).toBe('EventDrop');
  expect(said((out) => out.u8(0x75).u32(0x6000004d))).toBe('EventDblClick');
  expect(said((out) => out.u8(0x80).u32(0x4000004d))).toBe('OPENGROUPWIN()');
  expect(said((out) => out.u8(0x7a).u32(0x40000110))).toBe('ISTHEMED()');
  expect(said((out) => out.u8(0x7a).u32(0x400000bd))).toBe('ID()');
  expect(said((out) => out.u8(0x7b).u32(0).u32(0x400000c0))).toBe('NAME()');
});

test('the menu child bit is also addressable as a cell in an action row', () => {
  expect(said((out) => out.u8(0x72).u32(0).u8(0xf0).u8(9).u8(0xc0))).toBe('Actions.Margin.FlyoutChild');
});

test('geometry can follow different tab stops of the same paragraph', () => {
  const tab = (out: Writer, row: number, column: number): Writer => out.u8(0x72).u32(row).u8(5).u8(column).u8(0xc0);
  expect(said((out) => tab(width(out), 0, 1).u8(0x81).u32(2).u32(0x4000000a))).toBe('MIN(Width,Tabs.Position0)');
  expect(said((out) => tab(out, 0, 4))).toBe('Tabs.Position1');
  expect(said((out) => tab(out, 2, 5))).toBe('Tabs.Alignment1[3]');
  expect(said((out) => tab(out, 0, 181))).toBeUndefined();
});

test('swimlane labels read their container through IFERROR', () => {
  const body = (out: Writer, descriptor: string) => text(text(text(out.u8(0x62).u16(1), 'Swimlane'), 'VISHEADINGTEXT').u8(0xeb), descriptor);
  const tail = (out: Writer) => text(out.u8(0x95).u8(0x80).u32(0x40000053).u8(0xa1).u32(10).u8(0xa3).u32(12).u8(0x93).u8(0x93), '').u8(0x94);
  expect(said((out) => tail(body(out, 'AwAAAPgAAED///////////IACP//////')))).toBe('IFERROR(CONTAINERSHEETREF(1,"Swimlane")!User.VISHEADINGTEXT,"")');
  expect(said((out) => tail(body(out, 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA')))).toBeUndefined();
  expect(said((out) => out.u8(0x95))).toBeUndefined();
});

test('the old connector and color formulas keep their arguments', () => {
  expect(said((out) => width(out).u8(0x80).u32(0x40000059))).toBe('ASIN(Width)');
  expect(said((out) => width(out).u8(0x80).u32(0x4000005a))).toBe('ATAN(Width)');
  expect(said((out) => out.u8(0x75).u32(0x6000004c).u8(0x80).u32(0x40000037))).toBe('EVALTEXT(TheText)');
  expect(said((out) => number(number(number(number(out, 1), 3), 1), 4).u8(0x80).u32(0x40000042))).toBe('MAGNITUDE(1,3,1,4)');
  expect(said((out) => number(number(number(out, 0), 1), 0.5).u8(0x80).u32(0x400000e2))).toBe('BLEND(0,1,0.5)');
  expect(said((out) => number(number(out, 1), 2).u8(0x80).u32(0x40000078))).toBe('_UCON_GEOTYP(1,2)');
  expect(said((out) => number(out, 44280.5).u8(0x81).u32(1).u32(0x4000008e))).toBe('DATETIME(44280.5)');
});

test('the three handles of an old connector keep their positions and constraints', () => {
  const call = (out: Writer, id: number) => out.u8(0x80).u32(0x40000000 + id);
  const scratch = (out: Writer, column: number) => out.u8(0x72).u32(0).u8(6).u8(column).u8(0xc0);
  expect(said((out) => call(scratch(scratch(out, 3), 5), 0x75))).toBe('_UCON_D3(Scratch.B1,Scratch.D1)');
  expect(said((out) => {
    const point = scratch(scratch(out.u8(0x62).u16(0), 2), 3);
    for (const cell of [0x0a, 0x0c, 0x03, 0x66, 0x67]) point.u8(0x75).u32(0x60000000 + cell);
    const automatic = call(point.u8(0x62).u16(0), 0x6a);
    return call(width(automatic).u8(0x62).u16(2).u8(0x06), 0x64);
  })).toBe('USERUI(0,_UCON_X2(Scratch.A1,Scratch.B1,BeginX,EndX,Height,BegTrigger,EndTrigger,0),Width/2)');
});

test('timeline coordinates, old angles and editable rack heights retain their formulas', () => {
  expect(said((out) => number(number(out.u8(0xe1), 4.5, 0x41), 0.1875, 0x40))).toBe('PNT(4.5IN,0.1875)');
  expect(said((out) => out.u8(0xe1).u8(0x41).f64(2))).toBeUndefined();
  expect(said((out) => number(out.u8(0x75).u32(0x60000006), 2 * Math.PI, 0x51).u8(0x80).u32(0x4000003e).u8(0x80).u32(0x40000015))).toBe('DEG(_MOD(Angle,360DEG))');
  expect(said((out) => width(out).u8(0x81).u32(0).u32(0x400000d9).u8(0x80).u32(0x400000da).u8(0x81).u32(2).u32(0x400000d8))).toBe('SETATREF(Width,SETATREFEVAL(SETATREFEXPR()))');
  expect(said((out) => out.u8(0x80).u32(0x4000004a))).toBe('NA()');
});

test('component colors, formatted properties and multi-byte string lengths in stencils', () => {
  const channel = (out: Writer, index: number) => out.u8(0x75).u32(0x60000011).u8(0x7a).u32(0x40000085 + index);
  expect(said((out) => channel(channel(channel(out, 0), 1), 2).u8(0x7a).u32(0x40000083))).toBe('RGB(RED(FillForegnd),GREEN(FillForegnd),BLUE(FillForegnd))');
  const list = Array.from({ length: 100 }, (_, i) => String(i)).join(';');
  const bytes = bytesOf((out) => out.u8(0x69).u32(list.length).utf16(list + '\0').u8(0xfe));
  expect(constantIn(bytes, NAMES)).toEqual({ value: list });
  expect(readFormula(bytes, NAMES)).toBe(`"${list}"`);
  for (const one of [bytes.subarray(0, 3), bytes.subarray(0, -3), Uint8Array.of(0x69, 255, 255, 255, 255)]) {
    expect(constantIn(one, NAMES)).toBeUndefined();
    expect(readFormula(one, NAMES)).toBeUndefined();
  }
});

test('cells of rows and of other shapes', () => {
  expect(said((out) => out.u8(0x74).u32(0x60000003).u32(12))).toBe('Sheet.12!Height');
  expect(said((out) => out.u8(0x74).u32(0x60000053).u32(0))).toBe('ThePage!PageWidth');
  expect(said((out) => out.u8(0x72).u32(1).u8(0xf2).u8(0).u8(0))).toBe('User.Weight.Value');
  expect(said((out) => out.u8(0x72).u32(1).u8(0xf4).u8(15).u8(0))).toBe('Hyperlink.Weight.SortKey');
  expect(said((out) => out.u8(0x72).u32(3).u8(0x0b).u8(1).u8(0))).toBe('Geometry2.Y3');
  expect(said((out) => out.u8(0x70).u32(5).u32(0).u8(0x07).u8(0).u8(0))).toBe('Sheet.5!Connections.X1');
  expect(said((out) => out.u8(0x72).u32(9).u8(0xf2).u8(0).u8(0))).toBeUndefined();   // a name that is not in the list
});

test('the scope and use of long cell references are separate from the sheet number', () => {
  const ref = (out: Writer, flags: number, owner: number) => out.u8(0x76).u16(flags).u32(0xffffffff).u32(owner).u32(0).u8(0xf2).u8(0).u8(0xc0);
  expect(said((out) => ref(out, 4, 0).u8(0x80).u32(0x4000001f))).toBe('NOT(TheDoc!User.Margin.Value)');
  expect(said((out) => ref(out, 4, 0), { ...NAMES, sheet: 0 })).toBe('TheDoc!User.Margin.Value');
  expect(said((out) => ref(out, 0x200, 7))).toBe('User.Margin.Value');
  expect(said((out) => ref(out, 0x100, 7))).toBe('GetRef(User.Margin.Value)');
  expect(said((out) => ref(out, 0x100, 0))).toBe('GetRef(ThePage!User.Margin.Value)');
});

test('version 5 has shorter numbers', () => {
  const old: Names = { ...NAMES, isWide: false, isOld: true };
  expect(said((out) => number(out.u8(0x75).u16(0x6002), 2).u8(0x05), old)).toBe('Width*2');
  expect(said((out) => number(out.u8(0x75).u16(0x6002), 2).u8(0x7b).u8(2).u16(0x4009), old)).toBe('MAX(Width,2)');
  expect(said((out) => out.u8(0x60).u8(2).latin('ab\0'), old)).toBe('"ab"');
  expect(said((out) => out.u8(0x72).u16(1).u8(0x09).u8(0).u8(0), old)).toBe('Controls.Row_2.X');
});

test('a number or a text alone is a value', () => {
  const constant = (write: (out: Writer) => Writer): unknown => constantIn(bytesOf((out) => { write(out).u8(0xfe); }), NAMES);
  expect(constant((out) => number(out, 3))).toEqual({ value: 3 });
  expect(constant((out) => number(out, 3, 0x41))).toEqual({ value: 3, unit: 'IN' });
  expect(constant((out) => text(out, 'pump'))).toEqual({ value: 'pump' });
  expect(constant((out) => number(width(out), 1).u8(0x03))).toBeUndefined();
  expect(constantIn(Uint8Array.of(), NAMES)).toBeUndefined();
});

test('the points of a curve, and no more than there are', () => {
  const line = bytesOf((out) => out.zeros(10).u8(0).u8(1).u32(2).f64(0.5).f64(1).f64(0.25).f64(2));
  expect(curveAt(line, 0, false)?.text).toBe('POLYLINE(0,1,0.5,1,0.25,2)');
  expect(curveAt(line.subarray(0, 40), 0, false)).toBeUndefined();
  new DataView(line.buffer).setUint32(12, 0xffffffff, true);
  expect(curveAt(line, 0, false)).toBeUndefined();
});

test('damaged formulas are none', () => {
  const whole = bytesOf((out) => number(width(out), 0.5).u8(0x05).u8(0xfe));
  for (let end = 0; end < whole.length; end++) expect(readFormula(whole.subarray(0, end), NAMES)).toBeUndefined();
  expect(readFormula(Uint8Array.of(0x05, 0xfe), NAMES)).toBeUndefined();
  expect(readFormula(new Uint8Array(70_000).fill(0x93), NAMES)).toBeUndefined();
});

test('legacy theme, list and callout formulas keep their original arguments', () => {
  const fixed = (out: Writer, fn: number) => out.u8(0x80).u32(0x40000000 + fn);
  const args = (out: Writer, fn: number, n: number) => out.u8(0x81).u32(n).u32(0x40000000 + fn);
  const path = (out: Writer) => out.u8(0x72).u32(0).u8(11).u8(4).u8(0xc0);
  expect(said((out) => fixed(fixed(text(out, 'LatinFont'), 0xdb).u8(0x62).u16(4), 0xe5).u8(3)))
    .toBe('THEME("LatinFont")+THEMERESTORE(4)');
  expect(said((out) => fixed(number(number(number(number(number(out, 1), 2), 1), -7), 0), 0x61))).toBe('RECTSECT(1,2,1,-7,0)');
  expect(said((out) => args(args(text(width(out), 'Offset'), 0xe7, 1), 0xe6, 2))).toBe('EVALCELL(Width,ARG("Offset"))');
  expect(said((out) => args(args(path(out), 0xee, 1), 0xf5, 1))).toBe('LISTORDER(PATHLENGTH(Geometry2.Path))');
  expect(said((out) => args(fixed(number(number(path(path(out)), 2), 3), 0xf1), 0xef, 2)))
    .toBe('POINTALONGPATH(Geometry2.Path,NEARESTPOINTONPATH(Geometry2.Path,2,3))');
  expect(said((out) => fixed(text(out.u8(0xeb), 'AAAAAPMAAED/////AgAAAAEBAP//////'), 0xe3))).toBe('THEMEGUARD(LISTSHEETREF()!LineColor)');
  expect(said((out) => text(out.u8(0xeb), 'AAAAAPMAAECiAAAAAgAAAAEBAAD/////'))).toBe('Sheet.162!LISTSHEETREF()!LineColor');
  expect(said((out) => out.u8(0x75).u32(0x60000048))).toBe('LockFromGroupFormat');
  expect(said((out) => fixed(number(number(out, 4), 2), 0x21))).toBe('BITOR(4,2)');
  expect(said((out) => args(number(text(out, 'Abc'), 2), 0xcb, 2))).toBe('LEFT("Abc",2)');
});

test('a page argument to PAGENAME belongs before the function, including when its name needs quoting', () => {
  const page = (out: Writer) => out.u8(0x76).u16(2).u32(5).u32(0).u32(0xffffffff).u16(0xffff).u8(0xc0).u8(0x7b).u32(1).u32(0x400000b7);
  expect(said(page, { ...NAMES, pageName: (id) => id === 5 ? 'Data Center' : undefined })).toBe('Pages[Data Center]!ThePage!PAGENAME()');
  expect(said(page, { ...NAMES, pageName: () => 'A] "B"' })).toBe('Pages["A] ""B"""]!ThePage!PAGENAME()');
  expect(said(page)).toBeUndefined();
});
