// Many texts in Markdown begin with some lines of YAML between dashes, that say who wrote them and when.
import type { DocumentProperties } from '../document/document.ts';
import { entryOf } from '../entries.ts';

const PROPERTIES: Readonly<Record<string, keyof DocumentProperties>> = { title: 'title', author: 'author', description: 'description', subtitle: 'subject', subject: 'subject', keywords: 'keywords', tags: 'keywords', date: 'created', lang: 'language', category: 'category' };
export function frontMatter(text: string): { readonly properties: DocumentProperties; readonly rest: string } {
  const found = /^\ufeff?---[ \t]*\r?\n((?:[\w-]+[ \t]*:.*\r?\n|[ \t]+.*\r?\n|- .*\r?\n|#.*\r?\n|\r?\n)*)(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(text), properties: Record<string, string> = {};
  if (!found || !/^[\w-]+[ \t]*:/m.test(found[1]!)) return { properties, rest: text };
  for (const line of found[1]!.split(/\r?\n/)) {
    const [, key, said = ''] = /^([\w-]+)[ \t]*:[ \t]*(.*?)[ \t]*$/.exec(line) ?? [], name = entryOf(PROPERTIES, key?.toLowerCase() ?? ''), value = said.replace(/^(["'])(.*)\1$/, '$2').replace(/^\[(.*)\]$/, '$1');
    if (name && value && (name !== 'created' || /^\d{4}-\d\d-\d\d/.test(value))) properties[name] = name === 'created' && value.length === 10 ? `${value}T00:00:00Z` : value;
  }
  return { properties, rest: text.slice(found[0].length) };
}
