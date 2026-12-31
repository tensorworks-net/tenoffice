// What a page of a Word document says, as a tree for those who do not see it (core/access): the header, the text with its lists,
// tables and pictures, the notes, the footer, and the comments on all that. An entry point of its own, for who does not ask for it
// need not load it.
import { linked, describeDrawing, saysAnything, thingNode, thingOf } from '../../../core/access/describe.ts';
import { equationNode } from '../../../core/access/equation.ts';
import { ENGLISH, type AccessNode, type AccessWords } from '../../../core/access/index.ts';
import { isNumber, withLists, type ListedNode, type ListPlace } from '../../../core/access/lists.ts';
import { placed } from '../../../core/access/place.ts';
import { plainParagraphs } from '../../../core/access/plain.ts';
import { textNodes, type TextMark } from '../../../core/access/text.ts';
import type { Path } from '../../../core/document/op.ts';
import type { Drawing } from '../../../core/drawing/model.ts';
import { entryOf } from '../../../core/entries.ts';
import { equal } from '../../../core/equal.ts';
import type { MathWords } from '../../../core/math/speech/index.ts';
import { IDENTITY, multiply, transformPoint, translation, type Matrix, type Rect } from '../../../core/paint/scene.ts';
import { cellTag, drawingTag, noteTag, paragraphTag, rowTag, tableTag } from '../../../core/paint/tags.ts';
import type { Fragment, ParagraphLayout } from '../../../core/text/layout.ts';
import { lettersOf } from '../../../core/text/edit/letters.ts';
import type { Pair } from '../../../core/text/edit/markers.ts';
import { blockStarts, plainText } from '../../../core/text/text.ts';
import type { Ruby, WordEmbed } from '../../model.ts';
import { cellColumns, cellsOf, drawingsOf, frameArea, rootsOf, shapeAreas, type DrawingArea, type TextArea } from '../areas.ts';
import type { Story } from '../format.ts';
import { headsOf } from '../heads.ts';
import { tickOf } from '../inlines.ts';
import type { WordLayout } from '../layout.ts';
import { isBegun, isRowBegun, isTableBegun, type LaidPage, type ParagraphFragment, type TableFragment } from '../types.ts';
import { commentId, marksOf, pairsOf } from './marks.ts';

export interface AccessPageOptions {
  readonly words?: AccessWords;
  readonly mathWords?: MathWords;
  readonly comments?: boolean;             // false: the application shows them itself, as elements
}

const PLAIN: AccessPageOptions = {};
const known = new WeakMap<LaidPage, { readonly options: AccessPageOptions; readonly comments: object; readonly begins: number | undefined; readonly list: string | undefined; readonly node: AccessNode }>();

// A page of a layout, the same tree again as long as it is the same page. Undefined: there is none.
export function accessPage(layout: WordLayout, index: number, options: AccessPageOptions = PLAIN): AccessNode | undefined {
  const page = layout.pageAt(index);
  if (!page) return undefined;
  // A page that is kept after an edit before it says the same, but begins at another place in the text.
  const { comments, body } = layout.document, { block } = page.start.at, begins = blockStarts(body)[block], list = listBefore(layout.context.source.body, block), found = known.get(page);
  if (found?.options === options && found.comments === comments && found.begins === begins && found.list === list) return found.node;
  const node = new Reader(layout, page, options).page();
  known.set(page, { options, comments, begins, list, node });
  return node;
}

// The list that the block before this one is an item of, which a page may go on with.
function listBefore(story: Story, block: number): string | undefined {
  const format = block > 0 ? story.format(block - 1) : undefined;
  return format?.kind === 'paragraph' && (format.props.outlineLevel ?? 9) >= 9 ? format.props.list?.id : undefined;
}

// The text a paragraph is in, where it starts there, and what is drawn in that text.
interface Within {
  readonly area: TextArea;
  readonly start: number;
  readonly drawings: readonly DrawingArea[];
}

class Reader {
  readonly #layout: WordLayout;
  readonly #page: LaidPage;
  readonly #words: AccessWords;
  readonly #options: AccessPageOptions;
  readonly #commented = new Map<string, { readonly box: Rect; readonly about: string }>(); // the comments that are met on the way
  #language: string | undefined;           // of the page: that of its first paragraph

  constructor(layout: WordLayout, page: LaidPage, options: AccessPageOptions) {
    this.#layout = layout;
    this.#page = page;
    this.#options = options;
    this.#words = options.words ?? ENGLISH;
  }

