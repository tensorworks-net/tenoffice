import { expect, test } from 'vitest';
import * as borderArt from '../../core/drawing/border-art/index.ts';
import type { Item, Scene, Tag } from '../../core/paint/scene.ts';
import { embedded, paragraph, richText, run, type Block, type Inline } from '../../core/text/text.ts';
import { paintPage } from './paint.ts';
import { lay, wordDocument, type Parts } from './testing.ts';

const line = { style: 'single', width: 1 };
const scenes = (blocks: readonly Block[], parts?: Parts): Scene[] => { const layout = lay(wordDocument(blocks, parts));
  return layout.pages.map((page) => paintPage(layout.context, page).scene); };
// All that is drawn, where it is on the page. Enough for groups that are only moved.
const flat = (scene: Scene, x = 0, y = 0): (Item & { at: [number, number] })[] => scene.flatMap((item) => (item.type === 'group'
  ? flat(item.items, x + (item.transform?.[4] ?? 0), y + (item.transform?.[5] ?? 0)) : [{ ...item, at: [x, y] as [number, number] }]));
const boxes = (scene: Scene) => flat(scene).filter((item) => item.type === 'path').map(({ path, at }) => {
  const points = path.filter((command) => command[0] !== 'Z').map((command) => command.slice(-2) as unknown as [number, number]);
  const xs = points.map(([x]) => x + at[0]), ys = points.map(([, y]) => y + at[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
});

test('a section has a background of its own, behind all of the page or within the margins', () => {
  const fill = { type: 'solid', color: { rgb: '00ff00' } } as const, page = { width: 100, height: 200, marginTop: 10, marginBottom: 20, marginLeft: 5, marginRight: 15 };
  const first = (background: object | undefined, showBackground = true): number[] | undefined => boxes(scenes([paragraph('a')], { background: { rgb: 'ff0000' }, settings: { defaultTabSize: 36, compatibility: {}, showBackground }, section: { ...page, ...(background && { background: { fill, ...background } }) } })[0]!)[0];
  expect([first(undefined), first({}), first({ withinMargins: true })]).toEqual([[0, 0, 100, 200], [0, 0, 100, 200], [5, 10, 85, 180]]);
  expect([first({ fill: { type: 'none' } }), first(undefined, false)]).toEqual([undefined, undefined]); // which Word has on the web only
});

test('paragraphs with the same borders share one box, with others they do not', () => {
  const props = { borderTop: line, borderBottom: line, borderStart: line, borderEnd: line, spaceAfter: 4 };
  const together = boxes(scenes([paragraph('a', props), paragraph('b', props)])[0]!);
  expect(together.filter(([, top, , bottom]) => bottom! - top! === 1).length).toBe(2); // one line above, one below
  const apart = boxes(scenes([paragraph('a', props), paragraph('b', { ...props, borderTop: { ...line, width: 2 } })])[0]!);
  expect(apart.filter(([, top, , bottom]) => bottom! - top! <= 2).length).toBe(4);
});

test('the room for text at sides without a line counts where a document says so', () => {
  const none = { style: 'none', width: 0, space: 5 }, props = { shading: { fill: { rgb: 'ffff00' } }, borderTop: none, borderBottom: none, borderStart: none, borderEnd: none, indentStart: 5, indentEnd: 5 };
  const settings = { defaultTabSize: 36, compatibility: {} };
  expect(boxes(scenes([paragraph('a', props)], { settings })[0]!)).toEqual([[15, 10, 105, 20]]);
  expect(boxes(scenes([paragraph('a', props)], { settings: { ...settings, olderSpacing: { emptySides: true } } })[0]!)).toEqual([[10, 10, 110, 30]]);
});

test('a shadow takes room beside the box and below it, where the text has none', () => {
  const props = { boxShadow: { color: { rgb: 'FF0000' }, x: 4, y: 3 }, shading: { fill: { rgb: 'ffff00' } } }, [scene] = scenes([paragraph('a', props), paragraph('b', props), paragraph('c')]);
  expect(boxes(scene!)).toEqual([[106, 13, 110, 20], [10, 10, 106, 20], [106, 20, 110, 33], [14, 30, 106, 33], [10, 20, 106, 30]]);
});

test('shading fills the space between paragraphs that share it', () => {
  const props = { shading: { fill: { rgb: 'ffff00' } }, spaceAfter: 5 } as never;
  expect(boxes(scenes([paragraph('a', props), paragraph('b', props), paragraph('c')])[0]!)).toEqual([[10, 10, 110, 25], [10, 25, 110, 35]]);
});

test('what a multiple of the line height adds below the last line is in the box of the paragraph in Word, and below it in Writer', () => {
  const blocks = [paragraph('a', { shading: { fill: { rgb: 'ffff00' } }, borderBottom: line, lineSpacing: { multiple: 2 } }), paragraph('b')];
  expect(boxes(scenes(blocks)[0]!)).toEqual([[10, 10, 110, 31], [10, 30, 110, 31]]);
  // 19.95: the heights of a font are whole dots there (in-dots.ts).
  expect(boxes(scenes(blocks, { settings: { textRules: 'writer' } })[0]!)).toEqual([[10, 10, 110, 20.95], [10, 19.95, 110, 20.95]]);
});

test('the lines of a table are drawn once, over the full width', () => {
  const borders = { top: line, bottom: line, start: line, end: line, insideHorizontal: line, insideVertical: line },
    cell = { props: {}, content: richText('x') };
  const table = { type: 'table', block: true, columns: [40, 60],
    props: { layout: 'fixed', borders, cellMargins: { start: 0, end: 0 } }, rows: [{ props: {}, cells: [cell, cell] },
    { props: {}, cells: [cell, cell] }] } as unknown as Block;
  const lines = boxes(scenes([table, paragraph('')])[0]!);
  expect(lines.filter(([left, , right]) => right! - left! === 1).length).toBe(3);
  expect(lines.filter(([, top, , bottom]) => bottom! - top! === 1)).toEqual([[10, 10, 111, 11], [10, 21, 111, 22], // half of the first upright one is in the room of the table
    [10, 32, 111, 33]]);
});

test('bookmarks are anchors for links to them', () => {
  const layout = lay(wordDocument([paragraph('a'),
    paragraph([run('b '), embedded({ type: 'bookmarkStart', id: '1', name: 'here' } as never), run('c')])]));
  expect(paintPage(layout.context, layout.pages[0]!).anchors).toEqual({ here: [20, 20] });
});

test('headers are passed over by those who have the page read to them, headings are headings', () => {
  const [scene] = scenes([paragraph('title', { outlineLevel: 1 }), paragraph('text')],
    { headers: { h: richText('head') }, section: { headers: { default: 'h' } } });
  expect(scene!.map((item) => item.type === 'group' && item.tag?.role)).toEqual(['Artifact', 'H2', 'P']);
});

const tags = (scene: Scene): Tag[] => scene.flatMap((item) => (item.type === 'group' ? [...(item.tag ? [item.tag] : []), ...tags(item.items)] : []));

test('what goes on on the next page is the same piece there, and cells say what they span', () => {
  const [first, second] = scenes([paragraph('one two '.repeat(40)), paragraph('end')]).map(tags), id = first!.at(-1)!.id;
  expect(first!.at(-1)).toEqual({ role: 'P', id: expect.any(String) as string });
  expect(second!.map((tag) => [tag.id === id, tag.continued])).toEqual([[true, true], [false, undefined]]);
  const cell = { props: {}, content: richText('x') }, table = { type: 'table', block: true, columns: [40, 60], props: {}, rows: [
    { props: { header: true }, cells: [{ ...cell, props: { span: 2 } }] },
    { props: {}, cells: [{ ...cell, props: { merge: 'start' } }, cell] }, { props: {}, cells: [{ ...cell, props: { merge: 'continue' } }, cell] },
  ] } as unknown as Block;
  expect(tags(scenes([table, paragraph('')])[0]!).filter(({ role }) => /^T[HD]$/.test(role)).map(({ role, columns, rows }) => [role, columns, rows]))
    .toEqual([['TH', 2, undefined], ['TD', undefined, 2], ['TD', undefined, undefined], ['TD', undefined, undefined]]);
});

test('a paragraph over two pages is still one after an edit on the second, which leaves the first page as it was', () => {
  const layout = lay(wordDocument([paragraph('one two '.repeat(40)), paragraph('between'), paragraph('end')])).finish(), { blocks } = layout.document.body;
  const edited = layout.update({ ...layout.document, body: { blocks: [...blocks.slice(0, 2), paragraph('another end')] } }).finish();
  expect(edited.pages[0]).toBe(layout.pages[0]);
  const [first, second] = edited.pages.map((page) => tags(paintPage(edited.context, page).scene));
  expect(second![0]).toEqual({ ...first!.at(-1), continued: true });
});

test('a paragraph that is in a text twice begins twice, though it is the same object', () => {
  const same = paragraph('one two '.repeat(40)), pages = scenes([same, same]).map(tags).flat();
  expect(new Set(pages.map(({ id }) => id)).size).toBe(1);
  expect(pages.filter(({ continued }) => !continued)).toHaveLength(2);
});

test('a table goes on on the next page, and the row and the cell that are cut there', () => {
  const cell = (text: string) => ({ props: {}, content: richText(text) }), table = { type: 'table', block: true, columns: [60, 60], props: {}, rows: [
    { props: { header: true }, cells: [cell('a'), cell('b')] }, { props: {}, cells: [cell('one two three four five '.repeat(12)), cell('short')] }, { props: {}, cells: [cell('c'), cell('d')] },
  ] } as unknown as Block;
  const [, second] = scenes([table, paragraph('')]).map(tags);
  expect(second!.filter(({ role }) => ['Table', 'TR', 'TD'].includes(role)).map(({ role, continued = false }) => [role, continued]).slice(0, 3)).toEqual([['Table', true], ['TR', true], ['TD', true]]);
});

test('tracked changes as marked, as accepted and as they were', () => {
  const blocks = [paragraph([run('a'), run('new', { inserted: { author: 'x' } }), run('old', { deleted: { author: 'x' } })])];
  const seen = (markup: 'all' | 'final' | 'original') => { const layout = lay(wordDocument(blocks), { markup });
    return flat(paintPage(layout.context, layout.pages[0]!).scene).flatMap((item) => (item.type === 'text' ? [item.text] : [])).join(''); };
  expect([seen('all'), seen('final'), seen('original')]).toEqual(['anewold', 'anew', 'aold']);
});

test('page borders at a distance from the page or the text, on the pages they are meant for', () => {
  const side = { ...line, space: 4 }, borders = { top: side, bottom: side, left: side, right: side },
    blocks = [paragraph('a'), paragraph('b', { pageBreakBefore: true })];
  const outer = (own: object) => scenes(blocks, { section: { borders: { ...borders, ...own } } }).map((scene) => {
    const all = boxes(scene);
    return all.length ? [Math.min(...all.map((box) => box[0]!)), Math.min(...all.map((box) => box[1]!)),
      Math.max(...all.map((box) => box[2]!)), Math.max(...all.map((box) => box[3]!))] : [];
  });
  expect(outer({ offsetFrom: 'page' })).toEqual([[4, 4, 116, 116], [4, 4, 116, 116]]);
  expect(outer({ offsetFrom: 'text', display: 'first' })).toEqual([[5, 5, 115, 115], []]);
  expect(outer({ offsetFrom: 'page', display: 'notFirst' })).toEqual([[], [4, 4, 116, 116]]);
});

test('a box goes on over what is not seen, and is closed at the end of a page all the same', () => {
  const begins = { type: 'controlStart', block: true, id: 'c' } as unknown as Block, own = { borderTop: line, borderBottom: line };
  const lines = (blocks: readonly Block[]) => scenes(blocks).map((scene) => boxes(scene).filter(([, top, , bottom]) => bottom! - top! < 2).map(([, top]) => top));
  expect(lines([paragraph('a', own), begins, paragraph('b', own)])).toEqual(lines([paragraph('a', own), paragraph('b', own)]));
  const many = Array.from({ length: 12 }, () => paragraph('a', own));
  expect(lines(many.flatMap((one) => [one, begins])).map((page) => page.length)).toEqual([2, 2]);
});

test('page borders made of pictures are drawn by what was loaded for them, and stay away without', () => {
  const side = { style: 'hearts', width: 10, space: 4, color: { rgb: 'ff0000' } }, borders = { top: side, bottom: side, left: side, right: side, offsetFrom: 'page' } as const;
  const drawn = (options: object) => { const layout = lay(wordDocument([paragraph('a')], { section: { borders } }), options); return boxes(paintPage(layout.context, layout.pages[0]!).scene); };
  const all = drawn({ borderArt }), [left, top, right, bottom] = [0, 1, 2, 3].map((k) => (k < 2 ? Math.min : Math.max)(...all.map((box) => box[k]!)));
  expect([left! > 4, left! < 6, top! < 6, right! > 114 && right! < 116, bottom! > 112 && bottom! < 116]).toEqual([true, true, true, true, true]);
  expect(drawn({})).toEqual([]);
});

test('a row of fixed height cuts its text off, and a hidden row is not there if its text is hidden as well', () => { // AcademicLetter_TP10067035.dotx
  const row = (text: string, props: object, own: object = {}) => ({ props, cells: [{ props: {}, content: richText([{ ...paragraph([run(text, own)]), mark: own }]) }] });
  const table = { type: 'table', block: true, columns: [30], props: { layout: 'fixed', cellMargins: { start: 0, end: 0 } },
    rows: [row('one two three', { height: { points: 12, rule: 'exactly' } }), row('hidden', { hidden: true }, { hidden: true }),
    row('last', { hidden: true })] } as unknown as Block;
  const layout = lay(wordDocument([table, paragraph('')])), clips: unknown[] = [], texts: string[] = [];
  const look = (scene: Scene): void => {
    for (const item of scene) {
      if (item.type === 'text') texts.push(item.text);
      if (item.type !== 'group') continue;
      if (item.clip) clips.push(item.clip[2]);
      look(item.items);
    }
  };
  look(paintPage(layout.context, layout.pages[0]!).scene);
  expect(clips).toEqual([['L', 30, 12]]);
  expect(texts.join(' ')).not.toContain('hidden');
  expect(texts.at(-1)).toBe('last');
});

test('a hidden row stays, empty, if the mark of one of its paragraphs is not hidden', () => { // asked of Word 2021
  const row = (text: string, props: object, own: object = {}, mark: object = {}) => ({ props, cells: [{ props: {}, content: richText([{ ...paragraph([run(text, own)]), mark }]) }] });
  const topOfLast = (mark: object): number => {
    const rows = [row('unseen', { hidden: true, height: { points: 20, rule: 'exactly' } }, { hidden: true }, mark), row('last', {})];
    const texts = flat(scenes([{ type: 'table', block: true, columns: [90], props: {}, rows } as unknown as Block, paragraph('')])[0]!).flatMap((item) => (item.type === 'text' ? [{ text: item.text, y: item.y + item.at[1] }] : []));
    expect(texts.map(({ text }) => text)).toEqual(['last']);
    return texts[0]!.y;
  };
  expect(topOfLast({}) - topOfLast({ hidden: true })).toBeCloseTo(20);
});

const inLine = (drawing: object, more: object = {}) =>
  embedded({ type: 'drawing', drawing: { id: '1', name: '', ...drawing }, ...more } as never);
const RED = { type: 'solid', color: { rgb: 'ff0000' } };

test('a rule is as wide as the column between the indents, or a part of it at one side', () => {
  const rule = (more: object, width = 0) =>
    boxes(scenes([paragraph([inLine({ type: 'shape', frame: { x: 0, y: 0, width, height: 2 }, fill: RED },
    { rule: { align: 'right', ...more } })], { indentStart: 20 })])[0]!)[0];
  expect(rule({})).toEqual([30, 10, 110, 12]);
  expect(rule({ percent: 0.5 })).toEqual([70, 10, 110, 12]);
  expect(rule({ align: 'center' }, 20)).toEqual([60, 10, 80, 12]);
});

test('text in shapes is painted where the shape has it, also in the second of two linked boxes', () => {
  const box = (part: number) => inLine({
    type: 'shape', frame: { x: 0, y: 0, width: 50, height: 10 }, body: { insetLeft: 0, insetTop: 0, insetRight: 0,
      insetBottom: 0 }, textFlow: { id: 'f', part },
    ...(part === 0 && { text: richText('one\ntwo') }),
  });
  const texts = flat(scenes([paragraph([box(0)]), paragraph([box(1)])])[0]!).filter((item) => item.type === 'text');
  expect(texts.map(({ text, at, x }) => [text, at[0] + x, Math.floor(at[1] / 10)])).toEqual([['one', 10, 1], ['two', 10, 2]]);
});

test('each text box column is painted in its own place', () => {
  const box = inLine({ type: 'shape', frame: { x: 0, y: 0, width: 90, height: 10 },
    body: { columns: 2, columnGap: 10, insetLeft: 0, insetTop: 0, insetRight: 0, insetBottom: 0 }, text: richText('one\ntwo') });
  const texts = flat(scenes([paragraph([box])])[0]!).filter((item) => item.type === 'text');
  expect(texts.map(({ text, at, x }) => [text, at[0] + x, Math.floor(at[1] / 10)])).toEqual([['one', 10, 1], ['two', 60, 1]]);
});

test('there are bars beside paragraphs that have changed, in tables too', () => {
  const changed = paragraph([run('new', { inserted: { author: 'x' } })]);
  const table = { type: 'table', block: true, columns: [40, 60], props: { layout: 'fixed', cellMargins: { start: 0, end: 0 } },
    rows: [{ props: {}, cells: [{ props: {}, content: richText('x') }, { props: {}, content: { blocks: [changed] } }] }] } as unknown as Block;
  const bars = boxes(scenes([paragraph('a'), changed, table, paragraph('b')])[0]!).filter(([left]) => left! < 0);
  expect(bars.map(([left, top, right, bottom]) => [left, top, right! - left!, bottom! - top!])).toEqual([[-8, 20, 0.75, 10], [-8, 30, 0.75, 10]]);
});

test('the number of a page looks like the result that it stands for if the field says so, and like the field elsewhere', () => { // asked of Word 2021
  const seen = (instruction: string, ...result: Inline[]) => flat(scenes([paragraph([embedded({ type: 'fieldStart', instruction } as never),
    ...result, embedded({ type: 'fieldEnd' } as never)])])[0]!).flatMap((item) => (item.type === 'text' ? [`${item.text} ${item.font.size}`] : []));
  const old = run('9', { size: 16 });
  expect([seen('PAGE \\* MERGEFORMAT', old), seen('PAGE', old), seen(' PAGE \\* CHARFORMAT ', old), seen('PAGE \\* MERGEFORMAT')]).toEqual([['1 16'], ['1 10'], ['1 10'], ['1 10']]);
});
