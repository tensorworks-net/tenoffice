// Making what comes from one document fit for another: its styles, lists, pictures and comments are found there again or
// brought along, under ids that are free.
import { resolveColor, toHex, type Color } from '../../../core/color.ts';
import type { Media } from '../../../core/document/document.ts';
import type { Op } from '../../../core/document/op.ts';
import { newId } from '../../../core/document/patch.ts';
import { copies } from '../../../core/drawing/edit/ids.ts';
import { entryOf } from '../../../core/entries.ts';
import { equal } from '../../../core/equal.ts';
import { NO_LIST, type FontNames, type ParagraphProps } from '../../../core/text/properties.ts';
import type { RichText } from '../../../core/text/text.ts';
import type { Comment, InlineDrawing, List, ListDefinition, Style, WordDocument } from '../../model.ts';
import { themeFont } from '../../resolve/character.ts';
import { NOTHING } from '../../resolve/nothing.ts';
import { definitionOf, styleSheet } from '../../resolve/styles.ts';
import { bookmarksIn } from '../marks.ts';
import { hasStyle, isList, rewrite } from './content.ts';

export interface Adapted {
  readonly body: RichText;
  readonly ops: readonly Op[];             // that bring along what it needs
}

type Ids = ReadonlyMap<string, string>;
type Value = Readonly<Record<string, unknown>>;

// `keepLook`: a style that is another one here comes along beside the one here, and colors and fonts of its theme stay
// what they are there. Otherwise what is called the same looks as it does here.
// `headers`: those that are here already, by what they are there. `anew`: lists that count from their start again even if
// the same one is here. `joined`: those that become a certain one here.
export function adapt(document: WordDocument, from: WordDocument, keepLook: boolean, { headers: known, anew, joined }: { readonly joined?: ReadonlyMap<string, string>; readonly headers?: ReadonlyMap<RichText, string>; readonly anew?: ReadonlySet<string> | undefined } = {}): Adapted {
  const ops: Op[] = [], source = keepLook && !equal(themeOf(from), themeOf(document)) ? withoutTheme(from) : from;
  const styles = keepLook ? stylesBeside(document, source) : stylesByName(document, source), media = mediaOf(document, source), lists = listsOf(document, source, anew, joined);
  const comments = new Map(Object.keys(source.comments).map((id) => [id, newId('c', document.comments, source.comments)])), headers = new Map(Object.entries(source.headers).map(([id, text]) => [id, known?.get(text) ?? newId('h', document.headers, source.headers)]));
  const marks = new Map<string, string>(), names = new Set(bookmarksIn(document).map(({ name }) => name.toLowerCase())), dropped = new Set<string>();

  const change = (value: Value, key: string): unknown => {
    const { type, id } = value;
    if (type === 'paragraph' && (value['props'] as ParagraphProps | undefined)?.list === null) value = { ...value, props: { ...(value['props'] as Value), list: NO_LIST } };
    if (hasStyle(value, key)) value = replaced(value, 'style', styles.ids);
    else if (type === 'paragraph' && styles.normal !== undefined && 'content' in value) value = { ...value, props: withStyle(value['props'] as Value, styles.normal) };
    if (isList(value, key)) return replaced(value, 'id', lists.ids);
    if (key === 'headers' || key === 'footers') return Object.fromEntries(Object.entries(value).map(([variant, id]) => [variant, headers.get(id as string) ?? id]));
    if (media.ids.size) for (const [name, item] of Object.entries(value)) if (name !== 'text' && typeof item === 'string' && media.ids.has(item)) value = { ...value, [name]: media.ids.get(item)! };
    if (typeof type !== 'string' || !(type.endsWith('Start') || type.endsWith('End') || type === 'drawing')) return value;
    if (type === 'drawing') return { ...value, drawing: copies([(value as unknown as InlineDrawing).drawing]).drawings[0] };
    if (type.startsWith('comment')) return replaced(value, 'id', comments);
    if (type.startsWith('move')) return undefined;
    if (type.startsWith('control')) return id === undefined ? value : { ...value, id: String(crypto.getRandomValues(new Int32Array(1))[0]) };
    if (type.startsWith('field') || typeof id !== 'string') return value;
    // Of two bookmarks with one name the one that has been here stays.
    if (type === 'bookmarkStart' && names.has(String(value['name']).toLowerCase())) dropped.add(id);
    const kind = `${type.replace(/(?:Start|End)$/, '')} ${id}`;
    if (!marks.has(kind)) marks.set(kind, newId('m'));
    return { ...value, id: marks.get(kind)! };
  };
  const adapted = <T>(value: T): T => rewrite(value, change) as T;

  const body = adapted(source.body), gone = new Set([...dropped].map((id) => marks.get(`bookmark ${id}`)!));
  const put = (part: string, id: string, set: unknown): void => void ops.push({ path: [part, id], set });
  for (const [id, set] of styles.added) put('styles', id, adapted(set));
  for (const [id, set] of lists.definitions) put('listDefinitions', id, adapted(set));
  for (const [id, set] of lists.added) put('lists', id, set);
  for (const [id, set] of media.added) put('media', id, set);
  for (const [id, set] of Object.entries(source.headers)) if (!known?.has(set)) put('headers', headers.get(id)!, adapted(set));
  for (const [id, set] of Object.entries(source.comments)) {
    const { parent, ...comment } = adapted<Comment>(set), of = parent === undefined ? undefined : comments.get(parent);
    put('comments', comments.get(id)!, { ...comment, ...(of !== undefined && { parent: of }) });
  }
  return { body: gone.size ? rewrite(body, (value) => (String(value['type']).startsWith('bookmark') && gone.has(value['id'] as string) ? undefined : value)) as RichText : body, ops };
}

