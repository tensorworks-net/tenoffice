import { expect, test } from 'vitest';
import type { Path } from '../../core/document/op.ts';
import { newChart } from '../../core/chart/edit/index.ts';
import { boundsOfElement, hitTest, layoutChart } from '../../core/chart/paint/index.ts';
import { setEquations } from '../../core/math/in-text.ts';
import { invertMatrix, transformPoint } from '../../core/paint/index.ts';
import { embedded, isParagraph, paragraph, richText, run, type Block, type RichText } from '../../core/text/text.ts';
import type { MathEmbed, Table } from '../model.ts';
import { caret, enterShape, leaveShape, lineEdges, lineStarts, moveLine, movePage, positionAt, selectionRects } from './positions.ts';
import { commentAnchors, commentRects, drawingAt, tableEdgeAt } from './hits.ts';
import { paintPage } from './paint.ts';
import { bodiesOf, lay, wordDocument } from './testing.ts';

const table = (columns: number[], ...rows: (string | Block[])[][]): Block => ({
  type: 'table', block: true, columns, props: { layout: 'fixed', cellMargins: { start: 0, end: 0 } },
  rows: rows.map((cells) => ({ props: {}, cells: cells.map((cell) => ({ props: {}, content: richText(cell) })) })),
}) as unknown as Block;
const shape = (text: string, anchor?: object) => embedded({
  type: 'drawing', ...(anchor && { anchor: { x: { relativeTo: 'column', offset: 0 }, y: { relativeTo: 'paragraph', offset: 0 },
    wrap: 'square', ...anchor } }),
  drawing: { type: 'shape', id: '1', frame: { x: 0, y: 0, width: 50, height: 20 }, text: richText(text),
    body: { insetLeft: 0, insetTop: 0, insetRight: 0, insetBottom: 0 } },
} as never);
const words = (count: number, name = 'word') => Array.from({ length: count }, (_, i) => `${name}${i}`).join(' ');

// Every place for a caret in a text and the tables in it.
function* places(text: RichText, path: Path): Generator<{ path: Path; offset: number }> {
  let start = 0;
  for (const block of text.blocks) {
    if (isParagraph(block)) {
      const length = block.content.reduce((sum, inline) => sum + (inline.text?.length ?? 1), 0);
      for (let i = 0; i <= length; i++) yield { path, offset: start + i };
      start += length + 1;
    } else {
      for (const [r, row] of (block as unknown as Table).rows.entries()) for (const [c,
        cell] of row.cells.entries()) yield* places(cell.content, [...path, start, 'rows', r, 'cells', c, 'content']);
      start += 1;
    }
  }
}

const rich = () => lay(wordDocument([
  paragraph(words(12)), table([50, 50], ['a b', words(5)], [[paragraph('x'), table([20, 20], ['p', 'q'])], 'last']),
  paragraph(words(30), { widowControl: false }), paragraph(''), paragraph('end'),
]));

test('a click on the caret of any position gives that position', () => {
  const layout = rich();
  expect(layout.pages.length).toBeGreaterThan(1);
  let count = 0;
  for (const position of places(layout.document.body, ['body'])) {
    const at = caret(layout, position)!;
    expect(at, JSON.stringify(position)).toBeDefined();
    expect(positionAt(layout, at.page, at.x, at.y + at.height / 2), JSON.stringify(position)).toMatchObject(position);
    count++;
  }
  expect(count).toBeGreaterThan(250);
});

