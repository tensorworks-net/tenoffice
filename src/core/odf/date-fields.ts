// Dates that are always today's, in shapes: thirteen ways to say them, by number with us, any data style in OpenDocument.
import { entryOf } from '../entries.ts';

const CODES: Readonly<Record<string, string>> = {
  datetime1: 'm/d/yyyy', datetime2: 'dddd, mmmm d, yyyy', datetime3: 'd mmmm yyyy', datetime4: 'mmmm d, yyyy', datetime5: 'dd-mmm-yy', datetime6: 'mmmm yy', datetime7: 'mmm-yy', datetime8: 'm/d/yyyy h:mm AM/PM',
  datetime9: 'm/d/yyyy h:mm:ss AM/PM', datetime10: 'hh:mm', datetime11: 'hh:mm:ss', datetime12: 'h:mm AM/PM', datetime13: 'h:mm:ss AM/PM',
};
export const codeOfField = (field: string): string => entryOf(CODES, field) ?? CODES['datetime1']!;
export const isTimeField = (field: string): boolean => /^datetime1[0-3]$/.test(field);

// What a code shows, each with what it weighs if another does not show it too.
const PARTS: readonly (readonly [RegExp, number])[] = [
  [/h/, 8], [/[dy]/, 8], [/dddd?/, 4], [/(^|[^m])mmmm/, 2], [/(^|[^m])mmm($|[^m])/, 2], [/(^|[^d])dd?($|[^d])/, 3], [/s/, 2], [/am\/pm/, 1], [/yyyy/, 1], [/^\W*m/, 1],
];
const known = Object.entries(CODES).map(([field, code]) => [field, PARTS.map(([part]) => part.test(code.toLowerCase()))] as const);

// The field most like a format code.
export function fieldOfCode(code: string | undefined, usual = 'datetime1'): string {
  if (!code) return usual;
  const plain = code.split(';')[0]!.toLowerCase().replace(/\[[^\]]*\]|"[^"]*"|\\./g, ' '), own = PARTS.map(([part]) => part.test(plain));
  const distance = (parts: readonly boolean[]): number => parts.reduce((sum, value, i) => sum + (value === own[i] ? 0 : PARTS[i]![1]), 0);
  return known.reduce((best, one) => (distance(one[1]) < distance(best[1]) ? one : best))[0];
}
