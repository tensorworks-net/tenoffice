// Tables of authorities (§17.16.5.67): the cases and statutes that a legal text cites, with the pages it does so on.
import { insertion, type Insertion } from '../../core/text/edit/pieces.ts';
import { columnWidth, entryFields, isInside, pagesOf, referenceOf, styleFor, tabs, type Reference } from './contents.ts';
import type { Here } from './context.ts';
import type { Instruction } from './instruction.ts';

const CATEGORIES: readonly string[] = ['Cases', 'Statutes', 'Other Authorities', 'Rules', 'Treatises', 'Regulations', 'Constitutional Provisions'];
const OFTEN = 5;                           // pages, of which \p says 'passim'

export function authoritiesOf(table: Instruction, here: Here): string | Insertion[] | undefined {
  const { switches } = table, { document } = here;
  if (!here.pagination) return undefined;
  // One citation has the long name and the category, the others only the short name.
  const wanted = switches.get('c'), entries = new Map<string, { long?: string; category?: string; readonly pages: Reference[] }>();
  for (const place of entryFields('TA', here)) {
    const { field, at, start } = place, long = field.switches.get('l'), key = field.switches.get('s') || long, category = field.switches.get('c');
    if (!key || !isInside(switches.get('b'), at, start, here)) continue;
    let entry = entries.get(key);
    if (!entry) entries.set(key, (entry = { pages: [] }));
    if (long) entry.long ??= long;
    if (category) entry.category ??= category;
    const reference = referenceOf(field, place, table, here);
    if (reference) entry.pages.push(reference);
  }
  const { compare } = new Intl.Collator(here.locale.language || 'en');
  const chosen = [...entries.values()].filter(({ long, category }) => long && category && (!wanted || category === wanted)).sort((a, b) => compare(a.long!, b.long!));
  if (!chosen.length) return 'No table of authorities entries found.';

  const style = styleFor(here, 'table of authorities', 'TableofAuthorities'), between = switches.get('e') || '\t', width = columnWidth(document, here.place.at.section);
  const end: Insertion = { insert: '\n', paragraph: { style, ...(between.includes('\t') && tabs(document, style, width, false, 1, true)) } };
  const heading = switches.has('h') ? [insertion(CATEGORIES[Number(wanted ?? chosen[0]!.category) - 1] ?? wanted ?? '', {}), { insert: '\n', paragraph: { style: styleFor(here, 'toa heading', 'TOAHeading') } }] : [];
  return [...heading, ...chosen.flatMap(({ long, pages }) => {
    const all = pagesOf(pages, table, here), list = switches.has('p') && all.length >= OFTEN ? [insertion('passim', {})] : all;
    return [insertion(long!, {}), ...list.flatMap((page, i) => [insertion(i ? switches.get('l') || ', ' : between, {}), page]), end];
  })];
}
