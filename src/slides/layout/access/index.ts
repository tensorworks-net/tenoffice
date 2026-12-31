// What a slide says, as a tree for those who do not see it (core/access): its shapes in their order, which is that in which they
// are read, the title as a heading, then what the speaker has written and the comments. What stands behind it, on the layout and the
// master, is on every slide and so said on none. An entry point of its own, for who does not ask for it need not load it.
import { blockNodes, type BlockTextOptions } from '../../../core/access/block.ts';
import { describeDrawing, inShort, linked, saysAnything, thingNode } from '../../../core/access/describe.ts';
import { ENGLISH, type AccessNode, type AccessWords } from '../../../core/access/index.ts';
import { placed } from '../../../core/access/place.ts';
import { plainParagraphs } from '../../../core/access/plain.ts';
import type { TextMark } from '../../../core/access/text.ts';
import { frameMatrix } from '../../../core/drawing/geometry/transform.ts';
import type { Drawing, Shape, TableFrame } from '../../../core/drawing/model.ts';
import type { TextLayout } from '../../../core/drawing/paint/text.ts';
import { entryOf } from '../../../core/entries.ts';
import type { MathWords } from '../../../core/math/speech/index.ts';
import { cellTag, rowTag, tableTag } from '../../../core/paint/tags.ts';
import { IDENTITY, multiply, transformPoint, translation, type Matrix } from '../../../core/paint/scene.ts';
import { lettersOf } from '../../../core/text/edit/letters.ts';
import { plainText, type Paragraph, type RichText } from '../../../core/text/text.ts';
import type { Presentation, Slide, SlideComment } from '../../model.ts';
import { isEmptyPlaceholder, resolveDrawing, sheetOf, type Sheet } from '../../resolve/index.ts';
import { slidePosition } from '../../resolve/positions.ts';
import { Memory } from '../../resolve/remember.ts';
import { commentsOn } from '../comments.ts';
import type { SlideEnvironment } from '../environment.ts';
import { numberOf } from '../paint.ts';
import { environmentOf, placeOf, tableLayout, tableMatrix, textAt, type TextPlace } from '../text.ts';

export interface AccessSlideOptions {
  readonly words?: AccessWords;
  readonly mathWords?: MathWords;
  readonly notes?: boolean;                // false: the application shows them itself, as elements,
  readonly comments?: boolean;             // and these
}

const PLAIN: AccessSlideOptions = {};
const slides = new Memory<AccessNode>(), drawings = new Memory<AccessNode | undefined>();

// A slide of a presentation, the same tree again as long as nothing in it has changed. The environment is the one it is painted with.
export function accessSlide(presentation: Presentation, slide: Slide, environment: SlideEnvironment, options: AccessSlideOptions = PLAIN): AccessNode {
  const { layouts, masters, themes, defaultText, tableStyles, media, commentAuthors, width, height } = presentation, index = slidePosition(presentation.slides, slide);
  return slides.get([slide, environment, options, index, numberOf(presentation, slide), presentation.slides.length, layouts, masters, themes,
    defaultText, tableStyles, media, commentAuthors, width, height, presentation.paragraphSpace, presentation.legacyTextOverflow, presentation.lineBreakRules],
    () => new Reader(presentation, slide, index, environment, options).slide());
}

// What a slide is called: by its title, if it has one.
export function titleOf({ shapes }: Slide): string {
  const title = shapes.find((shape) => !shape.hidden && shape.type === 'shape' && isTitle(shape));
  return title?.type === 'shape' && title.text ? inShort(plainText(title.text)) : '';
}
const isTitle = ({ placeholder }: Drawing): boolean => placeholder?.type === 'title' || placeholder?.type === 'centeredTitle';

class Reader {
  readonly #presentation: Presentation;
  readonly #slide: Slide;
  readonly #index: number;
  readonly #sheet: Sheet;
  readonly #environment: SlideEnvironment;
  readonly #options: AccessSlideOptions;
  readonly #words: AccessWords;
  readonly #remarks: ReturnType<typeof commentsOn>;
  #language: string | undefined;

  constructor(presentation: Presentation, slide: Slide, index: number, environment: SlideEnvironment, options: AccessSlideOptions) {
    this.#presentation = presentation;
    this.#slide = slide;
    this.#index = index;
    this.#sheet = sheetOf(presentation, slide);
    this.#environment = environment;
    this.#options = options;
    this.#words = options.words ?? ENGLISH;
    this.#remarks = options.comments === false ? undefined : commentsOn(slide);
  }