function replaced(value: Value, key: string, ids: Ids): Value {
  const to = ids.get(entryOf(value, key) as string);
  return to === undefined || to === entryOf(value, key) ? value : { ...value, [key]: to };
}
const withStyle = (props: Value, style: string): Value => (props['style'] === undefined ? { ...props, style } : props);

// ---- styles ----

interface Styles {
  readonly ids: Ids;
  readonly added: readonly (readonly [string, Style])[];
  readonly normal?: string;                // for paragraphs that name none
}

const nameOf = ({ type, name }: Style): string => `${type} ${name.toLowerCase()}`;
const defaultsOf = ({ styles }: WordDocument): Map<string, string> => new Map(Object.entries(styles).filter(([, style]) => style.default).map(([id, { type }]) => [type, id]));

export function stylesNamed({ styles }: WordDocument): (style: Style) => string | undefined {
  const names = new Map(Object.entries(styles).map(([id, style]) => [nameOf(style), id]));
  return (style) => names.get(nameOf(style));
}

function stylesByName(document: WordDocument, source: WordDocument): Styles {
  const here = stylesNamed(document), defaults = defaultsOf(document);
  const ids = new Map<string, string>(), added: [string, Style][] = [], taken = new Set<string>();
  for (const [id, style] of Object.entries(source.styles)) {
    const known = (style.default ? defaults.get(style.type) : undefined) ?? here(style);
    if (known === undefined) added.push([free(id, document, taken), style]);
    ids.set(id, known ?? added.at(-1)![0]);
  }
  return { ids, added: linked(added, ids, taken) };
}

function stylesBeside(document: WordDocument, source: WordDocument): Styles {
  const here = stylesNamed(document), defaults = defaultsOf(document), taken = new Set<string>();
  const freeName = namesBeside(document, source);
  const sameDefaults = equal(document.defaults, source.defaults), ids = new Map<string, string>(), added: [string, Style][] = [];
  const isSame = (id: string, other: string, depth = 0): boolean => {
    const [a, b] = [entryOf(source.styles, id), entryOf(document.styles, other)];
    if (!a || !b || depth > 20 || !equal(lookOf(a), lookOf(b))) return false;
    if (a.basedOn === undefined || b.basedOn === undefined) return a.basedOn === b.basedOn && (sameDefaults || a.type === 'character');
    return isSame(a.basedOn, b.basedOn, depth + 1);
  };
  for (const [id, style] of Object.entries(source.styles)) {
    const known = here(style) ?? (style.default ? defaults.get(style.type) : undefined);
    if (known !== undefined && isSame(id, known)) {
      ids.set(id, known);
      continue;
    }
    const to = free(id, document, taken), { default: _, ...rest } = style;
    // What was said by the defaults has to be said by the styles that all others are based on, and what only those here say taken back.
    const root = style.basedOn === undefined && style.type !== 'character' && style.type !== 'list' && !sameDefaults;
    const name = freeName(style.name);
    added.push([to, {
      ...rest, name, ...(name !== style.name && { custom: true }),
      ...(root && {
        character: { ...against(document.defaults.character), ...source.defaults.character, ...style.character },
        paragraph: { ...against(document.defaults.paragraph), ...source.defaults.paragraph, ...style.paragraph },
      }),
    }]);
    ids.set(id, to);
  }
  const normal = defaultsOf(source).get('paragraph'), own = normal === undefined ? undefined : ids.get(normal);
  return { ids, added: linked(added, ids, taken), ...(own !== undefined && own !== defaults.get('paragraph') && { normal: own }) };
}

const against = (defaults: object | undefined): object => Object.fromEntries(Object.keys(defaults ?? {}).flatMap((key) => { const nothing = entryOf(NOTHING, key); return nothing === undefined ? [] : [[key, nothing]]; }));

const lookOf = ({ type, character, paragraph, table, row, cell, conditions }: Style): Partial<Style> => ({ type, ...Object.fromEntries(Object.entries({ character, paragraph, table, row, cell, conditions }).filter(([, value]) => value !== undefined)) });

function free(id: string, { styles }: WordDocument, taken: Set<string>): string {
  let result = id;
  for (let i = 1; Object.hasOwn(styles, result) || taken.has(result); i++) result = `${id}${i}`;
  taken.add(result);
  return result;
}

