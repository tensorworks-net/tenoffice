// What a reader of a PDF can do something with: comments to open, and places to fill in. For `pages`, whose caller brings it along.
import type { LiveParts } from '../../core/paint/pages.ts';
import { around, type FieldPlace, withFields } from '../../core/paint/fields.ts';
import { transformRect } from '../../core/paint/bounds.ts';
import type { Field, Item, Note, Page, Rect, Scene } from '../../core/paint/scene.ts';
import { entryOf } from '../../core/entries.ts';
import type { Path } from '../../core/document/op.ts';
import { markersIn, textsIn } from '../../core/text/edit/index.ts';
import { LINE_BREAK, plainText, textLength, type RichText } from '../../core/text/text.ts';
import { CHECKED, UNCHECKED } from '../defaults.ts';
import type { Comment, ControlStart, ControlSymbol, FieldStart, FormField, WordDocument } from '../model.ts';
import { textBetween } from '../fields/survey.ts';
import { authorColor, chosen } from './inlines.ts';
import type { WordLayout } from './layout.ts';
import { commentAnchors, commentRects } from './hits.ts';
import { type PlacedRects, selectionRects } from './positions.ts';

export type Live = (layout: WordLayout, index: number, page: Page) => Page;

export const livePage = ({ notes, fields }: LiveParts): Live => {
  // Of the whole document at once, by page.
  const found = new WeakMap<WordLayout, { readonly notes: readonly (readonly [number, Note])[]; readonly places: readonly (readonly [number, FieldPlace])[] }>();
  return (layout, index, page) => {
    let known = found.get(layout);
    if (!known) found.set(layout, known = { notes: notes ? notesOf(layout) : [], places: fields ? placesOf(layout) : [] });
    const here = <T>(all: readonly (readonly [number, T])[]): T[] => all.flatMap(([page, one]) => (page === index ? [one] : []));
    const remarks = here(known.notes);
    return { ...page, scene: withFields(page.scene, here(known.places)), ...(remarks.length > 0 && { notes: remarks }) };
  };
};

// ---- comments ----

const LIGHT = 0.35;                        // of the author's color, for words to be read through it

function notesOf(layout: WordLayout): [number, Note][] {
  const { comments } = layout.document, answers = Object.entries(comments).filter(([, { parent }]) => parent !== undefined);
  return commentAnchors(layout).flatMap((anchor): [number, Note][] => {
    const comment = entryOf(comments, anchor.id), [first] = commentRects(layout, anchor);
    if (!comment || comment.parent !== undefined || !first) return [];
    const rects = onPage(first), { author, date } = comment, [red, green, blue] = authorColor(author), pale = (value: number): number => Math.round(255 - (255 - value) * LIGHT);
    const thread = [saidIn(comment), ...answers.filter(([, { parent }]) => parent === anchor.id).map(([, answer]) => `${answer.author}: ${saidIn(answer)}`)];
    return [[first.page, {
      text: thread.join('\n\n'), author, date, x: rects[0]!.x, y: rects[0]!.y, color: [pale(red), pale(green), pale(blue), 1], ...(anchor.to > anchor.from && { on: rects }),
    }]];
  });
}
const saidIn = ({ content }: Comment): string => plainText(content).trim();
const onPage = ({ matrix, rects }: PlacedRects): Rect[] => rects.map((rect) => transformRect(matrix, rect));

// ---- places to fill in ----

