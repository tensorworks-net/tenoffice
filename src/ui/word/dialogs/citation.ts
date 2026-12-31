// What a citation says of its sources besides who and when: the pages, and what the text around it has said already.
import { citationAt, setCitation, sourceName, type Cited } from '../../../word/edit/sources.ts';
import { ask, type FormField } from '../../kit/form.ts';
import type { WordUi } from '../ui.ts';

export async function citationDialog(ui: WordUi): Promise<void> {
  const { document } = ui, at = citationAt(document, ui.at);
  if (!at) return;
  const { sources } = at, isOne = sources.length === 1, nameOf = (tag: string): string => {
    const source = document.bibliography?.sources.find((source) => source.tag.toLowerCase() === tag.toLowerCase());
    return source ? sourceName(source) : tag;
  };
  // Without its author, a source would be called by its title.
  const given = await ask(ui.kit, 'Citation', { fields: Object.fromEntries(sources.flatMap(({ tag, pages, without = [] }, i) => Object.entries<FormField>({
    ...(!isOne && { [`${i} there`]: { kind: 'check', label: nameOf(tag), value: true } as const }),
    [`${i} pages`]: { kind: 'text', label: 'Pages', value: pages ?? '' },
    [`${i} author`]: { kind: 'check', label: 'Without the author', value: without.includes('author'), half: true }, [`${i} year`]: { kind: 'check', label: 'Without the year', value: without.includes('year'), half: true },
  }))), check: (values) => (!isOne && sources.every((_, i) => !(values as Readonly<Record<string, unknown>>)[`${i} there`]) ? 'A citation needs a source' : undefined), width: 360 }) as Readonly<Record<string, string | boolean>> | undefined;
  if (!given) return;
  const wanted = sources.flatMap(({ pages: _, without: before = [], ...source }, i): Cited[] => {
    if (given[`${i} there`] === false) return [];
    const pages = String(given[`${i} pages`]).trim(), author = given[`${i} author`] === true, year = given[`${i} year`] === true, isSame = author === before.includes('author');
    const without = ([['author', author], ['title', isSame ? before.includes('title') : author], ['year', year]] as const).flatMap(([part, is]) => (is ? [part] : []));
    return [{ ...source, ...(pages && { pages }), ...(without.length && { without }) }];
  });
  const facts = await ui.facts();
  ui.text((now, here) => { const { path } = citationAt(now, here) ?? at; return setCitation(now, here, path, wanted, facts); });
}