test('the arrow down goes through all lines once and then stops, the arrow up back again', () => {
  const layout = rich(), seen: string[] = [];
  let at: { path: Path; offset: number; side: -1 | 1; x?: number; page?: number } | undefined = { path: ['body'], offset: 0, side: 1 };
  for (let i = 0; at && i < 100; i++) {
    seen.push(`${at.page ?? 0}:${Math.round(caret(layout, at, at.side, at.page)!.y)}`);
    at = moveLine(layout, at, 1, at.side, at.x, at.page);
  }
  expect(at).toBeUndefined();
  expect(new Set(seen).size).toBe(seen.length);
  const last = caret(layout, { path: ['body'], offset: [...places(layout.document.body, ['body'])].at(-1)!.offset })!;
  expect(seen.at(-1)).toBe(`${last.page}:${Math.round(last.y)}`);

  const back: string[] = [];
  at = { path: ['body'], offset: [...places(layout.document.body, ['body'])].at(-1)!.offset - 3, side: 1 };
  for (let i = 0; at && i < 100; i++) {
    back.push(`${at.page ?? last.page}:${Math.round(caret(layout, at, at.side, at.page)!.y)}`);
    at = moveLine(layout, at, -1, at.side, at.x, at.page);
  }
  expect(back.toReversed()).toEqual(seen);
});

test('moving down keeps to the same place across, past a shorter line', () => {
  const layout = lay(wordDocument([paragraph('aaaaaaaa'), paragraph('b'), paragraph('cccccccc')]));
  const first = moveLine(layout, { path: ['body'], offset: 6 }, 1)!, second = moveLine(layout, first, 1, first.side, first.x)!;
  expect([first.offset, second.offset]).toEqual([10, 17]);
});

test('home and end of a line that is broken for want of room', () => {
  const layout = lay(wordDocument([paragraph('one two three four five six')]));
  const { start, end } = lineEdges(layout, { path: ['body'], offset: 3 })!;
  expect([start.offset, end.offset]).toEqual([0, 19]);
  expect(caret(layout, end, end.side)).toMatchObject({ y: 10 });
  expect(caret(layout, { path: ['body'], offset: 19 })).toMatchObject({ x: 10, y: 20 });
});

test('home and end where a line ends within an equation', () => {
  const equation = embedded({ type: 'math', omml: '<m:oMath><m:r><m:t>aaaaaaa=bbbbbbb=ccccccc</m:t></m:r></m:oMath>' } as MathEmbed);
  const layout = lay(wordDocument([paragraph([run('xy '), equation, run(' z')])]), { equations: setEquations });
  expect(bodiesOf(layout)[0]).toHaveLength(2);
  const edges = (offset: number) => Object.values(lineEdges(layout, { path: ['body'], offset })!).map((place) => place.offset);
  expect([edges(1), edges(5)]).toEqual([[0, 3], [4, 6]]);
});

test('a page down, to the same place', () => {
  const layout = lay(wordDocument([paragraph(words(60), { widowControl: false })]));
  const from = caret(layout, { path: ['body'], offset: 25 })!, to = movePage(layout, { path: ['body'], offset: 25 }, 1)!;
  expect(caret(layout, to, to.side)).toMatchObject({ page: 1, y: from.y });
  expect(movePage(layout, { path: ['body'], offset: 3 }, -1)).toBeUndefined();
});

test('a caret on some pages only is found, or not, without a layout of any others', () => {
  const layout = lay(wordDocument([paragraph(words(300), { widowControl: false })])).update(wordDocument([paragraph(words(301), { widowControl: false })])), first = layout.pageAt(0)!, near = { path: ['body'], offset: 3 };
  const here = caret(layout, near, 1, undefined, [first]);
  expect([caret(layout, { path: ['body'], offset: 1500 }, 1, undefined, [first]), layout.pages.length]).toEqual([undefined, 1]);
  expect(here).toEqual(caret(layout, near));
  expect(layout.pages).toHaveLength(1);
  expect(selectionRects(layout, ['body'], 2, 13).map(({ page }) => page)).toEqual([0]);
  expect(layout.pages).toHaveLength(1);
  const edge = { path: ['body'], offset: first.next!.at.offset! };
  expect(caret(layout, edge, -1, undefined, layout.pages)?.page).toBe(0);
  expect(caret(layout, edge, 1, undefined, layout.pages)).toBeUndefined();
  expect(layout.pages).toHaveLength(1);
  expect(caret(layout, edge, -1)?.page).toBe(0);
  expect(caret(layout, edge, 1)?.page).toBe(1);
  expect(layout.pages).toHaveLength(2);
  expect(caret(layout, edge, 1, undefined, layout.pages)?.page).toBe(1);
  expect(caret(layout, edge, 1, undefined, [first])).toBeUndefined();
  expect(caret(layout, { path: ['body'], offset: 1500 })!.page).toBeGreaterThan(1);
  expect(layout.complete).toBe(false);
});