function placesOf(layout: WordLayout): [number, FieldPlace][] {
  const { document } = layout, found: [number, FieldPlace][] = [];
  let unnamed = 0;
  const add = (path: Path, from: number, to: number, said: Unplaced | undefined, symbols?: Symbols): void => {
    const placed = said ? selectionRects(layout, path, from, Math.max(to, from + 1)) : [];
    if (!said || !placed[0] || placed.length > 1) return; // one that goes on on the next page stays as it is printed
    const field = said.name ? said : { ...said, name: `${ASKED[said.kind]} ${++unnamed}` };
    const place = placed[0], rects = onPage(place), bounds = around(rects), isOne = rects.every(({ y }) => Math.abs(y - rects[0]!.y) < 1);
    const right = field.kind === 'text' || field.kind === 'choice' ? { reach: Math.min(bounds.x + ROOM, layout.pages[place.page]!.width - MARGIN) } : {};
    found.push([place.page, { field: { ...field, bounds, ...(!isOne && { lines: true }) }, ...(isOne && right), ...(field.kind === 'checkbox' && { other: (items) => turned(items, field.checked === true, bounds, symbols) }) }]);
  };
  for (const { path, text } of textsIn(document.body, ['body'])) {
    for (const { start, end, embed } of markersIn(text).pairs) {
      if (embed.type === 'controlStart') add(path, start + 1, end, controlField(document, embed as ControlStart, text, start + 1, end), (embed as ControlStart).symbols ?? { checked: CHECKED, unchecked: UNCHECKED });
      const { form } = embed as FieldStart;
      if (embed.type === 'fieldStart' && form) add(path, form.type === 'text' ? start + 1 : start, end, formField(form, text, start + 1, end));
    }
    if (path.at(-3) !== 'cells') continue;
    const cell = path.slice(0, -1).reduce<unknown>((value, key) => (value as Record<string | number, unknown> | undefined)?.[key], { ...document }) as { readonly props?: { readonly controls?: { readonly start?: readonly ControlStart[] } } } | undefined;
    for (const control of cell?.props?.controls?.start ?? []) add(path, 0, textLength(text), controlField(document, control, text, 0, textLength(text)), control.symbols);
  }
  return found;
}
type Symbols = { readonly checked: ControlSymbol; readonly unchecked: ControlSymbol };
const ROOM = 200, MARGIN = 36;             // how wide a place for a line may be, and what stays free at the edge of the page

const KINDS: Readonly<Partial<Record<ControlStart['kind'], Field['kind']>>> = { text: 'text', richText: 'text', date: 'text', checkbox: 'checkbox', dropdown: 'choice', comboBox: 'choice' };
const ASKED: Readonly<Record<Field['kind'], string>> = { text: 'Text', choice: 'Choice', checkbox: 'Box', radio: 'Button' };
type Unplaced = Omit<Field, 'bounds'>;

function controlField(document: WordDocument, control: ControlStart, text: RichText, from: number, to: number): Unplaced | undefined {
  const { kind: type, alias, tag, lock, placeholder, items = [], checked = false, multiline } = control, kind = KINDS[type];
  // One with other controls or pictures in it is only a frame around them.
  if (!kind || lock === 'content' || lock === 'both' || (type === 'richText' && hasMore(text, from, to))) return undefined;
  const value = placeholder ? '' : textBetween(text, from, to).replaceAll(LINE_BREAK, '\n').trim();
  return {
    kind, name: tag || alias || '', ...((alias || tag) && { label: alias || tag }),
    ...(kind === 'checkbox' ? { checked } : { value }), ...(kind === 'choice' && { choices: items.filter(({ text }) => text), open: type === 'comboBox' }), ...(multiline && { lines: true }),
  };
}
const hasMore = (text: RichText, from: number, to: number): boolean => textBetween(text, from, to).includes('\ufffc') || markersIn(text).pairs.some(({ start, end, embed }) => start >= from && end < to && (embed.type === 'controlStart' || embed.type === 'fieldStart'));

function formField(form: FormField, text: RichText, from: number, to: number): Unplaced | undefined {
  const { type, name, enabled, checked, default: usual, entries = [], maxLength, input } = form;
  if (enabled === false || input === 'calculated') return undefined;
  const title = { kind: type === 'dropdown' ? 'choice' : type, name: name ?? '', ...(name && { label: name }) } as const;
  if (type === 'checkbox') return { ...title, checked: checked ?? usual === true };
  if (type === 'dropdown') return { ...title, value: chosen(form), choices: entries.map((text) => ({ text })) };
  return { ...title, value: textBetween(text, from, to).trim(), ...(maxLength && { longest: maxLength }) };
}

// A box is a letter, of which there are two, or it is drawn, with a cross in it.
function turned(items: Scene, isChecked: boolean, bounds: Rect, symbols?: Symbols): Scene {
  const other = symbols?.[isChecked ? 'unchecked' : 'checked'];
  return items.map((item): Item => {
    if (item.type === 'group') return { ...item, items: turned(item.items, isChecked, bounds, symbols) };
    if (item.type === 'text' && other && item.text.trim()) return { ...item, text: other.text, font: { ...item.font, family: other.font ?? item.font.family } };
    if (item.type !== 'path') return item;
    const box = item.path.slice(0, 5), [, [, right, top] = ['L', 0, 0], [, , bottom] = ['L', 0, 0], [, left] = ['L', 0, 0]] = box as unknown as [string, number, number][];
    return { ...item, path: isChecked ? box : [...box, ['M', left, top], ['L', right, bottom], ['M', right, top], ['L', left, bottom]] } as Item;
  });
}
