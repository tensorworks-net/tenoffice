// Many texts in Markdown begin with some lines of YAML between dashes, that say who wrote them and when. Of YAML this knows
// what is used there: words, quoted or not, over several lines, and lists of them.
import type { DocumentProperties } from '../document/document.ts';
import { entryOf } from '../entries.ts';

const PROPERTIES: Readonly<Record<string, keyof DocumentProperties>> = { title: 'title', author: 'author', description: 'description', subtitle: 'subject', subject: 'subject', keywords: 'keywords', tags: 'keywords', date: 'created', lang: 'language', category: 'category' };

export function frontMatter(text: string): { readonly properties: DocumentProperties; readonly rest: string } {
  const found = /^\ufeff?---[ \t]*\r?\n((?:\w[\w-]*[ \t]*:.*\r?\n|[ \t].*\r?\n|- .*\r?\n|#.*\r?\n|\r?\n)*)(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(text), properties: Record<string, string> = {};
  if (!found || !/^\w[\w-]*[ \t]*:/m.test(found[1]!)) return { properties, rest: text };
  for (const { key, lines } of entriesIn(found[1]!)) {
    const name = entryOf(PROPERTIES, key), value = name && wordsOf(lines);
    if (name && value && (name !== 'created' || /^\d{4}-\d\d-\d\d/.test(value))) properties[name] = name === 'created' && value.length === 10 ? `${value}T00:00:00Z` : value;
  }
  return { properties, rest: text.slice(found[0].length) };
}

function entriesIn(yaml: string): { readonly key: string; readonly lines: string[] }[] {
  const entries: { key: string; lines: string[] }[] = [];
  for (const line of yaml.split(/\r?\n/)) {
    const [, key, said = ''] = /^(\w[\w-]*)[ \t]*:([ \t].*)?$/.exec(line) ?? [];
    if (key !== undefined) entries.push({ key: key.toLowerCase(), lines: [said.trim()] });
    else if (line.trim() && line[0] !== '#') entries.at(-1)?.lines.push(line.trim());
  }
  return entries;
}

function wordsOf([said = '', ...more]: readonly string[]): string {
  if (/^[|>][+-]?\d?$/.test(said)) return more.join(said[0] === '|' ? '\n' : ' ');
  if (!said && more.length && more.every((line) => /^-(?:\s|$)/.test(line))) return more.map((line) => word(line.slice(1).trim())).join(', ');
  const all = [said, ...more].join(' ').trim(), list = /^\[(.*)\]$/.exec(all)?.[1];
  return list === undefined ? word(all) : (list.match(/"(?:\\.|[^"\\])*"|'(?:''|[^'])*'|[^,\s][^,]*/g) ?? []).map((each) => word(each.trim())).join(', ');
}
function word(text: string): string {
  if (/^".*"$/.test(text)) { try { return String(JSON.parse(text)); } catch { return text.slice(1, -1); } }
  return /^'.*'$/.test(text) ? text.slice(1, -1).replaceAll("''", "'") : text.replace(/(?<!\s)\s+#.*$/, '');
}

// The same lines, if there is something to say.
export function writeFrontMatter({ title, subject, author, created, language, category, keywords, description }: DocumentProperties): string {
  const lines = Object.entries({ title, subtitle: subject, author, date: created?.replace(/T00:00:00(?:\.0+)?Z$/, ''), lang: language, category, keywords, description }).flatMap(([key, value]) => (value ? [`${key}: ${isPlain(value) ? value : JSON.stringify(value)}\n`] : []));
  return lines.length ? `---\n${lines.join('')}---\n\n` : '';
}
// Words that YAML takes for nothing else. What is in quotes in JSON is that in YAML too.
const isPlain = (text: string): boolean => /^[\p{L}\p{N}][\p{L}\p{N} ,.()/+-]*(?::[\p{L}\p{N}]+)*[\p{L}\p{N}.)]?$/u.test(text) && !/^(?:true|false|yes|no|on|off|null|[\d.,]+)$/i.test(text) && text === text.trim();
