// What Excel 2021 refuses or leaves out of an .xls though [MS-XLS] allows it, or says nothing of it. Each was measured with a small
// workbook (tools/office/features.ts) by changing the bytes until it opened.
import type { Tell } from './art.ts';
import { u16, u32 } from './values.ts';
import type { XlsRecord } from './xls.ts';

const LISTS: ReadonlySet<number> = new Set([0, 1, 3, 5, 6, 7, 9]); // what a list can be: of a sheet, of a page field, a filter …
const ICONS = [3, 3, 3, 3, 3, 3, 3, 3, 4, 4, 4, 4, 4, 5, 5, 5, 5]; // how many each set has
const ONE_SHOWN: ReadonlySet<number> = new Set([0, 4, 0x1000, 0x2000, 0x4000, 0x5800]); // value, percent, size, name, or name and percent
const HEAD = 12, OF_LIST = 0x13, ICON_RULE = 6, TEXT = 6;

// The number that says what kind of list an object is, if it is one.
function listOf(data: Uint8Array): number | undefined {
  for (let at = 0; at + 4 <= data.length; at += 4 + u16(data, at + 2)) {
    if (u16(data, at) !== OF_LIST) continue;
    return data[at + 6 + u16(data, at + 4) + 5];             // behind its formula, how many lines, which is chosen, and flags
  }
  return undefined;
}

// How many icons a rule has, and of which set.
function iconsOf(data: Uint8Array): readonly [count: number, set: number] | undefined {
  if (data[HEAD] !== ICON_RULE) return undefined;
  const look = u32(data, HEAD + 6), formulas = HEAD + 10 + (look || 2), active = formulas + u16(data, HEAD + 2) + u16(data, HEAD + 4);
  const rest = active + 2 + u16(data, active) + 5, from = rest + 1 + data[rest]!;
  return [data[from + 3]!, data[from + 4]!];
}

export function checkRefused(records: readonly XlsRecord[], tell: Tell): void {
  const filtered = new Set<number>();
  let isOfFilter = false, part = 0;
  for (const { name, data } of records) {
    if (name !== 'ContinueFrt12') isOfFilter = name === 'AutoFilter12';
    if (name === 'List12') part = u16(data, HEAD);
    if (name === 'DXF' && !(data[HEAD]! & 1)) tell('A look of a table style or a sort lacks the first bit, and Excel does not open the file');
    else if (name === 'Legend' && !(u16(data, 18) & 2)) tell('A legend lacks its second bit, and Excel does not open the file');
    else if (name === 'Text' && !ONE_SHOWN.has(u16(data, 24) & 0x7804)) tell('A label shows two things at once, of which Excel finds one', u16(data, 24));
    else if (name === 'AttachedLabel' && (u16(data) & 6) === 4) tell('Labels show category and percent but not percent, and Excel does not open the file');
    else if (name === 'Obj') {
      const list = listOf(data);
      if (list !== undefined && !LISTS.has(list)) tell('A list is of a kind that Excel does not know', list);
    } else if (name === 'CF12') {
      const [count, set] = iconsOf(data) ?? [];
      if (count !== undefined && ICONS[set!] !== count) tell('A rule has another number of icons than its set', `${count} of set ${set}`);
    } else if (name === 'AutoFilter') filtered.add(u16(data));
    else if (name === 'AutoFilter12' && u32(data, HEAD + 28) === 0xffffffff && !filtered.has(u16(data, HEAD))) {
      tell('A filter of a later kind has no old record in front, and Excel leaves it out', u16(data, HEAD));
    } else if (name === 'AutoFilter12' && u32(data, HEAD + 28) !== 0xffffffff && part) {
      tell('A filter of a table is not behind the first part of it, and Excel leaves it out');
    } else if (name === 'ContinueFrt12' && isOfFilter && data[HEAD] === TEXT && !data[HEAD + 2]) {
      tell('A text in a list of a filter does not say first how long it is, and Excel does not open the file');
    }
  }
}
