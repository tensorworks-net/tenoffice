// What Excel 2021 wants of an .xlsb where the specification says otherwise or nothing: asked of it with one small workbook for each
// feature (tools/office/features.ts), and taken from what it writes itself.
import { expect, test } from 'vitest';
import { Package } from '../../core/package/opc.ts';
import { calculate } from '../formula/index.ts';
import { createWorkbook, type NewSheet, type NewWorkbook } from '../index.ts';
import type { ConditionalRule, PageSetup, Workbook } from '../model.ts';
import { xlsb } from './index.ts';
import { Records } from './records.ts';

const SHEET = '/xl/worksheets/sheet1.bin';
const book = (sheet: Omit<NewSheet, 'name'>, more: Omit<NewWorkbook, 'sheets'> = {}): Workbook =>
  createWorkbook({ ...more, sheets: [{ name: 'S', rows: [[1], [2]], ...sheet }] });
// The records of a part: numbers and what is in them, in hexadecimal.
async function recordsOf(workbook: Workbook, part = SHEET): Promise<(readonly [type: number, data: string])[]> {
  const records = new Records(Package.read(await xlsb.write!(workbook)).data(part)!), found: [number, string][] = [];
  while (records.move()) found.push([records.type, Buffer.from(records.data.subarray(records.at, records.end)).toString('hex')]);
  return found;
}
const recordOf = async (workbook: Workbook, type: number, part?: string): Promise<string | undefined> =>
  (await recordsOf(workbook, part)).find(([one]) => one === type)?.[1];
const again = async (workbook: Workbook): Promise<Workbook['sheets'][number]> => (await xlsb.read!(await xlsb.write!(workbook))).sheets[0]!;

const icons = (more: object): Workbook => book({
  conditions: [{ ranges: 'A1:A2', rule: { type: 'icons', set: '3Arrows', thresholds: [0, 33, 67].map((value) => ({ type: 'percent', value: String(value) })), ...more } as ConditionalRule }],
});
test('icons alone have a bit, and icons with their values have none', async () => {
  expect(await recordOf(icons({}), 465)).toBe('000000000000');
  expect(await recordOf(icons({ showValue: false, reverse: true }), 465)).toBe('000000000600');
  expect((await again(icons({ showValue: false }))).conditions![0]!.rule).toMatchObject({ type: 'icons', showValue: false });
});
test('no icon has no set and no number', async () => {
  const custom = [{ set: '3Flags', icon: 1 }, { set: 'NoIcons', icon: 0 }, { set: '3Stars', icon: 2 }], workbook = icons({ custom });
  expect((await recordsOf(workbook)).filter(([type]) => type === 1112).map(([, data]) => data)).toEqual(['000000000200000001000000', '00000000ffffffffffffffff', '000000001100000002000000']);
  expect((await again(workbook)).conditions![0]!.rule).toMatchObject({ custom });
});

test('a bit behind that for landscape means nothing', async () => {
  const flagsOf = async (page: PageSetup): Promise<string> => (await recordOf(book({ page }), 478))!.slice(64, 68);
  expect(await flagsOf({ landscape: true })).toBe('0200');
  expect(await flagsOf({ blackAndWhite: true, landscape: false })).toBe('0800');
  expect(await flagsOf({ scale: 0.8 })).toBe('4000');          // it says that it does not say which way the paper lies
  const page: PageSetup = { landscape: true, blackAndWhite: true, draft: true, comments: 'atEnd', errors: 'dash', firstPage: 5, order: 'overThenDown' };
  expect(await flagsOf(page)).toBe('bb05');
  expect((await again(book({ page }))).page).toMatchObject(page);
});

test('frozen panes that were not split before have both bits', async () => {
  const workbook = book({ view: { frozenRows: 2, frozenColumns: 1 } });
  expect((await recordOf(workbook, 151))!.slice(-2)).toBe('03');
  expect((await again(workbook)).view).toMatchObject({ frozenRows: 2, frozenColumns: 1 });
});

test('margins stand between conditional formats and what came after Excel 2007', async () => {
  const bar = { type: 'bar', color: { rgb: '4472C4' }, min: { type: 'min' }, max: { type: 'max' }, axis: { position: 'automatic' } } as const;
  const types = (await recordsOf(book({ conditions: [{ ranges: 'A1:A2', rule: bar }] }))).map(([type]) => type), end = types.indexOf(462);
  expect(types.slice(end, end + 4)).toEqual([462, 476, 35, 1135]);
  expect((await recordsOf(book({}))).map(([type]) => type)).not.toContain(476);
});

test('the names in the formula of a calculated field say 1', async () => {
  const workbook = await calculate(createWorkbook({
    sheets: [{ name: 'S', rows: [['Name', 'Count', 'Price'], ['a', 1, 2], ['b', 3, 4]] }, { name: 'P', pivots: [{ at: 'A3', source: 'S!A1:C3', rows: ['Name'], values: ['Worth'], formulas: { Worth: 'Count*Price' } }] }],
  }));
  const found = await recordsOf(workbook, '/xl/pivotCache/pivotCacheDefinition1.bin');
  expect(found.filter(([type]) => type === 255).map(([, data]) => data)).toEqual(['010000000100', '020000000100']);
});