test('finding a caret in the pages already laid out leaves an empty layout untouched', () => {
  const previous = lay(wordDocument([paragraph('before')]));
  const layout = previous.update(wordDocument([paragraph('after')]));
  expect(caret(layout, { path: ['body'], offset: 0 }, 1, undefined, layout.pages)).toBeUndefined();
  expect(layout.pages).toHaveLength(0);
});

test('a selection over lines, a table and pages', () => {
  const layout = lay(wordDocument([paragraph('one'), table([50, 50], ['a', 'b']),
    paragraph(Array.from({ length: 10 }, (_, i) => `l${i}`).join('\v'), { widowControl: false })]));
  const found = selectionRects(layout, ['body'], 1, 40);
  expect(found.map(({ page, rects }) => [page, rects.length])).toEqual([[0, 1 + 1 + 8], [1, 2]]);
  expect(found[0]!.rects[1]).toMatchObject({ x: 0, y: 10, width: 100, height: 10 });
  expect(selectionRects(layout, ['body'], 2, 2)).toEqual([]);
});

test('the caret and selection can reach the middle pages of paragraphs joined by a hidden mark', () => {
  const layout = lay(wordDocument([paragraph('ab\fcd', {}, { hidden: true }), paragraph('ef\fg\fhi')]));
  const path = ['body'], offset = 6;
  expect(caret(layout, { path, offset })?.page).toBe(1);
  expect(selectionRects(layout, path, offset, offset + 2).map(({ page }) => page)).toEqual([1]);
  expect(lineStarts(layout, path, offset, offset + 7)).toEqual([9, 11]);
});

test('text in a shape, in a header and in a note', () => {
  const note = { type: 'footnote', content: richText('note') } as never;
  const layout = lay(wordDocument([paragraph([shape('in it', {}), run('beside'), embedded(note)])],
    { headers: { h: richText('head') }, section: { headers: { default: 'h' }, headerDistance: 0 } }));
  expect(positionAt(layout, 0, 21, 15)).toMatchObject({ path: ['body', 0, 'drawing', 'text'], offset: 2 });
  expect(caret(layout, { path: ['body', 0, 'drawing', 'text'], offset: 2 })).toMatchObject({ x: 20, y: 10 });
  expect(positionAt(layout, 0, 20, 5, 'header')).toMatchObject({ path: ['headers', 'h'], offset: 2 });
  expect(caret(layout, { path: ['headers', 'h'], offset: 2 })).toMatchObject({ page: 0, x: 20, y: 0 });
  expect(positionAt(layout, 0, 15, 105)).toMatchObject({ path: ['body', 7, 'content'], offset: 1 });
  expect(caret(layout, { path: ['body', 7, 'content'], offset: 1 })).toMatchObject({ page: 0, x: 15, y: 100 });
});

test('text that is turned in its cell', () => {
  const block = table([30, 70], ['', 'x']) as unknown as Table;
  const turned = { ...block, rows: [{ props: { height: { points: 40, rule: 'exactly' } },
    cells: [{ props: { direction: 'down' }, content: richText('abcd') }, block.rows[0]!.cells[1]] }] } as unknown as Block;
  const layout = lay(wordDocument([turned, paragraph('end')])), path = ['body', 0, 'rows', 0, 'cells', 0, 'content'];
  const at = caret(layout, { path, offset: 2 })!;
  expect(at).toMatchObject({ x: 40, y: 20, angle: 90 });
  expect(positionAt(layout, 0, 35, 20.1)).toMatchObject({ path, offset: 2 });
});

