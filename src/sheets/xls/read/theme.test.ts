import { expect, test } from 'vitest';
import { OFFICE_THEME } from '../../../core/drawing/office-theme.ts';
import { Reader } from '../../../core/ole/biff/bytes.ts';
import { RecordWriter } from '../../../core/ole/biff/records.ts';
import { writeThemeRecord } from '../write/theme.ts';
import { readThemeRecord, THEME_OF_2007 } from './theme.ts';

const recordOf = (version: number, theme = OFFICE_THEME): Reader => {
  const records = new RecordWriter();
  writeThemeRecord(records, { theme, media: {} });
  const bytes = records.out.done.slice(4);
  new DataView(bytes.buffer, bytes.byteOffset).setUint32(12, version, true);
  return new Reader(bytes);
};

test('a theme is read whatever version of Office it is of', () => {
  for (const version of [0, 153_222, 166_925, 202_300]) expect(readThemeRecord(recordOf(version)).colors.accent2).toEqual(OFFICE_THEME.colors.accent2);
});

test('the theme of 2007 is only a number', () => {
  expect(readThemeRecord(recordOf(124_226, THEME_OF_2007))).toBe(THEME_OF_2007);
  expect(readThemeRecord(undefined)).toBe(THEME_OF_2007);
});
