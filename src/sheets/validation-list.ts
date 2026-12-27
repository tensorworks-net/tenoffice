// A literal validation list is a formula string. Its contents use CSV quoting for
// individual items that contain commas, quotes, line breaks or significant spaces.
import { quoted, scanFields } from './csv/fields.ts';

export const asFormula = (text: string): string => '"' + text.replaceAll('"', '""') + '"';

export const listOf = (items: readonly string[]): string => asFormula(items.map((item) => quoted(item, ',')).join(','));

export function listItems(text: string): string[] {
  let items = [''];
  scanFields(text, ',', (fields) => { items = fields; return false; });
  return items;
}

// Ordinary formula strings also allow literal quotation marks, so only interpret
// CSV quotes where the items would produce that exact encoding in listOf().
export function literalList(formula: string) {
  const text = /^=?"((?:[^"]|"")*)"$/s.exec(formula)?.[1]?.replaceAll('""', '"');
  if (text === undefined) return undefined;
  if (text.includes('"')) {
    const items = listItems(text);
    if (listOf(items) === asFormula(text)) return { items, csv: text };
  }
  return { items: text.split(',').map((item) => item.trim()) };
}