test.each(['mongolian', 'stacked', 'stackedRtl'])('vertical text from the left in a Word box (%s)', (direction) => {
  const path = ['body', 0, 'drawing', 'text'];
  const box = { type: 'shape', id: '1', frame: { x: 0, y: 0, width: 90, height: 60 },
    text: richText([paragraph('ab\vcd\vef'), paragraph('gh')]),
    body: { direction, insetLeft: 15, insetRight: 5, insetTop: 8, insetBottom: 4 } };
  const layout = lay(wordDocument([paragraph([embedded({ type: 'drawing', drawing: box } as never)])]));
  for (const [row, offset] of [0, 3, 6, 9].entries()) {
    const x = 35 + 10 * row;
    expect(caret(layout, { path, offset })).toMatchObject({ x, y: 18, angle: 90 });
    expect(positionAt(layout, 0, x - 5, 23)).toMatchObject({ path, offset: offset + 1 });
  }
  expect(moveLine(layout, { path, offset: 1 }, 1)).toMatchObject({ path, offset: 4 });
  expect(moveLine(layout, { path, offset: 10 }, -1)).toMatchObject({ path, offset: 7 });
  const [selected] = selectionRects(layout, path, 0, 11);
  expect(selected!.rects.map(({ x, y }) => transformPoint(selected!.matrix, x, y))).toEqual([[35, 18], [45, 18], [55, 18], [65, 18]]);
});

test('which part of a chart is under the pointer', () => {
  const chart = { type: 'chart', id: '1', frame: { x: 0, y: 0, width: 80, height: 60 }, chart: { ...newChart('column'), title: { text: richText('T') } } };
  const layout = lay(wordDocument([paragraph('x'), paragraph([embedded({ type: 'drawing', drawing: chart } as never)])])), found = drawingAt(layout, 0, 50, 24)!;
  expect(found).toMatchObject({ path: ['body', 2, 'drawing'], drawing: { type: 'chart' } });
  const { frame: { width, height }, matrix } = found, laid = layoutChart(chart.chart, width, height, layout.context.environment);
  const { x, y, width: across, height: down } = boundsOfElement(laid, { element: 'title' })!, [px, py] = transformPoint(matrix, x + across / 2, y + down / 2);
  expect(hitTest(laid, ...transformPoint(invertMatrix(matrix), px, py))).toEqual({ element: 'title' });
});

test('what is under the pointer: a drawing, the edge of a column, of a row', () => {
  const layout = lay(wordDocument([table([40, 60], ['a', 'b']), paragraph([run('x'), shape('s')])]));
  expect(drawingAt(layout, 0, 20, 25)).toMatchObject({ path: ['body', 2, 'drawing'], inline: true });
  expect(drawingAt(layout.withOptions({ drawings: undefined } as never), 0, 20, 25)).toMatchObject({ path: ['body', 2, 'drawing'] }); // an empty frame, before what paints it has come
  expect(drawingAt(layout, 0, 90, 90)).toBeUndefined();
  expect(tableEdgeAt(layout, 0, 51, 15)).toMatchObject({ path: ['body', 0], column: 1 });
  expect(tableEdgeAt(layout, 0, 30, 19)).toMatchObject({ row: 0 });
});

test('what a comment is on', () => {
  const start = embedded({ type: 'commentStart', id: 'c' } as never), end = embedded({ type: 'commentEnd', id: 'c' } as never);
  const layout = lay(wordDocument([paragraph([run('one '), start, run('two'), end, run(' three')])])), [anchor] = commentAnchors(layout);
  expect(anchor).toEqual({ id: 'c', path: ['body'], from: 4, to: 8 });
  expect(commentRects(layout, anchor!)[0]!.rects).toMatchObject([{ x: 20, y: 0, width: 15, height: 10 }]);
});

