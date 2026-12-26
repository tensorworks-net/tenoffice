// The cells of an Excel sheet and what applies to ranges of them: whether they are in order, where the index says, and
// have looks, strings and shared formulas that are there.
import type { Tell } from './art.ts';
import { u16, u32 } from './values.ts';
import type { Globals } from './xls-globals.ts';
import { joined, type Part, type XlsRecord } from './xls.ts';

interface Span { readonly row: number; readonly from: number; readonly to: number; readonly looks: readonly number[] }

// Where a record has its cells, and with which looks.
function cellsOf({ name, data }: XlsRecord): Span | undefined {
  const row = u16(data), from = u16(data, 2);
  if (name === 'MulRk' || name === 'MulBlank') {
    const size = name === 'MulRk' ? 6 : 2, count = (data.length - 6) / size;
    return { row, from, to: from + count - 1, looks: Array.from({ length: Math.max(0, Math.floor(count)) }, (_, i) => u16(data, 4 + i * size)) };
  }
  return ['Formula', 'Blank', 'RK', 'BoolErr', 'Number', 'LabelSst', 'Label'].includes(name) ? { row, from, to: from, looks: [u16(data, 4)] } : undefined;
}

export function checkCells(sheet: Part, globals: Globals, tell: Tell): void {
  const { records } = sheet, rows = new Map<number, XlsRecord>(), starts = new Set<string>(), users: [key: string, name: string][] = [];
  const look = (index: number, what: string): void => {
    if (globals.looks[index] !== false) tell(`A look is not there, or that of a style: ${what}`, `${index} of ${globals.looks.length}`);
  };
  let first = Infinity, last = -1, left = Infinity, right = -1, row = -1, column = -1, block: XlsRecord | undefined;
  const dimensions = records.find(({ name }) => name === 'Dimensions'), blocks: number[] = [];
  for (const [i, record] of records.entries()) {
    const { name, data, at } = record;
    if (name === 'Row') {
      const index = u16(data);
      if (rows.has(index)) tell('A row is there twice', index);
      rows.set(index, record);
      block ??= record;
      if (u16(data, 12) & 0x80) look(u16(data, 14) & 0xfff, 'a row');
      const height = u16(data, 6) & 0x7fff;
      if (height > 8192) tell('A row is higher than is allowed', height);
      if (u16(data, 4) > 256 || u16(data, 2) > u16(data, 4)) tell('A row begins or ends where there is no column', `${u16(data, 2)} to ${u16(data, 4)}`);
    } else if (name === 'DBCell') {
      blocks.push(at);
      if (!block || u32(data) !== at - block.at) tell('The end of a block of rows does not say where they begin', `${u32(data)} for ${block && at - block.at}`);
      block = undefined;
    } else if (name === 'ColInfo') look(u16(data, 6), 'a column');
    const cells = cellsOf(record);
    if (!cells) continue;
    if (cells.to < cells.from || !Number.isInteger(cells.to)) tell('A record of many cells has none, or half of one', name);
    if (name.startsWith('Mul') && u16(data, data.length - 2) !== cells.to) tell('A record of many cells does not end where it says', `${u16(data, data.length - 2)} for ${cells.to}`);
    if (cells.row < row || (cells.row === row && cells.from <= column)) tell('Cells are not in order', `${cells.row}, ${cells.from} after ${row}, ${column}`);
    if (cells.to > 255) tell('A cell is where there is no column', cells.to);
    row = cells.row;
    column = cells.to;
    first = Math.min(first, row);
    last = Math.max(last, row);
    left = Math.min(left, cells.from);
    right = Math.max(right, cells.to);
    for (const one of cells.looks) look(one, 'a cell');
    const own = rows.get(row);
    if (!own) tell('A cell is in a row that is not there', row);
    else if (cells.from < u16(own.data, 2) || cells.to >= u16(own.data, 4)) tell('A cell is outside of what its row says', `${cells.from} to ${cells.to} in ${u16(own.data, 2)} to ${u16(own.data, 4)}`);
    if (name === 'LabelSst' && u32(data, 6) >= globals.strings) tell('A cell has a string that there is not', u32(data, 6));
    if (name === 'Formula') checkFormula(records, i, starts, users, tell);
  }
  for (const [key, cell] of users) if (!starts.has(key)) tell('A cell shares a formula that there is not', `${cell} to ${key}`);
  // Excel ends at once where a cell of an array does not say which one it is in, be it empty.
  const sharing = new Map(users.map(([key, cell]) => [cell, key]));
  for (const { data } of records.filter(({ name }) => name === 'Array')) {
    const [top, bottom, left, right] = [u16(data), u16(data, 2), data[4]!, data[5]!], key = `${top}, ${left}`, missing: string[] = [];
    for (let r = top; r <= bottom; r++) for (let c = left; c <= right; c++) if (sharing.get(`${r}, ${c}`) !== key) missing.push(`${r}, ${c}`);
    if (missing.length) tell('A cell of an array has no formula, or that of another', `${missing.length} of the array at ${key}, first ${missing[0]}`);
  }
  if (dimensions && last >= 0) {
    const { data } = dimensions;
    if (u32(data) > first || u32(data, 4) <= last || u16(data, 8) > left || u16(data, 10) <= right) tell('A cell is outside of what the sheet says', `${first} to ${last}, ${left} to ${right} for ${[u32(data), u32(data, 4), u16(data, 8), u16(data, 10)]}`);
  }
  for (const index of records.filter(({ name }) => name === 'Index')) {
    const data = joined(index), found = Array.from({ length: (data.length - 16) / 4 }, (_, i) => u32(data, 16 + i * 4));
    if (found.join() !== blocks.join()) tell('The index does not point at the ends of the blocks of rows', `${found.length} for ${blocks.length}: ${found.slice(0, 3)} for ${blocks.slice(0, 3)}`);
  }
}

