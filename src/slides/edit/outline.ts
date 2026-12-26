// The outline of a presentation: its titles and what stands below them. The texts are those on the slides, so whoever
// edits an outline edits them; as plain text it can go elsewhere and come back.
import { Draft, newNumber } from '../../core/drawing/edit/index.ts';
import type { Shape } from '../../core/drawing/model.ts';
import type { Edit, Path, TextPosition } from '../../core/document/op.ts';
import { entryOf } from '../../core/entries.ts';
import { sliceText, toDelta, type DeltaItem } from '../../core/text/delta.ts';
import { caret, deltaOf, difference, type TextSelection } from '../../core/text/edit/index.ts';
import { blockStarts, isParagraph, locate, textLength, type Paragraph, type RichText } from '../../core/text/text.ts';
import type { Presentation, Slide } from '../model.ts';
import { matchUp } from './matches.ts';
import { isTitle, shapesFor } from './placeholders.ts';
import { linesOf, rewrite, type OutlineLine } from './rewrite.ts';
import { follow } from './sections.ts';
import { bring, nextLayout } from './slides.ts';

export interface OutlineSlide {
  readonly path: Path;
  readonly slide: Slide;
  readonly title?: { readonly path: Path; readonly text: RichText };
  readonly bodies: readonly { readonly path: Path; readonly text: RichText }[];
}

const isBody = ({ placeholder }: Shape): boolean => placeholder?.type === 'body' || placeholder?.type === 'object' || placeholder?.type === 'subtitle';

export function outlineOf({ slides }: Presentation): OutlineSlide[] {
  return slides.map((slide, index) => {
    const texts = slide.shapes.flatMap((shape, i) => (shape.type === 'shape' && shape.placeholder && shape.text ? { shape, path: ['slides', index, 'shapes', i, 'text'], text: shape.text } : []));
    const title = texts.find(({ shape }) => isTitle(shape.placeholder!)), bodies = texts.filter(({ shape }) => isBody(shape)).sort((a, b) => (a.shape.placeholder!.index ?? 0) - (b.shape.placeholder!.index ?? 0));
    return { path: ['slides', index], slide, ...(title && { title: { path: title.path, text: title.text } }), bodies: bodies.map(({ path, text }) => ({ path, text })) };
  });
}

// ---- as plain text ----

// A line for each paragraph: titles at the edge, what is below them behind a tab for each level.
export const outlineText = (presentation: Presentation): string => outlineOf(presentation).map(({ title, bodies }) => {
  const heading = title ? linesOf(title.text).map(({ text }) => text).join('\v') : '';
  return [heading, ...bodies.flatMap(({ text }) => linesOf(text)).filter(({ text }) => text).map(({ text, level }) => '\t'.repeat(level + 1) + text)].join('\n');
}).join('\n');

interface Entry {
  readonly title: string;
  readonly lines: readonly Required<OutlineLine>[];
}

export function parseOutline(text: string): Entry[] {
  const entries: { title: string; lines: Required<OutlineLine>[] }[] = [];
  for (const line of text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n')) {
    const tabs = /^\t*/.exec(line)![0].length, words = line.slice(tabs);
    if (tabs && entries.length) entries.at(-1)!.lines.push({ text: words, level: Math.min(8, tabs - 1) });
    else if (tabs) entries.push({ title: '', lines: [{ text: words, level: Math.min(8, tabs - 1) }] });
    else entries.push({ title: words, lines: [] });
  }
  return entries;
}

// Brings an outline back that was edited as plain text. Slides are known by their titles, wherever they went, and else by
// where they stand; on them only the lines that differ are written. Slides that are not in it any more go.
export function setOutline<S>(document: Presentation, selection: S, text: string): Edit<S> {
  const draft = new Draft(document), old = outlineOf(document), entries = text.trim() ? parseOutline(text) : [];
  const titles = old.map(({ title }) => (title ? linesOf(title.text).map((line) => line.text).join('\v') : ''));
  const partner = new Map<number, number>(matchUp(titles, entries.map(({ title }) => title)).map(([a, b]) => [b, a])), taken = new Set(partner.values());
  const claim = (entry: number, slide: number): void => { partner.set(entry, slide); taken.add(slide); };
  for (const [i, { title }] of entries.entries()) if (!partner.has(i) && title) { const at = titles.findIndex((other, j) => other === title && !taken.has(j)); if (at >= 0) claim(i, at); }
  for (const i of entries.keys()) if (!partner.has(i)) { const at = (partner.get(i - 1) ?? -1) + 1; if (at < old.length && !taken.has(at)) claim(i, at); }

  for (const [i, entry] of entries.entries()) { const known = old[partner.get(i) ?? -1]; if (known) write(draft, known, entry); }
  const ids = entries.map((_, i) => document.slides[partner.get(i) ?? -1]?.id);
  for (const index of [...old.keys()].reverse()) if (!taken.has(index)) draft.remove(['slides'], index);
  // Those that stay come into their new order, then the new ones between them.
  for (const [to, id] of ids.filter((known) => known !== undefined).entries()) draft.move(['slides'], draft.document.slides.findIndex((slide) => slide.id === id), 1, to);
  for (const [i, id] of ids.entries()) if (id === undefined) draft.insert(['slides'], i, [slideFor(draft.document, i, entries[i]!)]);
  follow(draft);
  return { ops: draft.ops, selection };
}

