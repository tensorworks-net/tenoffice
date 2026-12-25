// Two documents may call different things the same, and the same thing differently. Before they are compared, what the second
// has gets the names that the first has for it.
import { entryOf } from '../../../core/entries.ts';
import { embeds, type Embed } from '../../../core/text/text.ts';
import { newId } from '../../../core/document/patch.ts';
import { equal } from '../../../core/equal.ts';
import { textsIn } from '../../../core/text/edit/index.ts';
import type { WordDocument } from '../../model.ts';
import { definitionOf } from '../../resolve/index.ts';
import { isList, rewrite } from '../clipboard/content.ts';
import { markerKey } from '../marks.ts';

export function fitted(second: WordDocument, first: WordDocument): WordDocument {
  const lists = listIds(second, first), media = freeIds(second.media, first.media), comments = freeIds(second.comments, first.comments, (a, b) => a.author === b.author && a.date === b.date);
  const definitions = freeIds(second.listDefinitions, first.listDefinitions), marks = marksOf(first);
  const taken = new Map<string, string>();
  for (const [key, name] of marksOf(second)) if (marks.has(key) && marks.get(key) !== name) taken.set(key, newId('m'));
  if (![lists, media, comments, definitions, taken].some((ids) => ids.size)) return second;

  const named = <T>(from: Readonly<Record<string, T>>, ids: ReadonlyMap<string, string>): Record<string, T> => Object.fromEntries(Object.entries(from).map(([id, value]) => [ids.get(id) ?? id, value]));
  const { kept, ...rest } = second;
  const result = rewrite(rest, (value, key) => {
    if (isList(value, key)) return lists.has(value.id) ? { ...value, id: lists.get(value.id)! } : value;
    const { type, id, definition, parent } = value;
    if (typeof definition === 'string' && definitions.has(definition)) value = { ...value, definition: definitions.get(definition)! };
    if (typeof parent === 'string' && comments.has(parent)) value = { ...value, parent: comments.get(parent)! };
    if (media.size && key !== 'media') for (const [name, item] of Object.entries(value)) if (name !== 'text' && typeof item === 'string' && media.has(item)) value = { ...value, [name]: media.get(item)! };
    if (typeof type !== 'string' || typeof id !== 'string') return value;
    const to = type === 'commentStart' || type === 'commentEnd' ? comments.get(id) : taken.get(markerKey({ type, id }) ?? '');
    return to === undefined ? value : { ...value, id: to };
  }) as Omit<WordDocument, 'kept'>;
  return {
    ...result, ...(kept && { kept }), lists: named(result.lists, lists), media: named(result.media, media), comments: named(result.comments, comments), listDefinitions: named(result.listDefinitions, definitions),
  };
}

// New ids for what has the id of something else.
function freeIds<T>(second: Readonly<Record<string, T>>, first: Readonly<Record<string, T>>, isSame: (a: T, b: T) => boolean = equal): Map<string, string> {
  return new Map(Object.entries(second).flatMap(([id, value]) => (!Object.hasOwn(first, id) || isSame(entryOf(first, id)!, value) ? [] : [[id, `${newId('', first, second)}-${id}`]])));
}

// Lists that count the same way are the same, one for one: programs number them anew when they write.
function listIds(second: WordDocument, first: WordDocument): Map<string, string> {
  const ids = new Map<string, string>(), taken = new Set<string>();
  const isSame = (id: string, other: string): boolean => equal(definitionOf(second, id)?.levels, definitionOf(first, other)?.levels) && equal(entryOf(second.lists, id)!.overrides, entryOf(first.lists, other)!.overrides);
  const all = Object.keys(second.lists), rest = all.filter((id) => !(entryOf(first.lists, id) && isSame(id, id) && taken.add(id)));
  for (const id of rest) {
    const known = Object.keys(first.lists).find((other) => !taken.has(other) && isSame(id, other)) ?? (entryOf(first.lists, id) ? newId('l', first.lists, second.lists) : id);
    taken.add(known);
    if (known !== id) ids.set(id, known);
  }
  return ids;
}

// Bookmarks and the like by their ids, with what they are.
function marksOf({ body, headers }: WordDocument): Map<string, string> {
  const marks = new Map<string, string>();
  for (const { text } of textsIn({ body, headers })) {
    for (const { embed } of embeds(text)) {
      const key = markerKey(embed);
      if (key !== undefined && embed.type.endsWith('Start') && !embed.type.startsWith('comment')) marks.set(key, String((embed as Embed & { name?: string }).name).toLowerCase());
    }
  }
  return marks;
}
