// The index (§17.16.5.28): the terms that are marked in the text, one within the other, by the alphabet and with their pages.
import { insertion, type Insertion } from '../../core/text/edit/pieces.ts';
import type { Here } from './context.ts';
import { columnWidth, entryFields, isInside, pagesOf, referenceOf, styleFor, tabs, widthIn, type Reference } from './entries.ts';
import { columnsOf, inColumns } from './index-columns.ts';
import type { Instruction } from './instruction.ts';

interface Term {
  readonly name: string;
  readonly key: string;                    // what it is sorted by
  readonly pages: Reference[];
  readonly others: string[];               // 'See …'
  readonly terms: Map<string, Term>;
}

const NO_ENTRIES = 'No index entries found.';
export function indexOf(index: Instruction, here: Here): string | Insertion[] | undefined {
  const { switches } = index, { document } = here;
  if (!here.pagination) return undefined;
  const root = new Map<string, Term>(), letters = levelsOfLetters(switches.get('p')), type = (switches.get('f') ?? '').toLowerCase();
  for (const entry of entryFields('XE', here)) {
    const { field, at, start } = entry;
    const [whole = ''] = field.arguments, names = whole.split(/(?<!\\):/).map((name) => name.replaceAll('\\:', ':').trim()).filter(Boolean);
    if (!names.length || (field.switches.get('f') ?? '').toLowerCase() !== type || !letters(names[0]!) || !isInside(switches.get('b'), at, start, here)) continue;
    let terms = root, term: Term | undefined;
    for (const [i, name] of names.entries()) {
      const key = (i === names.length - 1 && field.switches.get('y')) || name;
      term = terms.get(name);
      if (!term) terms.set(name, (term = { name, key, pages: [], others: [], terms: new Map() }));
      ({ terms } = term);
    }
    const other = field.switches.get('t'), reference = referenceOf(field, entry, index, here);
    if (other) term!.others.push(other);
    else if (reference) term!.pages.push(reference);
  }
  const columns = columnsOf(index, here);
  if (!root.size) return columns ? inColumns([insertion(NO_ENTRIES, {}), { insert: '\n' }], columns) : NO_ENTRIES;

  const { compare } = new Intl.Collator(here.locale.language || 'en'), out: Insertion[] = [], runIn = switches.has('r'), between = switches.get('e') || ', ';
  const write = (terms: ReadonlyMap<string, Term>, level: number, before = ''): void => {
    let letter = '';
    for (const [index, term] of [...terms.values()].sort((a, b) => compare(a.key, b.key)).entries()) {
      const own = term.key.normalize('NFD')[0]!.toUpperCase(), pattern = switches.get('h');
      if (level === 1 && pattern !== undefined && own !== letter) {
        const heading = pattern.replace(/a/i, own).trim();
        out.push(...(heading ? [insertion(heading, {})] : []), { insert: '\n', paragraph: { style: styleFor(here, 'index heading', 'IndexHeading') } });
      }
      letter = own;
      out.push(insertion((!runIn || level === 1 ? '' : index ? '; ' : before) + term.name, {}), ...places(term));
      if (!runIn) end(level);
      write(term.terms, level + 1, term.pages.length ? '; ' : ': ');
      if (runIn && level === 1) end(1);
    }
  };
  const end = (level: number): void => {
    const style = styleFor(here, `index ${Math.min(level, 9)}`, `Index${Math.min(level, 9)}`), width = columns ? widthIn(columns.section) : columnWidth(document, here.place.at.section);
    out.push({ insert: '\n', paragraph: { style, ...(between.includes('\t') && tabs(document, style, width, false, level, true)) } });
  };
  // The pages, each once, and what else to look at.
  const places = ({ pages, others }: Term): Insertion[] => {
    const list = pagesOf(pages, index, here).flatMap((page, i) => [insertion(i ? switches.get('l') || ', ' : between, {}), page]);
    for (const other of others) list.push(insertion((switches.get('k') || (list.length ? switches.get('l') || ', ' : switches.get('e') || '. ')) + other, {}));
    return list;
  };
  write(root, 1);
  return columns ? inColumns(out, columns) : out;
}

// 'a-m': only entries that begin with these. '!' is for those that do not begin with a letter.
function levelsOfLetters(range: string | undefined): (name: string) => boolean {
  const [, from, to] = /^\s*(\S)\s*-\s*(\S)/u.exec(range?.toLowerCase() ?? '') ?? [];
  if (!from || !to) return () => true;
  return (name) => {
    const first = name[0]!.normalize('NFD')[0]!.toLowerCase();
    return /\p{L}/u.test(first) ? first >= (from === '!' ? 'a' : from) && first <= to : from === '!';
  };
}
