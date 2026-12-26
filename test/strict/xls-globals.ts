// What holds for a whole Excel file: its sheets, fonts, formats, names, links and strings, and whether they point at what is there.
import type { Tell } from './art.ts';
import { u16, u32 } from './values.ts';
import type { Part, XlsRecord } from './xls.ts';

export interface Globals {
  readonly sheets: number;
  readonly fonts: number;
  readonly looks: readonly boolean[];      // of each XF whether it is that of a style
  readonly strings: number;
  readonly filtered: ReadonlySet<number>;  // the sheets that have a name for what is filtered
}

const NUMBER_FORMATS = new Set([0x26, 0x29]);  // among the properties of newer versions: the format itself, and its number

export function checkGlobals({ records }: Part, sheets: readonly Part[], tell: Tell): Globals {
  const all = (name: string): XlsRecord[] => records.filter((one) => one.name === name);
  const listed = all('BoundSheet8'), fonts = all('Font').length, formats = new Set(all('Format').map(({ data }) => u16(data))), looks = all('XF').map(({ data }) => (u16(data, 4) & 4) !== 0);

  const names = new Set<string>();
  if (listed.length !== sheets.length) tell('There are not as many sheets as are listed', `${sheets.length} for ${listed.length}`);
  listed.forEach(({ data }, i) => {
    const name = text(data, 7, data[6]!, data[7]!), at = u32(data);
    if (sheets[i]?.records[0]?.at !== at) tell('A sheet is not where the list says', `${at} for ${sheets[i]?.records[0]?.at}`);
    if (!name || name.length > 31 || /[\0\x03:\\*?/[\]]|^'|'$/.test(name)) tell('A sheet has a name that it may not have', JSON.stringify(name));
    if (names.has(name.toLowerCase())) tell('Two sheets have the same name', name);
    names.add(name.toLowerCase());
  });
  // What Excel does not open, though no specification says so: see test/office.test.ts.
  for (const [name, from] of [['StyleExt', 18], ['DXF', 14]] as const) for (const { data } of all(name)) {
    for (let at = from + (name === 'StyleExt' ? 2 * u16(data, 16) : 0) + 4, left = u16(data, at - 2); left > 0 && at + 4 <= data.length; left--, at += u16(data, at + 2)) {
      if (NUMBER_FORMATS.has(u16(data, at))) tell('A style says its number format a second time', name);
      if (u16(data, at) === 0x23 && data[at + 4]! > 5) tell('A style has a font of a family that there is not', data[at + 4]);
    }
  }
  for (const { data } of all('RRTabId')) if (data.length !== 2 * listed.length) tell('The numbers of the sheets are not as many as the sheets', `${data.length / 2} for ${listed.length}`);
  for (const { data } of all('Window1')) {
    if (u16(data, 10) >= listed.length || u16(data, 12) >= listed.length) tell('A window shows a sheet that there is not', u16(data, 10));
    if (u16(data, 14) < 1 || u16(data, 14) > listed.length) tell('A window has another number of chosen sheets than there can be', u16(data, 14));
  }

  for (const { data } of all('Font')) {
    if (u16(data) && (u16(data) < 20 || u16(data) > 8191)) tell('A font has a size that it may not have', u16(data));
    if (data[14]! < 1 || data[14]! > 31) tell('A font has a name of another length than is allowed', data[14]);
    if (data.length !== 16 + data[14]! * (data[15]! & 1 ? 2 : 1)) tell('A font is longer or shorter than its name', data.length);
  }
  for (const { data } of all('Format')) if (data.length !== 5 + u16(data, 2) * (data[4]! & 1 ? 2 : 1) || !u16(data, 2)) tell('A number format is longer or shorter than its text', data.length);
  all('XF').forEach(({ data }, i) => {
    const font = u16(data), format = u16(data, 2), parent = u16(data, 4) >> 4;
    if (font === 4 || font > fonts) tell('A look has a font that there is not', `${font} of ${fonts}`);
    if (format >= 164 && !formats.has(format)) tell('A look has a number format that there is not', format);
    if (looks[i] ? parent !== 0xfff : !looks[parent]) tell('A look belongs to something else than a style', `${i}: ${parent}`);
  });
  if (looks[15] !== false || looks[0] !== true) tell('The first fifteen looks are not those of styles, or the sixteenth is not that of cells');
  for (const { data } of all('Style')) {
    const at = u16(data) & 0xfff, isBuiltIn = (u16(data) & 0x8000) !== 0;
    if (!looks[at]) tell('A style has the look of a cell', at);
    if (isBuiltIn ? data.length !== 4 : data.length !== 5 + u16(data, 2) * (data[4]! & 1 ? 2 : 1)) tell('A style is longer or shorter than its name', data.length);
  }
  for (const { data } of all('XFCRC')) if (u16(data, 14) !== looks.length) tell('The sum over the looks counts others than there are', `${u16(data, 14)} for ${looks.length}`);
  for (const { data } of all('XFExt')) if (u16(data, 14) >= looks.length) tell('More is said of a look that there is not', u16(data, 14));

  checkLinks(records, listed.length, tell);
  return { sheets: listed.length, fonts, looks, strings: checkStrings(records, tell), filtered: checkNames(all('Lbl'), listed.length, tell) };
}

export function text(data: Uint8Array, at: number, letters: number, flags: number): string {
  const wide = flags & 1;
  return Array.from({ length: letters }, (_, i) => String.fromCharCode(wide ? u16(data, at + 1 + i * 2) : data[at + 1 + i]!)).join('');
}

