import { expect, test } from 'vitest';
import type { Drawing, Shape } from '../../core/drawing/model.ts';
import { loadPresets } from '../../core/drawing/geometry/presets.ts';
import { move, setBody, table, textBox } from '../../core/drawing/edit/index.ts';
import { applyAll, type Edit } from '../../core/document/op.ts';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import { encodePng } from '../../core/image/png.ts';
import { caret, select, typeText } from '../../core/text/edit/index.ts';
import { paragraph, plainText, richText, run } from '../../core/text/text.ts';
import { createPresentation } from '../create.ts';
import type { Presentation } from '../model.ts';
import { fitting } from '../layout/index.ts';
import { frameOf, paragraphOf, sheetOf } from '../resolve/index.ts';
import { onSlides, textsOfDrawings } from './context.ts';
import { duplicateDrawings, insertDrawing, insertMedia, insertPictureOn, deleteDrawings } from './drawings.ts';
import { fitEverything, settled } from './settle.ts';
import { find, findNext, formattingOf, indentParagraphs, isOn, linkAt, onTexts, openText, replaceAll, resizeText, setLink, toggleBullets, toggleText } from './text.ts';

const fit = fitting({ fonts: fixedFonts(), presets: await loadPresets() });
const blank = createPresentation(), after = <D>(document: D, { ops }: Pick<Edit<unknown>, 'ops'>): D => applyAll(document, ops);
const list = ['slides', 0, 'shapes'], at = (...indexes: number[]) => ({ drawings: indexes.map((index) => ({ path: [...list, index] })) });
const layout = (name: string): string => Object.keys(blank.layouts).find((id) => blank.layouts[id]!.name === name)!;
const on = (name: string, ...shapes: Drawing[]): Presentation => ({ ...blank, slides: [{ id: '256', layout: layout(name), shapes }] });
const holder = (id: string, type: NonNullable<Shape['placeholder']>['type'], index: number, text = ''): Shape => ({ type: 'shape', id, placeholder: { type, index }, text: richText(text) });
const box = (id: string, text: string, more: Partial<Shape> = {}): Shape => ({ ...textBox({ x: 100, y: 100, width: 100, height: 30 }, text), id, ...more });
const shapesOf = (document: Presentation) => document.slides[0]!.shapes as readonly Shape[];
const says = (document: Presentation, index = 0) => plainText(shapesOf(document)[index]!.text!);

test('a copy of a placeholder is a shape of its own that looks the same', () => {
  const document = on('Title and Content', holder('2', 'title', 0, 'T')), copied = after(document, duplicateDrawings(document, at(0))), [title, copy] = shapesOf(copied);
  expect(copy).not.toHaveProperty('placeholder');
  const sheet = sheetOf(copied, copied.slides[0]!), [a, b] = [frameOf(title!, sheet)!, copy!.frame!];
  expect([b.x - a.x, b.y - a.y, b.width]).toEqual([expect.closeTo(18), expect.closeTo(18), expect.closeTo(a.width)]);
  expect(paragraphOf(copy!, {}, sheet)).toMatchObject(paragraphOf(title!, {}, sheet));
  expect(copy!.body).toMatchObject({ anchor: 'center', fit: { type: 'text' } });
});

test('a full placeholder is emptied, an empty one goes', () => {
  const document = on('Title and Content', holder('2', 'title', 0, 'T'), box('3', 'x'), holder('4', 'object', 1)), edit = deleteDrawings(document, at(0, 1, 2)), left = after(document, edit);
  expect(shapesOf(left)).toHaveLength(1);
  expect(says(left)).toBe('');
  expect(edit.selection).toEqual(at(0));
  expect(shapesOf(after(left, deleteDrawings(left, at(0))))).toEqual([]);
});