test('the whole-day flag of a pivot date filter occupies one byte', async () => {
  const filter = { type: 'dateBetween', values: [46023, 46053] } as const;
  const workbook = await calculate(createWorkbook({ sheets: [
    { name: 'S', rows: [['Day', 'Count'], [new Date(2026, 0, 10), 1], [new Date(2026, 1, 5), 2]] },
    { name: 'P', pivots: [{ at: 'A3', source: 'S!A1:B3', rows: [{ field: 'Day', filters: [filter] }], values: ['Count'] }] },
  ] }));
  expect(await recordOf(workbook, 2079, '/xl/pivotTables/pivotTable1.bin')).toBe('01');
  const back = await xlsb.read!(await xlsb.write!(workbook));
  expect(back.sheets[1]!.pivots![0]!.fields).toMatchObject({ Day: { filters: [filter] } });
});

test('every font has a name and a size: those of the usual one, if it does not say', async () => {
  const styles = { Own: { format: { font: { color: { rgb: 'C00000' } } }, custom: true } };
  const fonts = (await recordsOf(book({ rows: [[{ value: 1, format: { style: 'Own' } }]] }, { styles }), '/xl/styles.bin')).filter(([type]) => type === 43);
  expect(fonts.length).toBeGreaterThan(1);
  for (const [, data] of fonts) expect([data.slice(0, 4), data.slice(-14)]).toEqual(['dc00', Buffer.from('Calibri', 'utf16le').toString('hex').slice(-14)]);
});

test('names that Excel itself gives have a bit, and no prefix', async () => {
  const workbook = book({ printArea: 'A1:A2', filter: { range: 'A1:A2' } });
  const names = (await recordsOf(workbook, '/xl/workbook.bin')).filter(([type]) => type === 39).map(([, data]) => {
    const record = Buffer.from(data, 'hex');
    return [record.readUInt32LE(0), record.toString('utf16le', 13, 13 + 2 * record.readUInt32LE(9))];
  });
  expect(names).toEqual([[0x20, 'Print_Area'], [0x21, '_FilterDatabase']]);
  const back = await xlsb.read!(await xlsb.write!(workbook));
  expect(back.names.map(({ name }) => name)).toEqual(['_xlnm.Print_Area']);
  expect(back.sheets[0]!.filter).toMatchObject({ range: 'A1:A2' });
});

test('the lists of colors do not say how many they have', async () => {
  const colors = '<x:styleSheet><x:colors><x:indexedColors><x:rgbColor rgb="FF010203"/></x:indexedColors><x:mruColors><x:color rgb="FF39C19D"/></x:mruColors></x:colors></x:styleSheet>';
  const records = await recordsOf({ ...book({}), extra: colors }, '/xl/styles.bin'), at = records.findIndex(([type]) => type === 473);
  expect(records.slice(at, at + 8)).toEqual([[473, ''], [565, ''], [475, '01020300'], [566, ''], [569, ''], [572, '05ff000039c19dff'], [570, ''], [474, '']]);
});

// ---- as Excel writes it, where we would not ----

// The first sheet of a workbook from a file in which some bytes of a record are others, in hexadecimal.
async function readAs(workbook: Workbook, part: string, type: number, from: string, to: string): Promise<Workbook> {
  const file = Package.read(await xlsb.write!(workbook)), data = Uint8Array.from(file.data(part)!), records = new Records(data);
  let any = false;
  while (records.move()) {
    if (records.type !== type) continue;
    const old = Buffer.from(data.subarray(records.at, records.end)).toString('hex'), at = old.indexOf(from);
    if (at < 0 || at % 2) continue;
    data.set(Buffer.from(to, 'hex'), records.at + at / 2);
    any = true;
  }
  expect(any).toBe(true);
  file.set(part, file.type(part), data);
  return xlsb.read!(file.write());
}

test('a bar in the words of Excel 2010 has the number of no kind of rule, and a look it does not use', async () => {
  const workbook = book({ conditions: [{ ranges: 'A1:A2', rule: { type: 'bar', color: { rgb: '4472C4' }, min: { type: 'min' }, max: { type: 'max' }, gradient: false } as ConditionalRule }] });
  const { sheets: [sheet] } = await readAs(workbook, SHEET, 1048, '0400000003000000ffffffff', '040000000000000000000000');
  expect(sheet!.conditions).toHaveLength(1);
  expect(sheet!.conditions![0]).toMatchObject({ rule: { type: 'bar', gradient: false } });
  expect(sheet!.conditions![0]).not.toHaveProperty('format');
});
test('the first set of icons is one too in a filter', async () => {
  const filter = { range: 'A1:A2', columns: { 0: { type: 'icon', set: '3Arrows', icon: 1 } } } as NewSheet['filter'];
  expect((await again(book({ filter }))).filter).toEqual(filter);
});
test('names of functions that are newer than the format are none of the workbook, nor are those of their parameters', async () => {
  const names = { Own: 'S!$A$1', abcdefgX: 'S!$A$2' }, hex = (text: string): string => Buffer.from(text, 'utf16le').toString('hex');
  expect((await readAs(book({}, { names }), '/xl/workbook.bin', 39, hex('abcdefgX'), hex('_xlpm.aX'))).names.map(({ name }) => name)).toEqual(['Own']);
});