function write(draft: Draft<Presentation>, { title, bodies }: OutlineSlide, entry: Entry): void {
  if (title) retype(draft, title, entry.title.split('\v').map((text) => ({ text, level: 0 })));
  // Every body gets as many lines as it has now, the last one what is left over.
  let from = 0;
  for (const [i, body] of bodies.entries()) {
    const count = linesOf(body.text).filter(({ text }) => text).length, to = i === bodies.length - 1 ? entry.lines.length : Math.min(entry.lines.length, from + count);
    if (count || to > from) retype(draft, body, entry.lines.slice(from, to));
    from = to;
  }
}

function retype(draft: Draft<Presentation>, { path, text }: { readonly path: Path; readonly text: RichText }, lines: readonly OutlineLine[]): void {
  // Empty lines are not in the outline, so they do not count as deleted.
  const now = linesOf(text).filter((line) => line.text), same = now.length === lines.filter((line) => line.text).length && now.every((line, i) => line.text === lines[i]?.text && line.level === (lines[i].level ?? line.level));
  const delta = same ? [] : rewrite(text, lines);
  if (delta.length) draft.add({ path, delta });
}

// This layout, or else one beside it, that has a place for a title and for what is below it.
function layoutFor(document: Presentation, first: string | undefined, hasBody: boolean): string | undefined {
  const { layouts, masters, masterOrder } = document, typeOf = (id: string): string | undefined => entryOf(layouts, id)?.type;
  const others = entryOf(masters, entryOf(layouts, first ?? '')?.master ?? masterOrder[0] ?? '')?.layouts.filter((id) => typeOf(id) !== 'title') ?? [];
  return [...(first === undefined ? [] : [first]), ...others.filter((id) => typeOf(id) === 'obj'), ...others].find((id) => {
    const shapes = shapesFor(document, id);
    return shapes.some(({ placeholder }) => isTitle(placeholder!)) && (!hasBody || shapes.some(isBody));
  });
}

function slideFor(document: Presentation, index: number, { title, lines }: Entry): Slide {
  const next = nextLayout(document, index - 1), layout = layoutFor(document, next, lines.length > 0) ?? next ?? Object.keys(document.layouts)[0] ?? '', body: RichText = { blocks: (lines.length ? lines : [{ text: '', level: 0 }]).map(paragraphOf) };
  let written = false;
  const shapes = shapesFor(document, layout).map((shape): Shape => {
    if (isTitle(shape.placeholder!)) return { ...shape, text: { blocks: title.split('\v').map((text) => paragraphOf({ text, level: 0 })) } };
    if (written || !isBody(shape)) return shape;
    written = true;
    return { ...shape, text: body };
  });
  return { id: newNumber(), layout, shapes };
}
const paragraphOf = ({ text, level }: OutlineLine): Paragraph => ({ type: 'paragraph', props: level ? { level } : {}, content: text ? [{ text, props: {} }] : [] });

export const slidesFromOutline = (document: Presentation, text: string): Slide[] => parseOutline(text).map((entry) => slideFor(document, document.slides.length + 1, entry));

export const insertOutline = (document: Presentation, index: number, text: string) => bring(new Draft(document), index, slidesFromOutline(document, text));

// ---- up and down between slides ----