const FILTERED = '\x0d';
function checkNames(names: readonly XlsRecord[], sheets: number, tell: Tell): Set<number> {
  const known = new Set<string>(), filtered = new Set<number>();
  for (const { data, more } of names) {
    const letters = data[3]!, size = u16(data, 4), sheet = u16(data, 8), name = text(data, 14, letters, data[14]!), key = `${sheet} ${name.toLowerCase()}`;
    if (!letters) tell('A name is empty');
    if (sheet > sheets) tell('A name belongs to a sheet that there is not', sheet);
    if (known.has(key) && !(u16(data) & 0x20)) tell('Two names are the same', JSON.stringify(key));
    if (!more.length && 15 + letters * (data[14]! & 1 ? 2 : 1) + size > data.length) tell('The formula of a name is longer than its record', name);
    if (((u16(data) & 0x20) !== 0) !== (letters === 1 && name < '\x0e')) tell('A name is built in and does not say so, or the other way round', JSON.stringify(name));
    known.add(key);
    if (name === FILTERED) filtered.add(sheet - 1);
  }
  return filtered;
}

function checkLinks(records: readonly XlsRecord[], sheets: number, tell: Tell): void {
  const books = records.filter(({ name }) => name === 'SupBook');
  for (const { data, more } of records.filter(({ name }) => name === 'ExternSheet')) {
    const count = u16(data);
    if (!more.length && data.length !== 2 + count * 6) tell('The sheets that formulas use are not as many as is said', `${data.length} for ${count}`);
    for (let i = 0; i < count && 8 + i * 6 <= data.length; i++) {
      const book = books[u16(data, 2 + i * 6)], first = u16(data, 4 + i * 6), last = u16(data, 6 + i * 6);
      if (!book) { tell('Formulas use a workbook that there is not', u16(data, 2 + i * 6)); continue; }
      const most = u16(book.data, 2) === 0x0401 && book.data.length === 4 ? sheets : u16(book.data);
      for (const sheet of [first, last]) if (sheet < 0xfffe && sheet >= most) tell('Formulas use a sheet that there is not', `${sheet} of ${most}`);
      if (first < 0xfffe !== last < 0xfffe || (first < 0xfffe && first > last)) tell('Formulas use sheets that end before they begin', `${first} to ${last}`);
    }
  }
  for (const { data } of books) if (data.length === 4 && u16(data, 2) === 0x0401 && u16(data) !== sheets) tell('The workbook links to itself with another number of sheets', `${u16(data)} for ${sheets}`);
}

// The strings of all cells, which go over many records: each letter, and each head, is in one of them.
function checkStrings(records: readonly XlsRecord[], tell: Tell): number {
  const table = records.find(({ name }) => name === 'SST'), index = records.find(({ name }) => name === 'ExtSST');
  if (!table) return 0;
  const parts = [table.data, ...table.more], unique = u32(table.data, 4), starts: number[] = [], offsets: number[] = [];
  let part = 0, at = 8, begin = table.at;
  const next = (): boolean => {
    if (part + 1 >= parts.length) return false;
    begin += 4 + parts[part]!.length;
    part++;
    at = 0;
    return true;
  };
  const skip = (bytes: number): void => {
    while (bytes > 0) {
      const here = Math.min(bytes, parts[part]!.length - at);
      at += here;
      bytes -= here;
      if (bytes && !next()) { tell('The table of strings ends too early', starts.length); return; }
    }
  };
  if (u32(table.data) < unique) tell('There are more strings than uses of them', `${unique} for ${u32(table.data)}`);
  for (let i = 0; i < unique; i++) {
    if (at >= parts[part]!.length && !next()) { tell('The table of strings ends too early', `${i} of ${unique}`); return unique; }
    const data = parts[part]!;
    starts.push(begin + 4 + at);
    offsets.push(4 + at);
    const flags = data[at + 2]!, isRich = flags & 8, hasMore = flags & 4, head = 3 + (isRich ? 2 : 0) + (hasMore ? 4 : 0);
    if (at + head > data.length) { tell('The head of a string is in two records', i); return unique; }
    let left = u16(data, at), wide = flags & 1;
    const runs = isRich ? u16(data, at + 3) : 0, sounds = hasMore ? u32(data, at + (isRich ? 5 : 3)) : 0;
    at += head;
    while (left > 0) {
      const size = wide ? 2 : 1, here = Math.min(left, Math.floor((parts[part]!.length - at) / size));
      at += here * size;
      left -= here;
      if (!left) break;
      if (at !== parts[part]!.length) { tell('A letter is in two records', i); return unique; }
      if (!next()) { tell('The table of strings ends too early', `${i} of ${unique}`); return unique; }
      wide = parts[part]![at++]! & 1;
    }
    skip(runs * 4 + sounds);
  }
  if (part !== parts.length - 1 || at !== parts[part]!.length) tell('The table of strings goes on after the last one', `${parts[part]!.length - at} bytes, ${parts.length - 1 - part} records`);
  if (index) checkIndex(index, unique, starts, offsets, tell);
  return unique;
}

function checkIndex(index: XlsRecord, unique: number, starts: readonly number[], offsets: readonly number[], tell: Tell): void {
  const data = index.more.length ? new Uint8Array(Buffer.concat([index.data, ...index.more])) : index.data, step = u16(data), count = (data.length - 2) / 8;
  if (step < 8) tell('The index of the strings has steps of less than eight', step);
  // Excel sometimes makes it longer than that.
  if (count < Math.ceil(unique / step)) tell('The index of the strings is shorter than they need', `${count} for ${Math.ceil(unique / step)}`);
  for (let i = 0; i < count && i * step < unique; i++) {
    const at = u32(data, 2 + i * 8), offset = u16(data, 6 + i * 8);
    if (at !== starts[i * step] || offset !== offsets[i * step]) tell('The index of the strings points elsewhere', `${i * step}: ${at} and ${offset} for ${starts[i * step]} and ${offsets[i * step]}`);
  }
}
