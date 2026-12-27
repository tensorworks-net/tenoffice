import assert from 'node:assert/strict';
import type { Workbook } from '../../src/sheets/model.ts';
import type { Example } from './example.ts';

const folder = 'libreoffice/sc/qa/unit/data/';
const source = 'https://github.com/LibreOffice/core/blob/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/sc/qa/unit/subsequent_filters_test.cxx#L1636-L1642';

function fields(book: Workbook, line: number, expected: readonly string[]) {
  const { grid } = book.sheets[0]!;
  for (const [column, value] of expected.entries()) {
    assert.equal(grid.cell(line - 1, column)?.value, value, 'Row ' + line + ', field ' + (column + 1));
  }
  assert.equal(grid.cell(line - 1, expected.length)?.value, undefined, 'Extra field on row ' + line);
}

export const csv: readonly Example<Workbook>[] = [
  {
    file: folder + 'csv/fdo48621_broken_quotes.csv', issue: 'fdo#48621', source,
    title: 'Excel closes a malformed quoted field at the first undoubled quote',
    check(book) {
      // Calc tries to recover the intended strings in the "shall be" columns.
      // Generated records in Excel 2021 gave different field boundaries for these patterns.
      fields(book, 2, ['abc d "ef"', 'shall be:', 'abc" d "ef']);
      fields(book, 3, ['ab', ' "a"', 'shall be:', 'a"b, "a']);
      fields(book, 41, ['test', 'ab', ' "a"', ' d"a"c ', ' m ', ' "j" ', 'd', 'b"A"', 'D"E', 'f,1', 'a,b', 'deb', 'a"']);
      fields(book, 42, ['abcdef test "abc"', 'defg"h"', 'def"gh"']);
      fields(book, 43, ['this is\na test', 'yes\nit\nworks']);
      fields(book, 45, ['yes it,",does"', 'no']);
      fields(book, 46, ['"a', 'cd""e']);
      fields(book, 47, ['a"b"\n', '<- needed to end test file here']);
    },
  },
  {
    file: folder + 'contentCSV/fdo48621_broken_quotes_exported.csv', issue: 'fdo#48621', source,
    title: 'Calc’s exported CSV uses doubled quotes to retain the intended commas and multiline fields',
    check(book) {
      fields(book, 2, ['abc" d "ef', 'shall be:', 'abc" d "ef']);
      fields(book, 3, ['a"b, "a', 'shall be:', 'a"b, "a']);
      fields(book, 42, ['abcdef" test "abc', 'def"g"h', 'def"gh"']);
      fields(book, 43, ['this is\na test', 'yes\nit\nworks']);
      fields(book, 46, ['""a,cd"e\n"a"b"\n', '<- needed to end test file here']);
      fields(book, 48, ['i80385_test2.csv']);
    },
  },
];