test('a page with nothing but the rest of a note', () => {
  const note = { type: 'footnote', content: richText(Array.from({ length: 14 }, (_, i) => paragraph(`n${i}`))) },
    layout = lay(wordDocument([paragraph([run('a'), embedded(note as never)])]));
  expect(layout.pages.length).toBe(2);
  const inNote = positionAt(layout, 1, 12, 105)!;
  expect(inNote.path).toEqual(['body', 1, 'content']);
  expect(caret(layout, inNote, inNote.side)).toMatchObject({ page: 1, y: 100 });
  expect(positionAt(layout, 1, 12, 5)).toMatchObject({ path: ['body'] });
  expect(selectionRects(layout, ['body'], 0, 1).length).toBe(1);
});

test('a shape without a fill is under the pointer only on its line', () => {
  const shape = (fill: object) =>
    ({ type: 'drawing', drawing: { type: 'shape', id: '1', name: '', frame: { x: 0, y: 0, width: 40, height: 40 },
    line: { fill: { type: 'solid', color: { rgb: '000000' } }, width: 1 }, ...fill } }) as never;
  const at = (fill: object) => [10, 30].map((x) => drawingAt(lay(wordDocument([paragraph([embedded(shape(fill))])])), 0, x,
    30)?.drawing.id);
  expect(at({})).toEqual(['1', undefined]);
  expect(at({ fill: { type: 'solid', color: { rgb: 'ff0000' } } })).toEqual(['1', '1']);
});

test('drawings in a group that is mirrored and turned are found where they are seen', () => {
  const child = { type: 'shape', id: 'c', name: '', frame: { x: 0, y: 0, width: 10, height: 10 },
    fill: { type: 'solid', color: { rgb: 'ff0000' } } };
  const group = { type: 'drawing', drawing: { type: 'group', id: 'g', name: '', frame: { x: 0, y: 0, width: 40, height: 40,
    flipH: true, rotation: 90 }, inner: { x: 0, y: 0, width: 40, height: 40 }, children: [child] } } as never;
  const layout = lay(wordDocument([paragraph([embedded(group)])]));
  // To the right by the mirror, then down by the turn.
  expect([[15, 15], [45, 15], [45, 45], [15, 45]].map(([x, y]) =>
    drawingAt(layout, 0, x!, y!)?.path.slice(2))).toEqual([undefined, undefined, ['drawing', 'children', 0], undefined]);
});

// Two boxes of two lines each on two pages, the second of them in a group. The text is one\ntwo\nthree\nfour.
const linked = (text = 'one\ntwo\nthree\nfour') => {
  const box = (part: number) => ({ type: 'shape', id: `${part}`, frame: { x: 0, y: 0, width: 50, height: 20 }, textFlow: { id: 'f', part },
    ...(part === 0 && { text: richText(text) }), body: { insetLeft: 0, insetTop: 0, insetRight: 0, insetBottom: 0 } });
  const group = { type: 'group', id: 'g', frame: { x: 0, y: 0, width: 50, height: 20 }, inner: { x: 0, y: 0, width: 50, height: 20 },
    children: [box(1)] };
  return [paragraph([run('ab'), embedded({ type: 'drawing', drawing: box(0) } as never)]),
    paragraph([run('c'), embedded({ type: 'drawing', drawing: group } as never)], { pageBreakBefore: true })];
};
const FIRST = ['body', 2, 'drawing', 'text'], SECOND = ['body', 5, 'drawing', 'children', 0];

test('the caret goes through boxes that are linked as through one text', () => {
  const layout = lay(wordDocument(linked()));
  const at = (offset: number) => { const place = caret(layout, { path: FIRST, offset }); return place && [place.page, place.x, place.y]; };
  expect([at(0), at(4), at(8), at(14)]).toEqual([[0, 20, 10], [0, 20, 20], [1, 15, 10], [1, 15, 20]]);
  expect(positionAt(layout, 1, 21, 12)).toEqual({ path: FIRST, offset: 9, side: 1 });
  const down = moveLine(layout, { path: FIRST, offset: 5 }, 1)!;
  expect([down.path, down.offset, down.page]).toEqual([FIRST, 9, 1]);
  expect(moveLine(layout, { path: FIRST, offset: 9 }, -1)).toMatchObject({ path: FIRST, offset: 5, page: 0 });
  expect(selectionRects(layout, FIRST, 5, 10).map(({ page, rects }) => [page, rects.length])).toEqual([[0, 1], [1, 1]]);
});

