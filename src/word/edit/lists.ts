// Lists. A paragraph says which list it is in and at what level; the list has a definition with the format of its nine levels.
// Lists of one definition count on together, unless one has a start of its own.
import type { Op, Path } from '../../core/document/op.ts';
import { newId, setProps } from '../../core/document/patch.ts';
import { equal } from '../../core/equal.ts';
import type { Patch } from '../../core/text/delta.ts';
import { formatParagraphRanges, paragraphsIn, textOf, type ParagraphAt, type TextEdit, type TextRange, type TextSelection } from '../../core/text/edit/index.ts';
import type { ParagraphProps } from '../../core/text/properties.ts';
import { isParagraph } from '../../core/text/text.ts';
import type { List, ListDefinition, ListLevel, WordDocument } from '../model.ts';
import { definitionOf, listOf, styleSheet } from '../resolve/index.ts';
import { rangesOf } from './cells.ts';
import { builtInStyle, defaultStyle } from './context.ts';
import { indentParagraphs } from './format.ts';
import { unlisted } from './text.ts';

// ---- what lists look like ----

const nine = (level: (index: number) => ListLevel): ListLevel[] => Array.from({ length: 9 }, (_, i) => level(i));
const indent = (index: number, hanging = 18): ParagraphProps => ({ indentStart: 36 * (index + 1), indentFirst: -hanging });

const BULLETS = [{ text: '\uf0b7', font: 'Symbol' }, { text: 'o', font: 'Courier New' }, { text: '\uf0a7', font: 'Wingdings' }];
const NUMBERS = ['decimal', 'lowerLetter', 'lowerRoman'];

export const bulletLevels = (bullets: readonly { readonly text: string; readonly font?: string }[] = BULLETS): ListLevel[] => nine((i) => {
  const { text, font } = bullets[i % bullets.length]!;
  return { start: 1, format: 'bullet', text, align: 'start', paragraph: indent(i), ...(font && { character: { font: { latin: font, other: font, hint: 'eastAsian' } } }) };
});

// 1. a. i. and so on; `text` has % where the number goes: '%)'.
export const numberLevels = (formats: readonly string[] = NUMBERS, text = '%.'): ListLevel[] => nine((i) => {
  const format = formats[i % formats.length]!, roman = format.endsWith('Roman');
  return { start: 1, format, text: text.replace('%', `%${i + 1}`), align: roman ? 'end' : 'start', paragraph: indent(i, roman ? 9 : 18) };
});

// 1. 1.1. 1.1.1. and so on
export const outlineLevels = (): ListLevel[] => nine((i) => ({
  start: 1, format: 'decimal', text: Array.from({ length: i + 1 }, (_, level) => `%${level + 1}.`).join(''), align: 'start',
  paragraph: { indentStart: 18 + 21.6 * i, indentFirst: -(18 + 3.6 * i) },
}));

export type ListKind = 'bullet' | 'number';
const LEVELS: Readonly<Record<ListKind, () => ListLevel[]>> = { bullet: bulletLevels, number: numberLevels };
const kindOf = (level: ListLevel | undefined): ListKind | undefined => level && (level.format === 'bullet' || level.picture ? 'bullet' : 'number');

// ---- which one it is ----

type InList = NonNullable<ParagraphProps['list']>;
export interface ListAt extends InList {
  readonly kind: ListKind;
  readonly format: ListLevel;
}

export function listAt(document: WordDocument, props: ParagraphProps): ListAt | undefined {
  const list = listOf(document, props), format = list ? styleSheet(document).level(list) : undefined;
  return list && format ? { ...list, format, kind: kindOf(format)! } : undefined;
}

// The list that all of the selection is in; undefined if it is in none or in several.
export function listIn(document: WordDocument, selection: TextSelection): ListAt | undefined {
  const [first, ...others] = selected(document, selection).map(({ paragraph }) => listAt(document, paragraph.props));
  return others.every((other) => other?.id === first?.id && other?.kind === first?.kind) ? first : undefined;
}

const selected = (document: WordDocument, selection: TextSelection): (ParagraphAt & { readonly path: Path })[] =>
  rangesOf(document, selection).flatMap((range) => paragraphsOf(document, range).map((at) => ({ ...at, path: range.path })));

// Of several paragraphs, those that are empty are none of the list's items.
function paragraphsOf(document: WordDocument, { path, from, to }: TextRange): ParagraphAt[] {
  const all = [...paragraphsIn(textOf(document, path), from, to)], filled = all.filter(({ paragraph }) => paragraph.content.length);
  return filled.length ? filled : all;
}

// ---- making and leaving ----

// Bullets or numbers on, or off if all of the selection has them. The list goes on with one of the same kind right before
// or after it. `levels`: how a new one is to look.
export function toggleList(document: WordDocument, selection: TextSelection, kind: ListKind, levels?: readonly ListLevel[]): TextEdit {
  const paragraphs = selected(document, selection), lists = paragraphs.map(({ paragraph }) => listAt(document, paragraph.props));
  if (!levels && lists.length && lists.every((list) => list?.kind === kind)) {
    return { ops: format(document, selection, ({ paragraph }) => unlisted(document, paragraph.props)), selection };
  }
  const wanted = levels ?? LEVELS[kind]();
  const beside = levels ? undefined : besideList(document, paragraphs, kind);
  const { id, ops } = beside !== undefined ? { id: beside, ops: [] } : listFor(document, wanted, kind);
  const style = builtInStyle(document, 'ListParagraph'), normal = defaultStyle(document);
  let styled = false;
  const changes = format(document, selection, ({ paragraph: { props } }) => {
    const plain = props.style === undefined || props.style === normal;
    styled ||= plain;
    return { list: { id, level: listOf(document, props)?.level ?? 0 }, indentStart: null, indentFirst: null, ...(plain && { style: style.id }) };
  });
  return { ops: [...ops, ...(styled ? style.ops : []), ...changes], selection };
}

