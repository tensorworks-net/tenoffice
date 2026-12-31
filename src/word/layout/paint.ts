// Draws a page that has been laid out. Nothing is decided here about where things are; what is drawn when, from the
// back to the front, is: the page's color, headers, what floats behind the text, the text, what floats before it.
import { resolveColor, type ColorContext } from '../../core/color.ts';
import { entryOf, setEntry } from '../../core/entries.ts';
import { IDENTITY, multiply, rectPath, solid, transformPoint, translation, type GroupItem, type Item, type Page, type Rect,
  type Scene, type Tag } from '../../core/paint/scene.ts';
import { cellTag, noteTag, paragraphTag, rowTag, tableTag } from '../../core/paint/tags.ts';
import { paintLines } from '../../core/text/layout.ts';
import type { ArtSide } from '../../core/drawing/border-art/index.ts';
import type { Fill } from '../../core/drawing/model.ts';
import type { BorderLine, ParagraphProps } from '../../core/text/properties.ts';
import type { HeaderRoom, SectionProps, WordEmbed } from '../model.ts';
import type { Context } from './context.ts';
import { paintObject, paintPlaced, type DrawingPainter } from './drawings.ts';
import type { ParagraphFormat } from './format.ts';
import { paintBorders, paintShading } from './paint-table.ts';
import { shadowOf } from './paragraph.ts';
import { drawnStyle, isArt, isVisible, roomOfBorder, strokeBeside, strokeSide, thicknessOf } from '../../core/text/strokes.ts';
import { cellMatrix } from './tables.ts';
import { turnedRect, turnMatrix } from './turn.ts';
import { isBegun, isRowBegun, isTableBegun, type CellFragment, type FloatFragment, type LaidPage, type ParagraphFragment, type StoryFragment, type TableFragment } from './types.ts';

const painted = new WeakMap<LaidPage, Page>();

export function paintPage(context: Context, page: LaidPage): Page {
  let result = painted.get(page);
  if (!result) painted.set(page, (result = new Painter(context, page).page()));
  return result;
}

const BAR = { away: 18, width: 0.75, color: [209, 52, 56, 1] } as const; // beside lines that have changed

class Painter implements DrawingPainter {
  readonly context: Context;
  readonly facts: LaidPage['facts'];
  texts: DrawingPainter['texts'];
  readonly #page: LaidPage;
  readonly #colors: ColorContext;
  readonly #anchors: Record<string, readonly [number, number]> = {};

  constructor(context: Context, page: LaidPage) {
    this.context = context;
    this.facts = page.facts;
    this.#page = page;
    this.#colors = context.source.formatter.sheet.colors;
  }