test('a connector lets go of a placeholder that is emptied, and holds on to one that is filled', () => {
  const glued: Shape = { type: 'shape', id: '9', frame: { x: 0, y: 0, width: 50, height: 5 }, geometry: { preset: 'line' }, connector: { start: { shape: '2', site: 0 } } };
  const document = on('Title and Content', holder('2', 'title', 0, 'T'), glued);
  expect(shapesOf(after(document, settled(document, deleteDrawings(document, at(0)))))[1]!.connector).toEqual({});
  const empty = on('Title and Content', holder('2', 'object', 1), glued), [filled, joined] = shapesOf(after(empty, insertDrawing(empty, list, table(1, 1, { x: 0, y: 0, width: 50 }))));
  expect(joined!.connector).toEqual({ start: { shape: filled!.id, site: 0 } });
});

test('a layout has one title, and its other places are told apart when they are copied', () => {
  const id = layout('Title and Content'), path = ['layouts', id, 'shapes'], shapes = blank.layouts[id]!.shapes, find = (type: string) => ({ drawings: [{ path: [...path, shapes.findIndex(({ placeholder }) => placeholder?.type === type)] }] });
  const copy = (type: string) => after(blank, duplicateDrawings(blank, find(type))).layouts[id]!.shapes.at(-1)!;
  expect(copy('title')).not.toHaveProperty('placeholder');
  expect(copy('object').placeholder).toMatchObject({ type: 'object' });
  expect(shapes.map(({ placeholder }) => placeholder?.index)).not.toContain(copy('object').placeholder!.index);
});

test('pictures and tables go into empty places for them', () => {
  const document = on('Two Content', holder('2', 'title', 0), holder('3', 'object', 1, 'full'), holder('4', 'object', 2));
  const media = { type: 'image/png', data: encodePng({ width: 40, height: 20, data: new Uint8Array(3200) }) };
  const one = after(document, insertPictureOn(document, list, media)), picture = one.slides[0]!.shapes[2]!;
  expect(picture).toMatchObject({ type: 'picture', placeholder: { type: 'object', index: 2 }, frame: { width: expect.closeTo(408) as number } });
  expect(one.slides[0]!.shapes).toHaveLength(3);
  const two = after(one, insertPictureOn(one, list, media));
  expect(two.slides[0]!.shapes[3]).not.toHaveProperty('placeholder');
  expect(Object.keys(two.media)).toHaveLength(1);
  const tabled = after(document, insertDrawing(document, list, table(2, 2, { x: 0, y: 0, width: 100 })));
  expect(tabled.slides[0]!.shapes[2]).toMatchObject({ type: 'table', placeholder: { index: 2 }, frame: { width: expect.closeTo(408) as number } });
});

// ---- fitting ----

test('a text box grows with what is typed, and connectors and all follow', () => {
  const document = on('Blank', box('2', 'one')), typed = typeText(document, caret([...list, 0, 'text'], 3), ' and quite a bit more than fits');
  const grown = shapesOf(after(document, settled(document, typed, fit)))[0]!.frame!;
  expect(grown.height).toBeGreaterThan(60);
  expect(grown).toMatchObject({ x: 100, y: 100, width: 100 });
  expect(settled(document, move(document, at(0), [5, 5]), fit).ops).toHaveLength(2);
});

test('text that has to stay in its shape shrinks, and is large again when there is less', () => {
  const lines = Array.from({ length: 14 }, (_, i) => `Line ${i}`).join('\n'), document = on('Title and Content', holder('3', 'object', 1, 'x'));
  const path = [...list, 0, 'text'], full = after(document, settled(document, typeText(document, caret(path, 1), lines), fit));
  expect(shapesOf(full)[0]!.body!.fit).toEqual({ type: 'text', scale: expect.any(Number) as number, spacing: 0.8 });
  const empty = after(full, settled(full, typeText(full, select(path, 3, 80), ''), fit));
  expect(shapesOf(empty)[0]!.body).toEqual({ fit: { type: 'text' } });
  expect(fitEverything(full, undefined, fit).ops).toEqual([]);
  expect(shapesOf(after(full, settled(full, setBody(full, at(0), { fit: { type: 'none' } }), fit)))[0]!.body!.fit).toEqual({ type: 'none' });
});

// ---- text ----

