import { expect, test } from 'vitest';
import * as commands from './index.ts';
import { at, sheet, workbook } from './testing.ts';

const book = workbook([sheet('S', { A1: 1 })], { names: [{ name: 'rate', formula: 'S!$A$1' }] }), here = at('A1');

// What no menu offers is a mistake in the program, which is told so. What cannot be done where the selection is does nothing.
test.each<[string, () => unknown, string]>([
  ['a style', () => commands.applyStyle(book, here, 'constructor'), "There is no style 'constructor'"],
  ['a name', () => commands.removeName(book, here, 1), 'There is no name 1'],
  ['a condition', () => commands.removeCondition(book, here, 0), 'There is no condition 0'],
  ['a comment', () => commands.changeComment(book, here, 'x', { text: 'y' }), "There is no comment 'x'"],
  ['a sheet', () => commands.deleteSheets(book, here, [3]), 'There is no sheet 3'],
])('%s that is not there', (_, command, message) => expect(command).toThrow(new RangeError(message)));

test.each<[string, () => unknown, string]>([
  ['taken', () => commands.addName(book, here, { name: 'Rate' }), "'Rate' cannot be a name: it is taken"],
  ['a place', () => commands.createTable(book, here, { name: 'B2' }), "'B2' cannot be a name: it is a place in a sheet"],
  ['too long for a sheet', () => commands.renameSheet(book, here, 'x'.repeat(32)), `A sheet cannot be called '${'x'.repeat(32)}': it has more than 31 letters`],
])('a name that is %s', (_, command, message) => expect(command).toThrow(new RangeError(message)));