const EXP = 0x01, TABLE = 0x02, STARTS = ['Array', 'ShrFmla', 'Table'];
function checkFormula(records: readonly XlsRecord[], i: number, starts: Set<string>, users: [string, string][], tell: Tell): void {
  const record = records[i]!, data = joined(record), size = u16(data, 20), cell = `${u16(data)}, ${u16(data, 2)}`, next = records[i + 1], shared = next && STARTS.includes(next.name) ? next : undefined;
  if (!size || 22 + size > data.length) tell('A formula is longer than its record, or empty', `${size} of ${data.length - 22}`);
  if (data[22] === EXP || data[22] === TABLE) users.push([`${u16(data, 23)}, ${u16(data, 25)}`, cell]);
  if (shared) {
    const range = shared.data, inside = u16(data) >= u16(range) && u16(data) <= u16(range, 2) && u16(data, 2) >= range[4]! && u16(data, 2) <= range[5]!;
    if (!inside) tell('A shared formula does not stand behind one of its cells', cell);
    // Either the first cell of the range or that which it stands behind.
    starts.add(`${u16(range)}, ${range[4]}`).add(cell);
    if (data[22] !== EXP && data[22] !== TABLE) tell('A shared formula stands behind a cell that does not use it', cell);
  }
  const isText = u16(data, 12) === 0xffff && data[6] === 0, hasText = records[shared ? i + 2 : i + 1]?.name === 'String';
  if (isText !== hasText) tell('A formula has a text for its result and does not say so, or the other way round', cell);
}

interface Range { readonly top: number; readonly bottom: number; readonly left: number; readonly right: number }
const range = (data: Uint8Array, at: number): Range => ({ top: u16(data, at), bottom: u16(data, at + 2), left: u16(data, at + 4), right: u16(data, at + 6) });
const isRange = ({ top, bottom, left, right }: Range): boolean => top <= bottom && left <= right && right < 256;

export function checkRanges({ records }: Part, tell: Tell): void {
  const following = (at: number, name: string): number => {
    let count = 0;
    while (records[at + 1 + count]?.name === name) count++;
    return count;
  };
  const merged: Range[] = [];
  let column = -1;
  // The views that people have saved say in another record whether they are divided.
  const panes = records.some(({ name }) => name === 'Pane' || name === 'UserSViewBegin');
  for (const [i, { name, data }] of records.entries()) {
    const ranges = (at: number): void => {
      const count = u16(data, at);
      if (!count || data.length < at + 2 + count * 8) tell(`Something applies to other ranges than it says: ${name}`, `${count} in ${data.length - at - 2}`);
      else for (let one = 0; one < count; one++) if (!isRange(range(data, at + 2 + one * 8))) tell(`A range ends before it begins: ${name}`, JSON.stringify(range(data, at + 2 + one * 8)));
    };
    if (name === 'ColInfo') {
      if (u16(data) <= column || u16(data, 2) < u16(data) || u16(data, 2) > 256) tell('Columns are not in order', `${u16(data)} to ${u16(data, 2)} after ${column}`);
      column = u16(data, 2);
    } else if (name === 'MergeCells') {
      if (u16(data) > 1026) tell('Too many merged cells are in one record', u16(data));
      ranges(0);
      for (let one = 0; one < u16(data); one++) merged.push(range(data, 2 + one * 8));
    } else if (name === 'CondFmt') {
      if (u16(data) !== following(i, 'CF')) tell('A conditional format has another number of rules than it says', `${following(i, 'CF')} for ${u16(data)}`);
      ranges(12);
    } else if (name === 'CondFmt12') {
      if (u16(data, 12) !== following(i, 'CF12')) tell('A conditional format has another number of rules than it says', `${following(i, 'CF12')} for ${u16(data, 12)}`);
      ranges(24);
    } else if (name === 'DVal') {
      if (u32(data, 14) !== following(i, 'Dv')) tell('There are not as many rules for input as is said', `${following(i, 'Dv')} for ${u32(data, 14)}`);
    } else if (name === 'Selection') {
      const count = u16(data, 7), at = u16(data, 5), row = u16(data, 1), col = u16(data, 3);
      if (data.length !== 9 + count * 6 || !count) tell('What is selected has another length than it says', `${data.length} for ${count}`);
      else if (at >= count) tell('The active cell is in a range that there is not', `${at} of ${count}`);
      else if (row < u16(data, 9 + at * 6) || row > u16(data, 11 + at * 6) || col < data[13 + at * 6]! || col > data[14 + at * 6]!) tell('The active cell is not in what is selected', `${row}, ${col}`);
      if (data[0] !== 3 && !panes) tell('Something is selected in a pane that there is not', data[0]);
    } else if (name === 'AutoFilterInfo') {
      if (!u16(data) || u16(data) > 256) tell('A filter has no columns', u16(data));
    } else if (name === 'HLink' && !isRange(range(data, 0))) tell('A range ends before it begins: HLink', JSON.stringify(range(data, 0)));
  }
  merged.sort((a, b) => a.top - b.top);
  let open: Range[] = [];
  for (const one of merged) {
    open = open.filter(({ bottom }) => bottom >= one.top);
    const other = open.find(({ left, right }) => left <= one.right && right >= one.left);
    if (other) tell('Merged cells overlap', `${JSON.stringify(other)} and ${JSON.stringify(one)}`);
    if (one.top === one.bottom && one.left === one.right) tell('A single cell is merged', JSON.stringify(one));
    open.push(one);
  }
}