test('formatting is judged with what placeholders and table styles say', () => {
  const made = table(2, 1, { x: 0, y: 0, width: 100 }), document = on('Title and Content', holder('2', 'title', 0, 'T'), { ...made, id: '3', table: { ...made.table, rows: made.table.rows.map((row) => ({ ...row, cells: [{ text: richText('c') }] })) } });
  expect(formattingOf(document, select([...list, 0, 'text'], 0, 1)).character.props).toMatchObject({ size: 44 });
  const head = [...list, 1, 'table', 'rows', 0, 'cells', 0, 'text'], body = [...list, 1, 'table', 'rows', 1, 'cells', 0, 'text'];
  expect(formattingOf(document, select(head, 0, 1)).character.props.bold).toBe(true);
  expect(toggleText(document, select(head, 0, 1), 'bold').ops).toEqual([{ path: head, delta: [{ retain: 1, props: { bold: false } }] }]);
  expect(toggleText(document, { anchor: { path: head, offset: 0 }, focus: { path: body, offset: 1 } }, 'italic').ops).toHaveLength(2);
});

test('a command for all text of shapes', () => {
  const document = on('Blank', box('2', 'a'), box('3', 'b')), texts = textsOfDrawings(document, at(0, 1));
  const bold = after(document, { ops: onTexts(document, texts, (selection, context) => toggleText(document, selection, 'bold', context)) });
  expect(shapesOf(bold).map(({ text }) => text!.blocks[0])).toMatchObject([{ content: [{ props: { bold: true } }] }, { content: [{ props: { bold: true } }] }]);
  const larger = after(document, { ops: onTexts(document, texts, (selection, context) => resizeText(document, selection, 1, context)) });
  expect(shapesOf(larger)[1]!.text!.blocks[0]).toMatchObject({ content: [{ props: { size: 20 } }] });
});

test('levels go from 0 to 8, and bullets on and off as the level has them', () => {
  const document = on('Title and Content', holder('2', 'object', 1, 'a'), box('3', 'b')), first = caret([...list, 0, 'text'], 0), free = caret([...list, 1, 'text'], 0);
  expect(indentParagraphs(document, first, -1).ops).toEqual([]);
  expect(shapesOf(after(document, indentParagraphs(document, first, 1)))[0]!.text!.blocks[0]).toMatchObject({ props: { level: 1 } });
  const off = after(document, toggleBullets(document, first)), props = (from: Presentation, index: number) => from && (shapesOf(from)[index]!.text!.blocks[0] as ReturnType<typeof paragraph>).props;
  expect(props(off, 0)).toEqual({ bullet: { type: 'none' }, indentStart: 0, indentFirst: 0 });
  expect(props(after(off, toggleBullets(off, first)), 0)).toEqual({});
  const bulleted = after(document, toggleBullets(document, free));
  expect(props(bulleted, 1)).toMatchObject({ bullet: { text: '•' }, indentStart: 22.5, indentFirst: -22.5 });
  expect(props(after(bulleted, toggleBullets(bulleted, free)), 1)).toEqual({});
  expect(props(after(bulleted, toggleBullets(bulleted, free, { type: 'number', scheme: 'arabicPeriod' })), 1).bullet!.type).toBe('number');
});

test('what is on is asked as it is toggled, and a word gets a link and loses it', () => {
  const document = on('Blank', box('2', 'one two')), word = select([...list, 0, 'text'], 4, 7), bold = after(document, toggleText(document, word, 'bold'));
  expect([isOn(document, word, 'bold'), isOn(bold, word, 'bold'), isOn(bold, select(word.focus.path, 0, 7), 'bold')]).toEqual([false, true, false]);
  const linked = after(document, setLink(document, word, { url: 'https://b' }));
  expect(linkAt(linked, caret(word.focus.path, 5))).toMatchObject({ link: { url: 'https://b' } });
  expect(after(linked, setLink(linked, caret(word.focus.path, 5), null))).toEqual(document);
});