const relevel = (items: readonly DeltaItem[], change: (level: number, index: number) => number): DeltaItem[] => {
  let index = 0;
  return items.map((item) => {
    if (!('insert' in item) || item.insert !== '\n') return item;
    const { level = 0, ...rest } = item.paragraph ?? {}, next = change(level, index++), { paragraph: _, ...mark } = item;
    return { ...mark, ...((next || Object.keys(rest).length) && { paragraph: { ...rest, ...(next && { level: next }) } }) };
  });
};
const textFrom = (items: readonly DeltaItem[]): RichText => {
  const blocks: Paragraph[] = [];
  let content: { text?: string; embed?: Extract<DeltaItem, { insert: unknown }>['insert'] & object; props: object }[] = [];
  for (const item of items) {
    if (!('insert' in item)) continue;
    if (item.insert === '\n') { blocks.push({ type: 'paragraph', props: item.paragraph ?? {}, ...(item.props && { mark: item.props }), content }); content = []; }
    else content.push(typeof item.insert === 'string' ? { text: item.insert, props: item.props ?? {} } : { embed: item.insert, props: item.props ?? {} });
  }
  return { blocks };
};

// A paragraph of a body becomes the title of a slide of its own, which gets what follows it there. What was below the
// paragraph moves up with it. Nothing happens where no layout has a place for the title.
export function splitSlide(document: Presentation, { path, offset }: TextPosition): Edit<TextSelection> {
  const selection = caret(path, offset), known = outlineOf(document)[path[1] as number], body = path[0] === 'slides' ? known?.bodies.find((other) => other.path.join('/') === path.join('/')) : undefined;
  if (!body) return { ops: [], selection };
  const { text } = body, { index } = locate(text, offset), starts = blockStarts(text), start = starts[index]!, end = starts[index + 1]!, length = textLength(text), draft = new Draft(document);
  if (!isParagraph(text.blocks[index])) return { ops: [], selection };
  const at = path[1] as number, { layout } = document.slides[at]!, wanted = layoutFor(document, entryOf(document.layouts, layout)?.type === 'title' ? nextLayout(document, at) : layout, end < length);
  if (wanted === undefined) return { ops: [], selection };
  let below = true;
  const rest = end < length ? relevel(toDelta(sliceText(text, end, length)), (level) => { below &&= level > 0; return below ? level - 1 : level; }) : [];
  // What is left ends with the paragraph before; if there is none, with an empty one.
  const before = text.blocks[Math.max(0, index - 1)], last = text.blocks.at(-1), paragraph = isParagraph(before) && isParagraph(last) && difference(last.props, before.props);
  draft.add({ path, delta: deltaOf([{ at: Math.max(0, start - 1), delete: length - Math.max(1, start) }, ...(paragraph ? [{ at: length - 1, retain: 1, paragraph }] : [])]) });
  const title = relevel(toDelta(sliceText(text, start, end)), () => 0);
  let written = false;
  const shapes = shapesFor(document, wanted).map((shape): Shape => {
    if (isTitle(shape.placeholder!)) return { ...shape, text: textFrom(title) };
    if (written || !isBody(shape) || !rest.length) return shape;
    written = true;
    return { ...shape, text: textFrom(rest) };
  });
  bring(draft, at + 1, [{ id: newNumber(), layout: wanted, shapes }]);
  const titled = shapes.findIndex((shape) => isTitle(shape.placeholder!));
  return { ops: draft.ops, selection: caret(['slides', at + 1, 'shapes', titled, 'text'], Math.min(offset, end - 1) - start) };
}

// The other way: a slide's title goes to the end of the body before it, what was below it one level deeper after it, and
// the slide with all that else is on it goes.
export function joinSlide(document: Presentation, index: number): Edit<TextSelection | undefined> {
  const outline = outlineOf(document), own = outline[index], body = outline[index - 1]?.bodies.at(-1);
  if (!own || !body) return { ops: [], selection: undefined };
  const items = [...relevel(toDelta(own.title?.text ?? textFrom([{ insert: '\n' }])), () => 0), ...own.bodies.filter(({ text }) => textLength(text) > 1).flatMap(({ text }) => relevel(toDelta(text), (level) => Math.min(8, level + 1)))];
  const draft = new Draft(document), length = textLength(body.text), isEmpty = length <= 1;
  // Behind the last mark, by way of a new one before it: the last paragraph's own mark goes to the end.
  draft.add({ path: body.path, delta: isEmpty ? [...items, { delete: length }] : [{ retain: length }, ...items] });
  draft.remove(['slides'], index);
  follow(draft);
  return { ops: draft.ops, selection: caret(body.path, isEmpty ? 0 : length) };
}