  page(): Page {
    const { width, height, section, header, footer, blank, turn } = this.#page;
    const behind = section.props.borders?.behind === true, borders = blank ? [] : this.#pageBorders(section.props), text = this.#body();
    const scene = [
      ...this.#background(), ...(behind ? borders : []),
      ...[[header, section.props.headerRoom] as const, [footer, section.props.footerRoom] as const].flatMap(([part, room]) => (part ? [...this.#boxed(part.box, room), ...aside(this.story(part.content))] : [])),
      ...(turn && text.length ? [{ type: 'group', items: text, transform: turn } as const] : text), ...(behind ? [] : borders),
    ];
    return { width, height, scene, ...(Object.keys(this.#anchors).length && { anchors: this.#anchors }) };
  }

  // The text between header and footer, with its notes and what is beside it.
  #body(): Scene {
    const { bands, notes, separators: above, lineNumbers } = this.#page, scene: Item[] = [];
    const columns = bands.flatMap((band) => band.columns);
    for (const column of columns) scene.push(...this.#floats(column, true));
    for (const { section: { props }, columns: own, y } of bands) if (props.columns?.separator) scene.push(...aside(columnLines(own, y)));
    for (const column of columns) scene.push(...this.#text(column, true));
    for (const separator of above) scene.push(...aside(this.story(separator)));
    for (const { note, content } of notes) scene.push({ type: 'group', items: this.story(content), tag: { role: 'Note', id: noteTag(note), ...goesOn(isBegun(content.from)) } });
    scene.push(...aside([...this.#lineNumbers(lineNumbers), ...columns.flatMap(changeBars)]));
    for (const column of columns) scene.push(...this.#floats(column, false));
    return scene;
  }

  // A text by itself, with all that floats in it.
  story(story: StoryFragment): Scene {
    if (story.columns) return story.columns.flatMap((column) => this.story({ ...column, x: story.x + column.x, y: story.y + column.y }));
    return [...this.#floats(story, true), ...this.#text(story), ...this.#floats(story, false)];
  }

  #floats(story: StoryFragment, behind: boolean): Scene {
    return story.floats.filter((float) => (float.behind === true) === behind).toSorted((a, b) => a.z - b.z).flatMap((float) =>
      this.#float(float, story));
  }

  #float({ drawing, content, x, y, width, height, turn }: FloatFragment, story: StoryFragment): Scene {
    if (drawing) return paintPlaced(this, drawing.drawing, { x: story.x + x, y: story.y + y, width, height }, turn);
    const items = this.story(content!);
    const at = translation(story.x + x, story.y + y);
    return items.length ? [{ type: 'group', items, transform: turn ? multiply(at, turnMatrix(turn, width, height)) : at }] : [];
  }

  #text({ blocks, x, y, fromLeft }: StoryFragment, body = false): Scene {
    return blocks.flatMap((block, i) => {
      if (block.type === 'empty') return [];
      if (block.type === 'table') return this.#table(block, x, y);
      let below = 0;
      if (block.joinsBelow) {
        let index = i + 1;
        while (blocks[index]?.type === 'empty') index++;
        const next = blocks[index];
        if (next?.type === 'paragraph') below = next.gapAbove ?? 0;
      }
      const box = this.#box(block, below, x + block.x, y + block.y), items = this.#paragraph(block, x, y, body);
      const under: Scene = fromLeft && box.length ? [{ type: 'group', items: box, transform: [1, 0, 0, -1, 0, 2 * (y + block.y) + block.height] }] : box;
      return [...under, ...(items.length ? [{ type: 'group', items, tag: paragraphTagOf(block) } as const] : [])];
    });
  }

  // ---- paragraphs ----

  #paragraph(paragraph: ParagraphFragment, storyX: number, storyY: number, body: boolean): Scene {
    const { layout, first, last, textTop } = paragraph, lines = layout.lines.slice(first, last);
    const x = storyX + paragraph.x, y = storyY + paragraph.y, top = y + textTop - lines[0]!.top;
    const items: Item[] = [...paintLines(layout, x, top, lines)];
    for (const line of lines) {
      for (const { embed, kind, scene, style, x: left, y: down, width, height } of line.fragments) {
        if (kind === 'object' && embed && !scene) items.push(...paintObject(this, embed as WordEmbed, style,
          { x: x + left, y: top + line.top + down, width, height }, paragraph.format.turn));
        else if (body && embed?.type === 'bookmarkStart') setEntry(this.#anchors, (embed as { readonly name?: string }).name
          ?? '', entryOf(this.#anchors, (embed as { readonly name?: string }).name
          ?? '') ?? transformPoint(this.#page.turn ?? IDENTITY, x + left, top + line.top));
      }
    }
    return items;
  }

  // The shading and borders of a paragraph, down to the next one if they share a box.
  #box({ format: { borders, shading, props }, height, width, begins, joinsAbove, joinsBelow, outside = 0, layout, last }: ParagraphFragment,
    gap: number, x: number, y: number): Scene {
    if (!borders && !shading) return [];
    const { indentStart = 0, indentEnd = 0, indentFirst = 0, rtl } = props, before = indentStart + Math.min(indentFirst, 0);
    const left = x + (rtl ? indentEnd : before) - roomOfBorder(borders?.left), right = x + width - (rtl ? before : indentEnd)
      + roomOfBorder(borders?.right);
    const starts = begins && !joinsAbove, ends = last === layout.lines.length && !joinsBelow, shade = shadowOf(props), above = starts ? shade.top : 0;
    const area: Rect = { x: left, y: y + above, width: Math.max(right - left, 0), height: height + gap - outside - above - (ends ? shade.bottom : 0) }, top = area.y, bottom = top + area.height;
    const items: Item[] = [...this.#shadow(props, area, starts, ends), ...(shading ? [{ type: 'path', path: rectPath(area), fill: shading } as const] : [])];
    const side = (line: BorderLine | undefined, ...place: [number, number, number, 'down' | 'up' | 'left' | 'right']): void => {
      if (isVisible(line)) items.push(...strokeBeside(line, resolveColor(line.color ?? { auto: true }, this.#colors), ...place));
    };
    if (begins) side(joinsAbove ? borders?.between : borders?.top, left, top, area.width, 'down');
    if (ends) side(borders?.bottom, left, bottom, area.width, 'up');
    side(borders?.left, left, top, area.height, 'right');
    side(borders?.right, right, top, area.height, 'left');
    side(borders?.bar, x - 4, top, area.height, 'left');
    return items;
  }

  // Only what the box does not cover, for it may be clear: a strip beside it, and one above or below.
  #shadow({ boxShadow: shadow }: ParagraphProps, { x: left, y: top, width, height }: Rect, starts: boolean, ends: boolean): Item[] {
    if (!shadow || shadow === 'none') return [];
    const { x, y, color } = shadow, from = top + (starts ? y : 0), to = top + height + (ends ? y : 0), fill = solid(resolveColor(color, this.#colors));
    return [
      ...(x ? [{ x: x > 0 ? left + width : left + x, y: from, width: Math.abs(x), height: to - from }] : []),
      ...((y > 0 ? ends : y < 0 && starts) ? [{ x: left + Math.max(x, 0), y: y > 0 ? top + height : top + y, width: width - Math.abs(x), height: Math.abs(y) }] : []),
    ].map((strip) => ({ type: 'path', path: rectPath(strip), fill }));
  }

  // ---- tables ----

  #table(table: TableFragment, x: number, y: number): Scene {
    const artifact = (items: Scene): Scene => (items.length ? [{ type: 'group', items, tag: { role: 'Artifact' } }] : []);
    const rows = table.rows.map((row): GroupItem => ({
      type: 'group', items: row.cells.flatMap((cell) => this.#cell(cell, table)),
      tag: row.repeated ? { role: 'Artifact' } : { role: 'TR', id: rowTag(table.format.table, row.row), ...goesOn(isRowBegun(row)) },
    }));
    const items = [...artifact(paintShading(table)), ...rows, ...artifact(paintBorders(table, this.#colors))];
    return [{ type: 'group', items, transform: translation(x + table.x, y + table.y), tag: { role: 'Table', id: tableTag(table.format.table), ...goesOn(isTableBegun(table)) } }];
  }

  #cell(cell: CellFragment, { format, grid }: TableFragment): Scene {
    const items = this.story(cell.content), { x, y, width, height, content, turn } = cell, matrix = cellMatrix(cell);
    if (!items.length) return [];
    // Only what a row of fixed height has no room for is cut off, and turned text, which makes no room for itself.
    const { rows } = format, { span: columns = 1, rows: down = 1 } = grid.cells[cell.row]?.[cell.cell] ?? {};
    const clipped = (turn || rows[cell.row]!.props.height?.rule === 'exactly') && content.y + content.height > (turn ? width : height) + 0.5;
    const text: GroupItem = {
      type: 'group', items, transform: matrix === IDENTITY ? translation(x, y) : multiply(translation(x, y), matrix),
      tag: {
        role: rows[cell.row]!.props.header ? 'TH' : 'TD', id: cellTag(format.table, cell.row, cell.cell), ...goesOn(isBegun(content.from)),
        ...(columns > 1 && { columns }), ...(down > 1 && { rows: down }),
      },
    };
    return [clipped ? { type: 'group', items: [text], clip: rectPath({ x, y, width, height }) } : text];
  }

  // ---- the page itself ----

  #background(): Scene {
    const { background, backgroundFill, settings } = this.context.document, { width, height, section: { props } } = this.#page, box = { x: 0, y: 0, width, height };
    if (props.background) return this.#filled(props.background.withinMargins ? this.#withinMargins(props) : box, props.background.fill);
    if (!settings.showBackground) return []; // Word has it on the web only
    const filled = this.#filled(box, backgroundFill);
    return filled.length || !background ? filled : this.#filled(box, { type: 'solid', color: background });
  }
  #filled(box: Rect, fill: Fill | undefined): Scene {
    const item = fill?.type === 'solid' ? { type: 'path', path: rectPath(box), fill: solid(resolveColor(fill.color, this.#colors)) } as const
      : fill && fill.type !== 'none' ? this.context.drawings?.fillItem(rectPath(box), fill, box, this.context.environment) : undefined;
    return item ? [{ type: 'group', items: [item], tag: { role: 'Artifact' } }] : [];
  }

  // Borders and the fill of a header.
  #boxed(box: Rect | undefined, { borders = {}, fill }: Partial<HeaderRoom> = {}): Scene {
    if (!box) return [];
    const items = this.#lines(borders, box.x, box.y, box.x + box.width, box.y + box.height);
    return [...this.#filled(box, fill), ...(items.length ? [{ type: 'group', items, tag: { role: 'Artifact' } } as const] : [])];
  }

  // The text with its header and footer, and borders as far away from it as they say.
  #withinMargins({ borders = {}, headerDistance, footerDistance }: SectionProps): Rect {
    const { height, turn, header, footer } = this.#page, body = turn ? turnedRect(turn, this.#page.body) : this.#page.body, { top, bottom, left, right } = borders;
    const out = (line: BorderLine | undefined): number => (line ? (line.space ?? 0) + thicknessOf(line) : 0);
    const upper = header ? Math.min(headerDistance, body.y) : body.y, lower = footer
      ? Math.max(height - footerDistance, body.y + body.height) : body.y + body.height;
    return { x: body.x - out(left), y: upper - out(top), width: body.width + out(left) + out(right), height: lower + out(bottom) - upper + out(top) };
  }

  #pageBorders(props: SectionProps): Scene {
    const { borders } = props, { width, height, start } = this.#page, first = start.fresh === true;
    if (!borders || (borders.display === 'first' && !first) || (borders.display === 'notFirst' && first)) return [];
    const { top, bottom, left, right, offsetFrom = 'text' } = borders;
    // Measured from the page's edge inwards, or from the text (headers and footers included) outwards.
    const around = this.#withinMargins(props);
    const [x1, y1, x2, y2] = offsetFrom === 'page'
      ? [left?.space ?? 0, top?.space ?? 0, width - (right?.space ?? 0), height - (bottom?.space ?? 0)]
      : [around.x, around.y, around.x + around.width, around.y + around.height];
    const items = [...this.#lines(borders, x1, y1, x2, y2), ...this.#pictures(borders, { x: x1, y: y1, width: x2 - x1, height: y2 - y1 })];
    return items.length ? [{ type: 'group', items, tag: { role: 'Artifact' } }] : [];
  }

  // Those made of little pictures, if what draws them was loaded.
  #pictures(borders: NonNullable<SectionProps['borders']>, rect: Rect): Item[] {
    const { borderArt } = this.context.source.options;
    if (!borderArt) return [];
    const side = (line: BorderLine | undefined): ArtSide | undefined =>
      (line && isArt(line.style) ? { style: line.style, size: line.width, color: resolveColor(line.color ?? { auto: true }, this.#colors) } : undefined);
    return borderArt.paintBorderArt({ top: side(borders.top), right: side(borders.right), bottom: side(borders.bottom), left: side(borders.left) }, rect);
  }

  #lines({ top, bottom, left, right }: NonNullable<HeaderRoom['borders']>, x1: number, y1: number, x2: number, y2: number): Item[] {
    const items: Item[] = [];
    const side = (line: BorderLine | undefined, ...place: [number, number, number, 'down' | 'up' | 'left' | 'right']): void => {
      if (isVisible(line) && drawnStyle(line.style)) items.push(...strokeSide(line, resolveColor(line.color ?? { auto: true },
        this.#colors), ...place));
    };
    side(top, x1, y1, x2 - x1, 'down');
    side(bottom, x1, y2, x2 - x1, 'up');
    side(left, x1, y1, y2 - y1, 'right');
    side(right, x2, y1, y2 - y1, 'left');
    return items;
  }

  #lineNumbers(numbers: LaidPage['lineNumbers']): Scene {
    if (!numbers.length) return [];
    const { fill, font: { latin: family }, size } = this.context.source.lineNumberStyle, font = { family, size };
    return numbers.map(({ x, y, text }) => {
      const width = this.context.fonts.width(text, font);
      return { type: 'text', x: x - width, y, text, font, fill, width };
    });
  }
}

// What is no part of the text for those who have it read to them.
const aside = (items: Scene): Scene => (items.length ? [{ type: 'group', items, tag: { role: 'Artifact' } }] : []);

const paragraphTagOf = ({ first, format: { block, props: { outlineLevel } } }: ParagraphFragment): Tag => ({
  role: outlineLevel !== undefined && outlineLevel < 6 ? (`H${outlineLevel + 1}` as Tag['role']) : 'P', id: paragraphTag(block), ...goesOn(first > 0),
});
const goesOn = (is: boolean): Pick<Tag, 'continued'> => (is ? { continued: true } : {});

function columnLines(columns: readonly StoryFragment[], y: number): Scene {
  const height = Math.max(...columns.map((column) => column.height));
  return columns.slice(1).map((column, i) => {
    const before = columns[i]!, left = Math.min(before.x + before.width, column.x + column.width), right = Math.max(before.x, column.x);
    return { type: 'path', path: rectPath({ x: (left + right) / 2 - 0.25, y, width: 0.5, height }), fill: solid([0, 0, 0, 1]) };
  });
}

const changeBars = (column: StoryFragment): Scene => [...changesIn(column, column.y)].map(({ y, height }) =>
  ({ type: 'path', path: rectPath({ x: column.x - BAR.away, y, width: BAR.width, height }), fill: solid(BAR.color) }));

// Where paragraphs have changed, those in tables too.
function* changesIn({ blocks }: StoryFragment, top: number): Generator<{ readonly y: number; readonly height: number }> {
  for (const block of blocks) {
    if (block.type === 'paragraph' && block.format.changed) yield { y: top + block.y, height: block.height };
    if (block.type !== 'table') continue;
    for (const { y, height, turn, content } of block.rows.flatMap(({ cells }) => cells)) {
      const inside = changesIn(content, top + block.y + y + content.y);
      if (!turn) yield* inside;
      else if (!inside.next().done) yield { y: top + block.y + y, height };
    }
  }
}