  slide(): AccessNode {
    const { width, height } = this.#presentation, words = this.#words, { notes, comments } = this.#options;
    const shapes = this.#slide.shapes.flatMap((drawing, i) => this.#drawing({ drawing }, ['shapes', i], IDENTITY) ?? []);
    const written = notes === false ? undefined : this.#notes(), said = comments === false ? [] : this.#comments();
    return {
      role: 'slide', name: words.slide(numberOf(this.#presentation, this.#slide), titleOf(this.#slide)), path: ['slides', this.#index], box: { x: 0, y: 0, width, height }, rtl: false,
      ...(this.#language && { language: this.#language }),
      children: [...shapes, ...(written ? [written] : []), ...(said.length ? [{ role: 'comments', name: words.comments, children: said } as const] : [])],
    };
  }

  // ---- shapes ----

  // `path` is that from what the drawing is in, `around` the way from there to the slide.
  #drawing(place: TextPlace, path: readonly (string | number)[], around: Matrix): AccessNode | undefined {
    const { drawing } = place, frame = placeOf(place, this.#sheet), own = environmentOf(drawing, this.#sheet, this.#environment);
    if (drawing.hidden || !frame) return undefined;
    const { x, y, width, height, rotation, flipH, flipV } = frame;
    const marked = drawing.type === 'group' ? this.#remarks?.marks.size : this.#remarks?.marks.has(drawing.id);
    const node = drawings.get([drawing, own, this.#language, this.#options, this.#environment, marked && this.#slide.comments, marked && this.#presentation.commentAuthors,
      path.at(-1), x, y, width, height, rotation, flipH, flipV, ...around], () =>
      this.#read(place, { path, ...placed(frameMatrix(frame), { width, height }, around) }, frameMatrix(frame)));
    this.#language ??= node && languageIn(node);
    return node;
  }

  #read(place: TextPlace, at: Pick<AccessNode, 'path' | 'box' | 'turn'>, matrix: Matrix): AccessNode | undefined {
    const { drawing, groups = [] } = place, words = this.#words;
    if (isEmptyPlaceholder(drawing)) return this.#environment.prompts ? { role: 'group', name: words.placeholder(describeDrawing(drawing, words).name!), ...at } : undefined;
    if (drawing.type === 'table') return this.#table(drawing, place, at);
    if (drawing.type === 'group') {
      const children = drawing.children.flatMap((child, i) => this.#drawing({ drawing: child, groups: [...groups, drawing] }, ['children', i], matrix) ?? []);
      // A group that is described is one picture, unless there is text in it.
      if (!children.length || (authored(drawing) && !children.some(saysAnything))) return thingNode(drawing, at, words);
      const name = authored(drawing);
      return linked(drawing, { role: 'group', ...(name && { name }), ...at, children });
    }
    const layout = drawing.type === 'shape' ? textAt(place, this.#sheet, this.#environment) : undefined;
    const text = layout && this.#text((drawing as Shape).text!, layout, matrix, { ...(isTitle(drawing) && { heading: 1 }), ...this.#marksOf(drawing) });
    if (!text || !saysAnything(text)) return thingNode(drawing, at, words);
    const name = authored(drawing);        // nobody needs to hear 'Rectangle 5' before a text, nor that there is a box around it
    return linked(resolveDrawing(drawing, this.#sheet), { role: 'group', ...(name && { name }), ...at, children: [text] });
  }

  #text(text: RichText, { block, matrix, room }: TextLayout, around: Matrix, more: Pick<BlockTextOptions, 'heading' | 'marks'> = {}): AccessNode {
    const { transform = IDENTITY, width, height } = block, isTurned = transform !== IDENTITY, { mathWords } = this.#options;
    const size = isTurned ? { width: room.height, height: room.width } : { width: Math.max(room.width, width), height: Math.max(room.height, height) };
    return {
      role: 'group', path: ['text'], ...placed(multiply(matrix, transform), size, around),
      children: blockNodes(text, block, { words: this.#words, ...(mathWords && { mathWords }), ...(this.#language && { language: this.#language }), ...more }),
    };
  }

  #table(drawing: TableFrame, place: TextPlace, at: Pick<AccessNode, 'path' | 'box' | 'turn'>): AccessNode {
    const { table } = drawing, { firstRow, firstColumn } = table.parts ?? {}, frame = placeOf(place, this.#sheet)!, name = authored(drawing);
    const { cells, rows } = tableLayout(drawing, environmentOf(drawing, this.#sheet, this.#environment)), byRow = Map.groupBy(cells, ({ row }) => row), matrix = tableMatrix(frame);
    return {
      role: 'table', tag: tableTag(table), ...(name && { name }), ...at, box: { ...at.box!, height: Math.max(at.box!.height, rows.at(-1)!) }, rows: table.rows.length, columns: table.columns.length,
      children: table.rows.map((_, row): AccessNode => ({ role: 'row', row, tag: rowTag(table, row), children: (byRow.get(row) ?? []).map(({ column, box }): AccessNode => {
        const { text, columnSpan = 1, rowSpan = 1 } = table.rows[row]!.cells[column]!, layout = textAt({ ...place, cell: { row, column } }, this.#sheet, this.#environment);
        const inside = layout && this.#text(text, layout, multiply(matrix, translation(box.x, box.y))), isEmpty = !inside || !saysAnything(inside);
        return {
          role: isEmpty ? 'cell' : firstRow && row === 0 ? 'columnHeader' : firstColumn && column === 0 ? 'rowHeader' : 'cell', row, column, tag: cellTag(table, row, column), path: ['table', 'rows', row, 'cells', column], box,
          ...(columnSpan > 1 && { columns: columnSpan }), ...(rowSpan > 1 && { rows: rowSpan }), ...(inside && { children: [inside] }),
        };
      }) })),
    };
  }

  // ---- notes and comments ----

  #notes(): AccessNode | undefined {
    const { shapes = [] } = this.#slide.notes ?? {}, at = shapes.findIndex(({ placeholder }) => placeholder?.type === 'body'), body = shapes[at];
    if (body?.type !== 'shape' || !body.text || !plainText(body.text).trim()) return undefined;
    return { role: 'notes', name: this.#words.speakerNotes, unseen: true, path: ['notes', 'shapes', at, 'text'], children: plainParagraphs(body.text) };
  }

  #marksOf({ id }: Drawing): Pick<BlockTextOptions, 'marks'> {
    const own = this.#remarks?.marks.get(id);
    if (!own) return {};
    return { marks: (paragraph: Paragraph, start): TextMark[] => {
      const length = lettersOf(paragraph).length;
      return own.flatMap((comment) => {
        const [first, last] = comment.characters!, from = Math.max(0, first - start), to = Math.min(length, last - start);
        return to > from ? [{ from, to, node: { role: 'marked', refers: commentId(comment), name: this.#words.comment(this.#authorOf(comment), '') } }] : [];
      });
    } };
  }

  readonly #authorOf = ({ author }: SlideComment): string => entryOf(this.#presentation.commentAuthors ?? {}, author)?.name ?? '';

  #comments(): AccessNode[] {
    if (!this.#remarks) return [];
    const { threads, places } = this.#remarks, comments = this.#slide.comments!, words = this.#words;
    const node = (i: number, replies: readonly number[] = []): AccessNode => {
      const comment = comments[i]!, { text, x, y, shape, characters, resolved } = comment;
      const place = shape === undefined ? undefined : places.get(shape), on = place?.drawing, frame = place && placeOf(place, this.#sheet);
      const at = x !== undefined && y !== undefined ? [x, y] : frame && transformPoint(frameMatrix(frame), 0, 0);
      const about = !on ? '' : characters && on.type === 'shape' && on.text ? plainText(on.text).slice(...characters) : describeDrawing(on, words).name ?? '';
      return {
        role: 'comment', id: commentId(comment), name: words.comment(this.#authorOf(comment), inShort(about, 60)), ...(resolved && { description: words.resolved }),
        ...(at && { box: { x: at[0]!, y: at[1]!, width: 1, height: 1 } }), unseen: true,
        children: [{ role: 'group', path: ['comments', i, 'text'], children: plainParagraphs(text) }, ...replies.map((reply) => node(reply))],
      };
    };
    return threads.map(({ index, replies }) => node(index, replies));
  }
}

const commentId = ({ id }: SlideComment): string => `comment-${id}`;
const authored = ({ description, title }: Drawing): string | undefined => description?.trim() || title?.trim() || undefined;

function languageIn({ language, children = [] }: AccessNode): string | undefined {
  if (language) return language;
  for (const child of children) {
    const found = languageIn(child);
    if (found) return found;
  }
  return undefined;
}
