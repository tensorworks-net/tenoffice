import { expect, test } from 'vitest';
import { calcSearch, originalSearch } from './search.ts';

test('restore a plain alternative search in ODS without overwriting an edited calculation', () => {
  const original = 'IFERROR(SEARCH("foo|bar",A1,2),0)', converted = calcSearch(original);
  expect(converted).toContain('SEARCH({"foo","bar"},A1,2)');
  expect(originalSearch(converted)).toBe(original);
  const revised = converted.replace('AGGREGATE(15', 'AGGREGATE(14');
  expect(originalSearch(revised)).toBe(revised);
  expect(originalSearch(converted.replace('A1', 'C5'))).toBe(original.replace('A1', 'C5'));
});

test('regular expressions and array inputs without a literal search equivalent remain intact', () => {
  for (const source of [
    'SEARCH("ab|c.*",A1)', 'SEARCH("ab|",A1)', 'SEARCH("a|b",A1:A3)', 'SEARCH("a|b",A1,{1,2})',
    'SEARCH("cat|dog",A1&"")', 'SEARCH("(?-i)a|b",A1)', 'FIND("a|b",A1)',
  ]) expect(calcSearch(source)).toBe(source);
});