test('columns of linked boxes have their own hit areas and follow one another in reading order', () => {
  const path = ['body', 0, 'drawing', 'text'];
  for (const columnsRtl of [false, true]) {
    const boxes = [0, 1].map((part) => {
      const drawing = { type: 'shape', id: String(part), frame: { x: 0, y: 0, width: 90, height: 20 }, textFlow: { id: 'f', part },
        ...(!part && { text: richText('aa\nbb\ncc\ndd\nee\nff\ngg') }),
        body: { columns: 2, columnGap: 10, columnsRtl, insetLeft: 0, insetTop: 0, insetRight: 0, insetBottom: 0 } };
      return paragraph([embedded({ type: 'drawing', drawing } as never)], { pageBreakBefore: part === 1 });
    });
    const layout = lay(wordDocument(boxes));
    const [first, second] = columnsRtl ? [60, 10] as const : [10, 60] as const;
    for (const [i, offset] of [0, 3, 6, 9, 12, 15, 18].entries()) {
      const page = Math.floor(i / 4), x = i % 4 < 2 ? first : second, y = i % 2 ? 20 : 10;
      expect(caret(layout, { path, offset })).toMatchObject({ page, x, y });
      expect(positionAt(layout, page, x + 5, y + 3)).toMatchObject({ path, offset: offset + 1 });
      if (i > 0) expect(moveLine(layout, { path, offset: offset + 1 }, -1)).toMatchObject({ path, offset: offset - 2 });
      if (i < 6) expect(moveLine(layout, { path, offset: offset + 1 }, 1)).toMatchObject({ path, offset: offset + 4 });
    }
    expect(enterShape(layout, ['body', 2, 'drawing'])).toMatchObject({ path, offset: 12 });
    expect(leaveShape(layout, { path, offset: 19 }, -1)).toMatchObject({ path: ['body'], offset: 2 });
    expect(selectionRects(layout, path, 4, 20).flatMap(({ matrix, rects }) => rects.map(({ x, y }) => transformPoint(matrix, x, y)[0]))).toEqual([first + 5, second, second, first, first, second]);
  }
});

test('the caret crosses columns in a table cell before entering the next row', () => {
  const content = [{ type: 'controlStart', block: true, kind: 'richText', columns: { count: 2, gap: 10 } } as never,
    ...['aa', 'bb', 'cc', 'dd'].map((text) => paragraph(text)), { type: 'controlEnd', block: true } as never];
  const layout = lay(wordDocument([table([90], [content], ['ee']), paragraph('end')]));
  const path = ['body', 0, 'rows', 0, 'cells', 0, 'content'], below = ['body', 0, 'rows', 1, 'cells', 0, 'content'];
  expect(positionAt(layout, 0, 65, 13)).toMatchObject({ path, offset: 8 });
  expect(caret(layout, { path, offset: 5 })).toMatchObject({ x: 15, y: 20 });
  expect(moveLine(layout, { path, offset: 5 }, 1)).toMatchObject({ path, offset: 8 });
  expect(moveLine(layout, { path, offset: 8 }, -1)).toMatchObject({ path, offset: 5 });
  expect(moveLine(layout, { path, offset: 11 }, 1)).toMatchObject({ path: below });
});