// A name made up to avoid a collision must also leave room for styles to come.
function namesBeside(document: WordDocument, source: WordDocument): (name: string) => string {
  const used = new Map(Object.values(document.styles).map(({ name }) => [name.toLowerCase(), 2]));
  const reserved = new Set(Object.values(source.styles).map(({ name }) => name.toLowerCase()));
  return (name) => {
    const key = name.toLowerCase();
    let next = used.get(key);
    if (next === undefined) {
      used.set(key, 2);
      return name;
    }
    while (used.has(`${key} (${next})`) || reserved.has(`${key} (${next})`)) next++;
    used.set(key, next + 1);
    used.set(`${key} (${next})`, 2);
    return `${name} (${next})`;
  };
}

// Styles name others: those they are based on, that follow them, that go with them.
const linked = (added: readonly [string, Style][], ids: Ids, taken: ReadonlySet<string>): [string, Style][] => added.map(([id, style]) => {
  const others = (['basedOn', 'next', 'linked'] as const).flatMap((key) => (style[key] === undefined ? [] : [[key, ids.get(style[key])] as const]));
  const { basedOn: _, next: _next, linked: _linked, ...rest } = style;
  // A pair is one only if both know of it.
  return [id, { ...rest, ...Object.fromEntries(others.filter(([key, other]) => other !== undefined && (key !== 'linked' || taken.has(other)))) }];
});

// ---- lists ----

function listsOf(document: WordDocument, source: WordDocument, anew?: ReadonlySet<string>, joined?: ReadonlyMap<string, string>): { readonly ids: Ids; readonly added: readonly (readonly [string, List])[]; readonly definitions: readonly (readonly [string, ListDefinition])[] } {
  const ids = new Map<string, string>(joined), made = new Map<string, string>(), definitions: [string, ListDefinition][] = [], added: [string, List][] = [], bullets = Object.keys(document.lists);
  for (const [id, list] of Object.entries(source.lists)) {
    const definition = definitionOf(source, id), again = anew?.has(id);
    if (!definition || joined?.has(id)) continue;
    const isSame = (other: string): boolean => equal(definitionOf(document, other)?.levels, definition.levels) && equal(entryOf(document.lists, other)?.overrides, list.overrides);
    // The same list, or one with the same bullets, which are not counted.
    const known = again ? undefined : isSame(id) ? id : definition.levels[0]?.format === 'bullet' ? bullets.find(isSame) : undefined;
    if (known !== undefined) {
      ids.set(id, known);
      continue;
    }
    let own = again && equal(entryOf(document.listDefinitions, list.definition), definition) ? list.definition : made.get(list.definition);
    if (own === undefined) {
      const { styleLink: _, numberingStyle: _style, code: _code, ...rest } = definition;
      made.set(list.definition, (own = newId('d', document.listDefinitions)));
      definitions.push([own, rest]);
    }
    const to = newId('l', document.lists);
    ids.set(id, to);
    const first = list.overrides?.[0], start = first?.start ?? definition.levels[0]?.start ?? 1; // or those of one definition count on from each other
    added.push([to, { ...list, definition: own, ...(again && { overrides: { ...list.overrides, 0: { ...first, start } } }) }]);
  }
  return { ids, added, definitions };
}

// ---- media ----

function mediaOf(document: WordDocument, source: WordDocument): { readonly ids: Ids; readonly added: readonly (readonly [string, Media])[] } {
  const ids = new Map<string, string>(), added: [string, Media][] = [], here = Object.entries(document.media);
  const isSame = (a: Media | undefined, b: Media): boolean => a !== undefined && a.type === b.type && a.data.length === b.data.length && equal(a.data, b.data);
  for (const [id, media] of Object.entries(source.media)) {
    const known = isSame(entryOf(document.media, id), media) ? id : here.find(([, other]) => isSame(other, media))?.[0];
    const to = known ?? (Object.hasOwn(document.media, id) ? id.replace(/(?=\.\w+$|$)/, `-${newId('')}`) : id);
    if (known === undefined) added.push([to, media]);
    if (to !== id) ids.set(id, to);
  }
  return { ids, added };
}

// ---- the theme ----

const themeOf = ({ theme: { colors, major, minor }, settings: { colorMap } }: WordDocument): unknown => [colors, major.latin, minor.latin, colorMap];

// Colors and fonts as they are instead of what the theme calls them.
function withoutTheme(source: WordDocument): WordDocument {
  const { colors } = styleSheet(source);
  const plain = <T>(value: T): T => rewrite(value, (value, key) => {
    if (typeof value['theme'] === 'string') {
      const rgba = resolveColor(value as unknown as Color, colors);
      return { rgb: toHex(rgba), ...(rgba[3] < 1 && { changes: [['alpha', rgba[3]]] }) } satisfies Color;
    }
    if (key !== 'font' || !Object.values(value).every((name) => typeof name === 'string')) return value; // the style of a shape has one too
    return Object.fromEntries(Object.entries(value as FontNames).flatMap(([script, name]) => {
      const font = name.startsWith('+') ? themeFont(name, source) : name;
      return font ? [[script, font]] : [];
    }));
  }) as T;
  return { ...source, body: plain(source.body), styles: plain(source.styles), defaults: plain(source.defaults), listDefinitions: plain(source.listDefinitions), headers: plain(source.headers), comments: plain(source.comments) };
}
