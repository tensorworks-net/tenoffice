// What a text consists of, however deep: changing something everywhere in it, and finding out what it needs of the document
// around it.
import { entryOf, setEntry } from '../../../core/entries.ts';
import type { WordDocument } from '../../model.ts';

type Any = Readonly<Record<string, unknown>>;

// Goes through a value from the inside out. `change` gets every object, and the key it has in the one around it; what it
// gives takes its place, and undefined takes it out, an object in a line with what the line has for it. Whatever stays the
// same is the same object.
export function rewrite(value: unknown, change: (value: Any, key: string) => unknown, key = ''): unknown {
  if (typeof value !== 'object' || value === null || ArrayBuffer.isView(value)) return value;
  if (Array.isArray(value)) {
    if (typeof value[0] !== 'object') return value;
    const items = value.map((item) => rewrite(item, change, key)).filter((item) => item !== undefined);
    return items.length === value.length && items.every((item, i) => item === value[i]) ? value : items;
  }
  let copy: Record<string, unknown> | undefined;
  for (const [name, old] of Object.entries(value)) {
    const next = rewrite(old, change, name);
    if (next === old) continue;
    if (next === undefined && name === 'embed') return undefined;
    copy ??= { ...value };
    if (next === undefined) delete copy[name];
    else setEntry(copy, name, next);
  }
  return change(copy ?? (value as Any), key);
}

// A line of a border has a `style` too, but it is none of the document's.
export const hasStyle = (value: Any, key: string): value is Any & { readonly style: string } =>
  typeof value['style'] === 'string' && !(typeof value['width'] === 'number' && /^(?:border|top|bottom|start|end|left|right|inside|diagonal)/.test(key));
export const isList = (value: Any, key: string): value is Any & { readonly id: string } => key === 'list' && typeof value['id'] === 'string';

export interface Needs {
  readonly styles: Set<string>;
  readonly lists: Set<string>;
  readonly definitions: Set<string>;
  readonly media: Set<string>;
  readonly comments: Set<string>;
  readonly headers: Set<string>;
}

// All that some content refers to, and what that refers to in turn.
export function needsOf(document: WordDocument, content: unknown): Needs {
  const needs: Needs = { styles: new Set(), lists: new Set(), definitions: new Set(), media: new Set(), comments: new Set(), headers: new Set() };
  const { styles, lists, listDefinitions, media, comments, headers } = document;
  // The base styles of a single paragraph can form a chain thousands deep.
  const pending: unknown[] = [];
  const add = (into: Set<string>, id: unknown, from: Readonly<Record<string, unknown>>): void => {
    if (typeof id !== 'string' || into.has(id) || !Object.hasOwn(from, id)) return;
    into.add(id);
    pending.push(entryOf(from, id));
  };
  const look = (value: unknown): void => void rewrite(value, (value, key) => {
    if (hasStyle(value, key)) add(needs.styles, value.style, styles);
    if (isList(value, key)) add(needs.lists, value.id, lists);
    if (key === 'headers' || key === 'footers') for (const id of Object.values(value)) add(needs.headers, id, headers);
    for (const name of ['basedOn', 'linked', 'next', 'styleLink', 'numberingStyle']) add(needs.styles, entryOf(value, name), styles);
    add(needs.definitions, value['definition'], listDefinitions);
    if (value['type'] === 'commentStart' || value['type'] === 'commentEnd') add(needs.comments, value['id'], comments);
    // Files have different names in different kinds of drawings.
    for (const [name, item] of Object.entries(value)) if (name !== 'text' && typeof item === 'string') add(needs.media, item, media);
    return value;
  });
  look(content);
  for (const [id, style] of Object.entries(styles)) if (style.default && style.type !== 'list') add(needs.styles, id, styles);
  while (pending.length) look(pending.pop());
  // The answers to a comment go with it.
  for (const [id, { parent }] of Object.entries(comments)) if (parent !== undefined && needs.comments.has(parent)) add(needs.comments, id, comments);
  while (pending.length) look(pending.pop());
  return needs;
}

const pick = <T>(from: Readonly<Record<string, T>>, ids: ReadonlySet<string>): Record<string, T> => Object.fromEntries(Object.entries(from).filter(([id]) => ids.has(id)));

// The document with none but the styles, lists, pictures, comments and headers that its body needs.
export function onlyNeeded(document: WordDocument): WordDocument {
  const { styles, lists, listDefinitions, media, comments, headers } = document, needs = needsOf(document, document.body);
  return {
    ...document, styles: pick(styles, needs.styles), lists: pick(lists, needs.lists), listDefinitions: pick(listDefinitions, needs.definitions),
    media: pick(media, needs.media), comments: pick(comments, needs.comments), headers: pick(headers, needs.headers),
  };
}