function format(document: WordDocument, selection: TextSelection, change: (at: ParagraphAt) => Patch<ParagraphProps>): Op[] {
  const chosen = new Set(selected(document, selection).map(({ paragraph }) => paragraph));
  return formatParagraphRanges(document, rangesOf(document, selection), (at) => (chosen.has(at.paragraph) ? change(at) : {}));
}

function besideList(document: WordDocument, paragraphs: readonly (ParagraphAt & { readonly path: Path })[], kind: ListKind): string | undefined {
  const first = paragraphs[0], last = paragraphs.at(-1);
  if (!first || !last) return undefined;
  for (const block of [textOf(document, first.path).blocks[first.index - 1], textOf(document, last.path).blocks[last.index + 1]]) {
    const list = isParagraph(block) ? listAt(document, block.props) : undefined;
    if (list?.kind === kind) return list.id;
  }
  return undefined;
}

// A list that looks like this. Bullets are not counted, so any list with the same ones will do.
function listFor(document: WordDocument, levels: readonly ListLevel[], kind: ListKind): { readonly id: string; readonly ops: readonly Op[] } {
  const known = kind === 'bullet' && Object.keys(document.lists).find((id) => !document.lists[id]!.overrides && equal(definitionOf(document, id)?.levels, levels));
  if (known) return { id: known, ops: [] };
  const definition = newId('d', document.listDefinitions), id = newId('l', document.lists);
  return { id, ops: [{ path: ['listDefinitions', definition], set: { type: 'hybrid', levels } satisfies ListDefinition }, { path: ['lists', id], set: { definition } satisfies List }] };
}

// ---- levels ----

// Items go a level down or up; other paragraphs are indented.
export function indentList(document: WordDocument, selection: TextSelection, direction: -1 | 1): TextEdit {
  if (!selected(document, selection).some(({ paragraph }) => listOf(document, paragraph.props))) return indentParagraphs(document, selection, direction);
  return changeLevels(document, selection, (level) => level + direction);
}
export const setListLevel = (document: WordDocument, selection: TextSelection, level: number): TextEdit => changeLevels(document, selection, () => level);

function changeLevels(document: WordDocument, selection: TextSelection, to: (level: number) => number): TextEdit {
  const { level: levelOf } = styleSheet(document);
  const ops = format(document, selection, ({ paragraph: { props } }) => {
    const list = listOf(document, props);
    if (!list) return {};
    const level = Math.max(0, Math.min((definitionOf(document, list.id)?.levels.length || 9) - 1, to(list.level)));
    if (level === list.level) return {};
    // Headings and the like: the level goes with a style.
    const now = levelOf(list)?.style, style = levelOf({ id: list.id, level })?.style;
    if (now !== undefined && now === props.style && style !== undefined && document.styles[style]) return { style, list: null };
    return { list: { id: props.list?.id ?? list.id, level }, indentStart: null, indentFirst: null };
  });
  return { ops, selection };
}

// Changes the format of the level that the selection is in: the bullet, the kind of number, its indents. In all of the list.
export function modifyListLevel(document: WordDocument, selection: TextSelection, change: Patch<ListLevel>): TextEdit {
  const list = listIn(document, selection);
  return { ops: list ? setProps<ListLevel>(document, levelPath(document, list), change) : [], selection };
}

function levelPath(document: WordDocument, { id, level }: InList): Path {
  if (document.lists[id]?.overrides?.[level]?.level) return ['lists', id, 'overrides', level, 'level'];
  const definition = definitionOf(document, id), key = Object.keys(document.listDefinitions).find((one) => document.listDefinitions[one] === definition);
  return ['listDefinitions', key!, 'levels', level];
}

// ---- counting ----

// Items from this one on, as far as they are in the same list, become one that starts at a number of its own.
export function restartList(document: WordDocument, selection: TextSelection, start = 1): TextEdit {
  const at = selected(document, selection)[0], list = at && listOf(document, at.paragraph.props), old = list && document.lists[list.id];
  if (!old) return { ops: [], selection };
  const id = newId('l', document.lists);
  const set: List = { ...old, overrides: { ...old.overrides, [list.level]: { ...old.overrides?.[list.level], start } } };
  return { ops: [{ path: ['lists', id], set }, ...moveItems(document, at.path, at.index, list.id, id)], selection };
}

// Counts on from the list of the same kind before this one.
export function continueList(document: WordDocument, selection: TextSelection): TextEdit {
  const at = selected(document, selection)[0], list = at && listAt(document, at.paragraph.props);
  if (!list) return { ops: [], selection };
  const { blocks } = textOf(document, at.path);
  for (let i = at.index - 1; i >= 0; i--) {
    const block = blocks[i], before = isParagraph(block) ? listAt(document, block.props) : undefined;
    if (before && before.id !== list.id && before.kind === list.kind) return { ops: moveItems(document, at.path, at.index, list.id, before.id), selection };
  }
  return { ops: [], selection };
}

function moveItems(document: WordDocument, path: Path, index: number, from: string, to: string): Op[] {
  return formatParagraphRanges(document, [{ path, from: 0, to: Infinity }], (at) => {
    const list = at.index >= index ? listOf(document, at.paragraph.props) : undefined;
    return list?.id === from ? { list: { id: to, level: list.level } } : {};
  });
}