test('a shape without text gets some when it is opened', () => {
  const document = on('Blank', { type: 'shape', id: '2' }), edit = openText(document, [...list, 0])!;
  expect(edit.selection).toEqual(caret([...list, 0, 'text'], 0));
  expect(says(after(document, edit))).toBe('');
  expect(openText(on('Blank', box('2', 'abc')), [...list, 0])).toEqual({ ops: [], selection: caret([...list, 0, 'text'], 3) });
});

test('words are found on all slides in order, in groups, tables and notes, and replaced', () => {
  const group: Drawing = { type: 'group', id: '9', frame: { x: 0, y: 0, width: 1, height: 1 }, inner: { x: 0, y: 0, width: 1, height: 1 }, children: [box('8', 'an Ox')] };
  const document: Presentation = { ...blank, slides: [
    { id: '256', layout: layout('Blank'), shapes: [box('2', 'ox and ox'), group], notes: { shapes: [holder('2', 'body', 1, 'the ox')] } },
    { id: '257', layout: layout('Blank'), shapes: [{ ...box('2', ''), text: { blocks: [paragraph([run('o', { bold: true }), run('x')])] } }] },
  ] };
  expect(find(document, { text: 'ox' }).map(({ path, from }) => `${path.join('/')}:${from}`)).toEqual([
    'slides/0/shapes/0/text:0', 'slides/0/shapes/0/text:7', 'slides/0/shapes/1/children/0/text:3', 'slides/0/notes/shapes/0/text:4', 'slides/1/shapes/0/text:0',
  ]);
  const edit = replaceAll(document, undefined, { text: 'ox' }, { text: 'cow' }, { notes: false }), replaced = after(document, edit);
  expect(edit.count).toBe(4);
  expect(says(replaced)).toBe('cow and cow');
  expect(plainText((replaced.slides[1]!.shapes[0] as Shape).text!)).toBe('cow');
  const visit = (selection: Parameters<typeof findNext>[1], direction: 1 | -1) => findNext(document, selection, { text: 'ox' }, direction)!;
  const second = visit(select([...list, 0, 'text'], 0, 2), 1);
  expect(second.focus).toEqual({ path: [...list, 0, 'text'], offset: 9 });
  expect(visit(second, -1).focus.offset).toBe(2);
  expect(visit(select([...list, 0, 'text'], 0, 2), -1).focus.path[1]).toBe(1);
  expect(visit(select(['slides', 0, 'notes', 'shapes', 0, 'text'], 4, 6), 1).focus.path[1]).toBe(1);
});

test('drags of placeholders begin where the layout has them', () => {
  const document = on('Title and Content', holder('2', 'title', 0, 'T'));
  expect(shapesOf(after(document, move(document, at(0), [10, 0], onSlides(document))))[0]!.frame!.x).toBeCloseTo(76);
});

test('a video has a player beside the animations, also when it is copied, and takes it along when it goes', () => {
  const document = on('Blank'), poster = { type: 'image/png', data: encodePng({ width: 4, height: 2, data: new Uint8Array(32) }) };
  const edit = insertMedia(document, list, { type: 'video/mp4', data: Uint8Array.of(1, 2) }, poster), one = after(document, edit), { shapes: [video], timing } = one.slides[0]!;
  expect(video).toMatchObject({ type: 'picture', media: { kind: 'video', media: expect.stringMatching(/^video\d+\.mp4$/) }, link: { action: 'ppaction://media' } });
  expect(timing!.root!.children).toMatchObject([{ type: 'video', target: { shape: video!.id } }]);
  const two = after(one, duplicateDrawings(one, edit.selection)), players = (of: Presentation) => of.slides[0]!.timing?.root?.children?.map(({ target }) => target?.shape);
  expect(players(two)).toEqual(two.slides[0]!.shapes.map(({ id }) => id));
  const gone = after(two, settled(two, deleteDrawings(two, at(0))));
  expect(players(gone)).toEqual([two.slides[0]!.shapes[1]!.id]);
  expect(after(gone, settled(gone, deleteDrawings(gone, at(0)))).slides[0]!.timing).toBeUndefined();
});
