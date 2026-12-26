import { expect, test } from 'vitest';
import { parseXml, serialize } from '../../core/package/xml.ts';
import type { AutoFilter, SortState } from '../model.ts';
import { readFilter, writeFilter, writeSort } from './filters.ts';

const PREFIXES =
  'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main"';
const readOne = (inner: string) =>
  readFilter(
    parseXml(
      `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ${PREFIXES}><autoFilter ref="A1:B9">${inner}</autoFilter></worksheet>`,
    ),
    [],
  );
const either = (newer: string, older = '') =>
  `<mc:AlternateContent><mc:Choice Requires="x14">${newer}</mc:Choice><mc:Fallback>${older}</mc:Fallback></mc:AlternateContent>`;
const again = (filter: AutoFilter) =>
  readFilter(
    parseXml(
      `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${serialize(writeFilter(filter, () => 0)!)}</worksheet>`,
    ),
    [],
  );

test('icons and texts of Excel 2010 stand beside what older programs get', () => {
  const [stars, long, one] = [
    either('<x14:iconFilter iconSet="3Stars" iconId="2"/>', '<customFilters><customFilter val=""/></customFilters>'),
    either(
      '<x14:customFilters and="1"><x14:customFilter val="a*"/><x14:customFilter operator="notEqual" val="ab"/></x14:customFilters>',
    ),
    `<filters>${either('<x14:filter val="long"/>')}<filter val="short"/></filters>`,
  ].map((inner) => readOne(`<filterColumn colId="0">${inner}</filterColumn>`)!.columns![0]);
  expect(stars).toEqual({ type: 'icon', set: '3Stars', icon: 2 });
  expect(long).toEqual({
    type: 'custom', and: true,
    conditions: [
      { operator: 'equal', value: 'a*' },
      { operator: 'notEqual', value: 'ab' },
    ],
  });
  expect(one).toMatchObject({ type: 'values', values: ['long', 'short'] });
});

test('Excel does not open a file that is sorted by what is not in the range or twice by the same, so that is left out', () => {
  const written = (sort: SortState) => serialize(writeSort(sort, () => 0)!).match(/(?<=sortCondition )ref="[^"]*"/g);
  expect(written({ range: 'A7:C9', keys: [{ range: 'B7:B9' }, { range: 'D7:D9' }, { range: 'B7:B9', descending: true }, { range: 'C7:D9' }, { range: 'C7:C9' }] })).toEqual(['ref="B7:B9"', 'ref="C7:C9"']);
  expect(written({ range: 'A7:C9', byColumn: true, keys: [{ range: 'A8:C8' }, { range: 'A10:C10' }] })).toEqual(['ref="A8:C8"']);
  expect(written({ range: 'A7:C9', keys: [{ range: 'B7:B9' }, { range: 'B7:B9', by: 'icon', icon: { set: '3Arrows', id: 0 } }] })).toHaveLength(2);
});

test('sorted by such an icon', () => {
  const sort = `<sortState ref="A2:B9">${either('<x14:sortCondition ref="A2:A9" sortBy="icon" iconSet="5Boxes" iconId="4"/>', '<sortCondition ref="A2:A9"/>')}<sortCondition ref="B2:B9"/></sortState>`;
  expect(readOne(sort)!.sort!.keys).toEqual([{ range: 'A2:A9', by: 'icon', icon: { set: '5Boxes', id: 4 } }, { range: 'B2:B9' }]);
});

test('they come back, and only what needs it is written so', () => {
  const long = 'x'.repeat(300),
    filter: AutoFilter = {
      range: 'A1:E9',
      columns: {
        0: { type: 'icon', set: '3Triangles', icon: 0 },
        1: { type: 'icon', set: '3Arrows' },
        2: { type: 'custom', conditions: [{ operator: 'equal', value: long }] },
        3: { type: 'values', values: ['a', long] },
      },
      sort: {
        range: 'A2:E9',
        keys: [
          { range: 'A2:A9', by: 'icon', icon: { set: '3Stars', id: 1 } },
          { range: 'B2:B9', descending: true },
        ],
      },
    };
  expect(again(filter)).toEqual(filter);
  expect(
    serialize(
      writeFilter(
        { range: 'A1:B2', columns: { 0: { type: 'icon', set: '3Arrows', icon: 1 }, 1: { type: 'values', values: ['a'] } } },
        () => 0,
      )!,
    ),
  ).not.toContain('x14');
});