  page(): AccessNode {
    const page = this.#page, { width, height, notes, number } = page, words = this.#words, roots = [...rootsOf(this.#layout.context, page)], children: AccessNode[] = [];
    const ofKind = (kind: TextArea['kind']): TextArea[] => roots.filter((area) => area.kind === kind);
    for (const area of ofKind('header')) children.push(this.#area('header', area, IDENTITY, { name: words.header }));
    for (const area of ofKind('body')) children.push(this.#area('group', area, IDENTITY, { children: this.#text(area, this.#layout.context.source.body) }));
    for (const [i, area] of ofKind('note').entries()) {
      const { note, content } = notes[i]!, name = words[note.type](page.facts.noteNumber(note)), tag = noteTag(note);
      children.push(this.#area('note', area, IDENTITY, { name, tag, ...(isBegun(content.from) ? { continued: true } : { id: tag }) }));
    }
    for (const area of ofKind('footer')) children.push(this.#area('footer', area, IDENTITY, { name: words.footer }));
    const comments = this.#options.comments === false ? [] : this.#comments();
    if (comments.length) children.push({ role: 'comments', name: words.comments, children: comments });
    return { role: 'page', name: words.page(number.text), box: { x: 0, y: 0, width, height }, rtl: false, ...(this.#language && { language: this.#language }), children };
  }

  // A text in its box, whose path is told only where it is another than that of the text around it.
  #area(role: AccessNode['role'], area: TextArea, around: Matrix, more: Partial<AccessNode> = {}, path: Path | undefined = area.path): AccessNode {
    const { width, height } = area.fragment;
    return { role, ...more, ...(path && { path }), ...placed(area.matrix, { width: Math.max(width, area.box.width), height: Math.max(height, 0) }, around), children: more.children ?? this.#text(area) };
  }

  // ---- texts ----

  // `story`: of a text that may go on from another page or column.
  #text(area: TextArea, story?: Story): AccessNode[] {
    if (area.fragment.columns) return [...cellColumns(area)].map((column) =>
      this.#area('group', column, area.matrix, { children: this.#text(column, story) }, []));
    const { fragment } = area, { text, from, blocks, floats } = fragment, { context } = this.#layout, starts = blockStarts(text), nodes: ListedNode[] = [];
    const first = starts[from.block] ?? 0, last = starts[from.block + blocks.length] ?? Infinity, pairs = pairsOf(text).filter(({ start, end }) => start <= last && end >= first);
    // Things stand after the paragraph they are anchored in, whichever side of it they are on.
    const drawings: readonly DrawingArea[] = floats.length || blocks.some(hasObjects) ? [...drawingsOf(context, this.#page, area)] : [];
    const beside = new Map<number, AccessNode[]>(), add = (offset: number, node: AccessNode | undefined): void => { if (node) beside.set(offset, [...(beside.get(offset) ?? []), node]); };
    for (const place of drawings) if (!place.inline && place.path.length === area.path.length + 2) add(place.offset, this.#drawing(place, drawings, area.matrix, place.offset));
    for (const float of floats) if (float.content) add(starts[from.block + float.block]! + float.offset, this.#area('group', frameArea(float, float.content, area), area.matrix, {}, undefined));

    for (const [i, block] of blocks.entries()) {
      const at = from.block + i, start = starts[at]!, end = starts[at + 1]!;
      if (block.type === 'paragraph') nodes.push(this.#paragraph(block, { area, start, drawings }, pairs));
      else if (block.type === 'table') nodes.push({ node: this.#table(block, area, start) });
      for (const [offset, things] of beside) if (offset >= start && offset < Math.max(end, start + 1)) nodes.push(...things.map((node) => ({ node })));
    }
    const lists = withLists(nodes), list = nodes[0]?.place?.list, [block] = blocks;
    const goesOn = story && list !== undefined && block?.type === 'paragraph' && block.first === 0 && listBefore(story, from.block) === list;
    return goesOn ? [{ ...lists[0]!, continued: true }, ...lists.slice(1)] : lists;
  }

  #paragraph(fragment: ParagraphFragment, within: Within, pairs: readonly Pair[]): ListedNode {
    const { area, start } = within;
    const { x, y, width, textTop, format: { props }, layout, first, last } = fragment, lines = layout.lines.slice(first, last);
    const top = lines.at(area.fragment.fromLeft ? -1 : 0)!, bottom = lines.at(area.fragment.fromLeft ? 0 : -1)!;
    const box: Rect = { x, y: y + textTop + (top.top - lines[0]!.top), width, height: bottom.top + bottom.height - top.top }, { block } = fragment.format;
    const language = languageOf(layout), marks = marksOf(block, start, pairs, { document: this.#layout.document, words: this.#words });
    this.#language ??= language;
    const own = language === this.#language ? undefined : language;
    const children = this.#inline(fragment, marks, language, within, box);
    for (const { from, to, node: { role, refers } } of marks) {
      if (role !== 'marked' || !refers || this.#commented.has(refers)) continue;
      const line = lines.find((one) => one.end > from) ?? top, [left, down] = transformPoint(area.matrix, x + width, box.y + line.top - top.top);
      this.#commented.set(refers, { box: { x: left, y: down, width: 1, height: line.height }, about: lettersOf(block).slice(from, to).replace(/[\u2060\ufffc]/g, '') });
    }
    const { outlineLevel: level = 9, rtl, list } = props, isHeading = level < 9 && children.length > 0, label = layout.paragraph.label?.text;
    const node: AccessNode = { role: isHeading ? 'heading' : 'paragraph', start: start + lines[0]!.start, box, tag: paragraphTag(block), ...(first > 0 && { continued: true }), children, ...(isHeading && { level: level + 1 }), ...(rtl && { rtl }), ...(own && { language: own }) };
    const place: ListPlace | undefined = !isHeading && list && label !== undefined ? { list: list.id, level: list.level, ordered: isNumber(label) } : undefined;
    return { node, ...(place && { place }) };
  }

  #inline({ layout, first, last }: ParagraphFragment, marks: readonly TextMark[], language: string | undefined, within: Within, { x, y }: Rect): readonly AccessNode[] {
    const { area: { matrix }, start, drawings } = within, lines = layout.lines.slice(first, last), end = start + layout.lines.at(-1)!.end;
    const origin = multiply(matrix, translation(x, y)), make = (): readonly AccessNode[] => textNodes(lines, { marks, ...(language && { language }), object: (...one) => this.#object(within, origin, ...one) });
    if (drawings.some(({ inline, offset }) => inline && offset >= start && offset <= end)) return make(); // what is in a shape may change without the paragraph
    const all = texts.get(layout) ?? [], known = all.find((one) => one.first === first && one.last === last && one.words === this.#words && equal(one.marks, marks) && one.language === language);
    if (known) return known.children;
    const children = make();
    texts.set(layout, [...all.slice(-2), { first, last, marks, language, words: this.#words, children }]);
    return children;
  }

  // `origin` is where the paragraph is on the page.
  #object({ area, start, drawings }: Within, origin: Matrix, { embed, start: at }: Fragment, box: Rect, shown: AccessNode | undefined): AccessNode | null | undefined {
    const one = embed as WordEmbed;
    switch (one.type) {
      case 'footnote': case 'endnote':
        return { role: 'noteLink', name: this.#words[one.type](shown?.text ?? this.#page.facts.noteNumber(one)), refers: noteTag(one), start: at, ...(shown && { children: [shown] }) };
      case 'noteMark': return null;        // the note is called by its number already
      case 'math': return equationNode(one, at, box, this.#words, this.#options.mathWords);
      case 'ruby': return Number.isInteger(at) ? textOfRuby(one, box, at) : null; // of one in pieces, with the first
      case 'fieldStart': return one.form?.type === 'checkbox' ? { role: 'text', text: tickOf(one.form), start: at, box, look: { family: 'sans-serif', size: box.height } } : undefined;
      case 'drawing': {
        const place = drawings.find(({ inline, offset, path }) => inline && offset === start + at && path.length === area.path.length + 2);
        return (place && this.#drawing(place, drawings, origin, at)) ?? null;
      }
      default: return undefined;
    }
  }

  // ---- tables ----

  #table(table: TableFragment, area: TextArea, start: number): AccessNode {
    const { format, grid: { cells, edges }, rows, x, y, width, height } = table, { props: { title, description } } = format, heads = headsOf(this.#layout.document, format);
    const matrix = multiply(area.matrix, translation(x, y)), all = [...cellsOf({ table, path: [], matrix }, area)];
    let at = 0;
    const name = title?.trim() || description?.trim();
    return {
      role: 'table', start, tag: tableTag(format.table), ...(isTableBegun(table) && { continued: true }), box: { x, y, width, height }, rows: format.rows.length, columns: edges.length - 1, ...(name && { name }), ...(title && description && { description }),
      children: rows.map((line): AccessNode => ({ role: 'row', row: line.row, tag: rowTag(format.table, line.row), ...(isRowBegun(line) && { continued: true }), children: line.cells.map((cell): AccessNode => {
        const inner = all[at++]!, { column, span = 1, rows: down = 1 } = cells[cell.row]![cell.cell]!, children = this.#text(inner, format.rows[cell.row]!.cells[cell.cell]!.story);
        // An empty one, in the corner say, is the head of nothing.
        const role = !children.some(saysAnything) ? 'cell' : heads.rows.has(cell.row) ? 'columnHeader' : heads.column && column === 0 ? 'rowHeader' : 'cell';
        return { role, row: cell.row, column, tag: cellTag(format.table, cell.row, cell.cell), ...(isBegun(cell.content.from) && { continued: true }), ...(span > 1 && { columns: span }), ...(down > 1 && { rows: down }), path: inner.path, ...placed(inner.matrix, cell.content, matrix), children };
      }) })),
    };
  }

  // ---- drawings ----

  #drawing(place: DrawingArea, all: readonly DrawingArea[], around: Matrix, start?: number): AccessNode | undefined {
    const { drawing, path, frame, matrix } = place, words = this.#words; // the last steps: ['drawing'], or ['children', 2] in a group
    const at = { path: path.slice(start === undefined ? -2 : -1), ...(start !== undefined && { start }), ...placed(matrix, frame, around) };
    if (drawing.hidden) return undefined;
    const texts = shapeAreas(this.#layout.context, this.#page, place).map((inside) => this.#area('group', inside, matrix, {}, ['text']));
    if (texts.some(saysAnything)) return linked(drawing, { role: 'group', name: authored(drawing) || words.things[thingOf(drawing)], ...at, children: texts });
    if (drawing.type !== 'group' || drawing.decorative) return thingNode(drawing, at, words);
    const children = drawing.children.flatMap((_, i) => {
      const child = all.find((one) => one.path.length === path.length + 2 && one.path.at(-1) === i && path.every((step, j) => step === one.path[j]));
      return (child && this.#drawing(child, all, matrix)) ?? [];
    });
    // A group that is described is one picture, unless there is text in it.
    if (!children.length || (authored(drawing) && !children.some(saysAnything))) return thingNode(drawing, at, words);
    return linked(drawing, { role: 'group', ...describeDrawing(drawing, words), ...at, children });
  }

  // ---- comments ----

  #comments(): AccessNode[] {
    const { document: { comments } } = this.#layout, words = this.#words, all = Object.entries(comments);
    const node = (id: string, box: Rect | undefined, about: string): AccessNode | undefined => {
      const comment = entryOf(comments, id);
      if (!comment) return undefined;
      const answers = all.flatMap(([own, { parent }]) => (parent === id && own !== id ? node(own, undefined, '') ?? [] : []));
      return { role: 'comment', id: commentId(id), name: words.comment(comment.author, about.replace(/\s+/g, ' ').trim().slice(0, 60)), ...(comment.resolved && { description: words.resolved }),
        ...(box && { box, unseen: true }), children: [{ role: 'group', path: ['comments', id, 'content'], children: plainParagraphs(comment.content) }, ...answers] };
    };
    return [...this.#commented].flatMap(([id, { box, about }]) => {
      const own = id.slice(commentId('').length);
      return entryOf(comments, own)?.parent === undefined ? node(own, box, about) ?? [] : [];
    });
  }
}

const texts = new WeakMap<ParagraphLayout, { readonly first: number; readonly last: number; readonly marks: readonly TextMark[]; readonly language: string | undefined; readonly words: AccessWords;
  readonly children: readonly AccessNode[] }[]>();

const hasObjects = (block: TextArea['fragment']['blocks'][number]): boolean =>
  block.type === 'paragraph' && block.layout.lines.some(({ fragments }) => fragments.some(({ kind, embed }) => kind === 'object' && embed?.type === 'drawing'));
const languageOf = ({ lines, paragraph: { mark } }: ParagraphLayout): string | undefined => {
  for (const { fragments } of lines) for (const { kind, style } of fragments) if (kind === 'text' && style.language) return style.language;
  return mark.language;
};
const authored = ({ description, title }: Drawing): string | undefined => description?.trim() || title?.trim();

// Text of East Asia with its reading above it: what is written, for a voice knows how to read it.
function textOfRuby({ base, baseSize }: Ruby, box: Rect, start: number): AccessNode | null {
  const text = plainText(base);
  return text ? { role: 'text', text, start, box, look: { family: 'sans-serif', size: baseSize ?? box.height * 0.6 } } : null;
}