test('a paragraph in two linked vertical boxes starts on the left in both', () => {
  const path = ['body', 0, 'drawing', 'text'];
  const blocks = [0, 1].map((part) => {
    const drawing = { type: 'shape', id: String(part), frame: { x: 0, y: 0, width: 20, height: 60 }, textFlow: { id: 'f', part },
      ...(part === 0 && { text: richText([paragraph('ab\vcd\vef\vgh')]) }),
      body: { direction: 'mongolian', insetLeft: 0, insetTop: 0, insetRight: 0, insetBottom: 0 } };
    return paragraph([embedded({ type: 'drawing', drawing } as never)], { pageBreakBefore: part === 1 });
  });
  const layout = lay(wordDocument(blocks));
  expect([0, 3, 6, 9].map((offset) => {
    const { page, x } = caret(layout, { path, offset })!;
    return [page, x];
  })).toEqual([[0, 20], [0, 30], [1, 20], [1, 30]]);
  expect(moveLine(layout, { path, offset: 4 }, 1)).toMatchObject({ path, offset: 7, page: 1 });
  expect(moveLine(layout, { path, offset: 7 }, -1)).toMatchObject({ path, offset: 4, page: 0 });
  expect(selectionRects(layout, path, 3, 8).map(({ page, rects }) => [page, rects.length])).toEqual([[0, 1], [1, 1]]);
});

test('into a shape and out of it, also where its text is that of another', () => {
  const layout = lay(wordDocument(linked()));
  expect([enterShape(layout, ['body', 2, 'drawing']), enterShape(layout, SECOND)].map((place) => place?.offset)).toEqual([0, 8]);
  expect(leaveShape(layout, { path: FIRST, offset: 1 }, 1)).toEqual({ path: ['body'], offset: 3, side: -1 });
  expect(leaveShape(layout, { path: FIRST, offset: 9 }, -1)).toEqual({ path: ['body'], offset: 5, side: 1 });
  expect(leaveShape(layout, { path: ['body'], offset: 1 }, 1)).toBeUndefined();
});

test('the page of a linked box is drawn again when the text in the first changes', () => {
  const blocks = linked(), layout = lay(wordDocument(blocks)), document = layout.document, [first] = linked('one\ntwo\nTHREE');
  for (const page of layout.pages) paintPage(layout.context, page);
  const next = layout.update({ ...document, body: { blocks: [first!, blocks[1]!] } }).finish();
  expect(next.pages.map((page, i) => page === layout.pages[i])).toEqual([false, false]);
  const same = next.update({ ...document, body: { blocks: [first!, blocks[1]!, paragraph('end')] } });
  expect(same.pages[0]).toBe(next.pages[0]);
});

test('after an edit before them, the positions on pages that it has not changed are those in the new text', () => {
  const layout = lay(wordDocument(Array.from({ length: 30 }, (_, i) => paragraph(`p${i}`)))).finish(), { blocks } = layout.document.body;
  for (const change of [[paragraph('p0 and more')], [paragraph('new'), blocks[0]!]]) {
    const edited = layout.update({ ...layout.document, body: { blocks: [...change, ...blocks.slice(1)] } }).finish(), afresh = lay(edited.document).finish();
    const placesIn = (one: typeof edited): unknown[] => one.pages.map((_, i) => positionAt(one, i, 25, 25));
    expect(edited.pages.length).toBeGreaterThan(2);
    expect(placesIn(edited)).toEqual(placesIn(afresh));
  }
});

test('where lines begin, over pages and in cells', () => {
  const layout = lay(wordDocument([paragraph(words(30)), table([100], [words(12)]), paragraph('end')])).finish();
  const all = lineStarts(layout, ['body'], 0, 10_000);
  expect(all.length).toBeGreaterThan(5);
  for (const offset of all) expect(lineEdges(layout, { path: ['body'], offset })!.start.offset).toBe(offset);
  expect(lineStarts(layout, ['body'], all[1]!, all[3]!)).toEqual([all[2]]);
  expect(lineStarts(layout, ['body', words(30).length + 1, 'rows', 0, 'cells', 0, 'content'], 0, 1000).length).toBeGreaterThan(1);
});
