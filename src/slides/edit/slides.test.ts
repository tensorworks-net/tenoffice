import { expect, test } from 'vitest';
import type { Drawing, Shape } from '../../core/drawing/model.ts';
import { applyAll, type Edit } from '../../core/document/op.ts';
import { encodePng } from '../../core/image/png.ts';
import { paragraph, plainText, richText, run } from '../../core/text/text.ts';
import { createPresentation } from '../create.ts';
import type { Presentation, Slide } from '../model.ts';
import { frameOf, sheetOf } from '../resolve/index.ts';
import { repair } from './check.ts';
import { selectSlides } from './context.ts';
import { editPresentation } from './editor.ts';
import { NOWHERE } from './placeholders.ts';
import { addSection, moveSection, removeAllSections, removeSection, renameSection } from './sections.ts';
import { removeShow, setShow } from './shows.ts';
import { addSlide, duplicateSlides, hideSlides, moveSlides, deleteSlides, resetSlides, setSlideLayout } from './slides.ts';

const blank = createPresentation();
const layout = (name: string): string => Object.keys(blank.layouts).find((id) => blank.layouts[id]!.name === name)!;
const after = <D>(document: D, { ops }: Edit<unknown>): D => applyAll(document, ops);
const holder = (id: string, type: NonNullable<Shape['placeholder']>['type'], index: number | undefined, text = '', more: Partial<Shape> = {}): Shape =>
  ({ type: 'shape', id, name: `${type} ${id}`, placeholder: { type, ...(index !== undefined && { index }) }, text: richText(text), ...more });

// Slides called a, b, c… with the sections given as 'ab|c'.
function deck(names: string): Presentation {
  const slides = [...names.replaceAll('|', '')].map((id): Slide => ({ id, layout: layout('Blank'), shapes: [] }));
  return { ...blank, slides, ...(names.includes('|') && { sections: names.split('|').map((ids, i) => ({ id: `${i}`, name: `S${i}`, slides: [...ids] })) }) };
}
function read({ slides, sections }: Presentation): string {
  const order = slides.map(({ id }) => (id.length === 1 ? id : '.')).join('');
  if (!sections) return order;
  expect(sections.flatMap((section) => section.slides)).toEqual(slides.map(({ id }) => id));
  return sections.map((section) => section.slides.map((id) => (id.length === 1 ? id : '.')).join('')).join('|');
}

test('a new slide follows the selected one, with the placeholders of its layout', () => {
  const edit = addSlide(blank, selectSlides(0)), made = after(blank, edit).slides[1]!;
  expect(blank.layouts[made.layout]!.name).toBe('Title and Content');
  expect(made.shapes.map((shape) => [shape.name, shape.placeholder])).toEqual([['Title 1', { type: 'title' }], ['Content Placeholder 2', { type: 'object', index: 1 }]]);
  expect(edit.selection).toEqual(selectSlides(1));
  expect(after(blank, addSlide(blank, { slides: [] }, { layout: layout('Picture with Caption') })).slides[1]!.shapes[1]).not.toHaveProperty('text');
});

test('dates, footers and numbers come along where the layout or master wants them', () => {
  const id = layout('Title Only'), shapes = blank.layouts[id]!.shapes.map((shape) => (shape.placeholder?.type === 'footer' ? { ...shape, text: richText('Us') } as Drawing : shape));
  const document: Presentation = { ...blank, layouts: { ...blank.layouts, [id]: { ...blank.layouts[id]!, shapes, headerFooter: { date: false } } } };
  const made = after(document, addSlide(document, selectSlides(0), { layout: id })).slides[1]!;
  expect(made.shapes.map((shape) => shape.placeholder!.type)).toEqual(['title', 'footer', 'slideNumber']);
  expect(plainText((made.shapes[1] as Shape).text!)).toBe('Us');
});

test('new slides, copies and what is moved are in the section of the slide before', () => {
  const document = deck('ab|cd');
  expect(read(after(document, addSlide(document, selectSlides(1))))).toBe('ab.|cd');
  expect(read(after(document, duplicateSlides(document, selectSlides(0, 2))))).toBe('ab|c..d');
  expect(read(after(document, moveSlides(document, selectSlides(0), 3)))).toBe('b|cad');
  expect(read(after(document, moveSlides(document, selectSlides(0), 2)))).toBe('ba|cd');
  expect(read(after(document, moveSlides(document, selectSlides(0), 2, 1)))).toBe('b|acd');
  expect(read(after(document, moveSlides(document, selectSlides(3), 0)))).toBe('dab|c');
  expect(read(after(document, deleteSlides(document, selectSlides(1, 2))))).toBe('a|d');
});

test('slides that stood apart are moved together, each only once', () => {
  const document = deck('abcdef'), edit = moveSlides(document, selectSlides(0, 2, 5), 4);
  expect(read(after(document, edit))).toBe('bdacfe');
  expect(edit.selection).toEqual(selectSlides(2, 3, 4));
  expect(edit.ops).toHaveLength(3);
  expect(moveSlides(document, selectSlides(1, 2), 2).ops).toEqual([]);
});

test('sections are made, joined and moved with their slides', () => {
  const plain = deck('abcd'), made = after(plain, addSection(plain, selectSlides(2), 'New'));
  expect(made.sections!.map(({ name, slides }) => [name, slides.join('')])).toEqual([['Default Section', 'ab'], ['New', 'cd']]);
  const document = deck('ab|cd|e');
  expect(read(after(document, addSection(document, selectSlides(3))))).toBe('ab|c|d|e');
  expect(read(after(document, removeSection(document, { slides: [] }, 1)))).toBe('abcd|e');
  expect(read(after(document, removeSection(document, { slides: [] }, 0)))).toBe('abcd|e');
  expect(read(after(document, removeSection(document, { slides: [] }, 1, true)))).toBe('ab|e');
  expect(read(after(document, moveSection(document, { slides: [] }, 0, 3)))).toBe('cd|e|ab');
  expect(moveSection(document, selectSlides(0), 0, 2).selection).toEqual(selectSlides(2));
  expect(renameSection(document, undefined, 1, 'x').ops).toEqual([{ path: ['sections', 1, 'name'], set: 'x' }]);
});

test('whoever removes the last section, or all of them, leaves the one that someone else makes at the same moment', () => {
  const start: Presentation = { ...deck('abcd'), sections: [{ id: '0', name: 'Old', slides: [...'abcd'] }] };
  const listed = ({ sections }: Presentation): unknown => sections!.map(({ name, slides }) => [name, slides.join('')]);
  for (const { ops } of [removeSection(start, { slides: [] }, 0), removeAllSections(start, undefined)]) {
    const [one, other] = [1, 2].map((client) => editPresentation(start, { client }));
    one!.apply(ops);
    expect(listed(one!.document)).toEqual([]);
    other!.apply(addSection(start, selectSlides(2), 'New').ops);
    const gone = one!.changes();
    one!.merge(other!.changes());
    other!.merge(gone);
    expect(one!.document).toEqual(other!.document);
    expect(listed(one!.document)).toEqual([['New', 'cd']]);
    expect(listed(after(one!.document, { ops: repair(one!.document), selection: undefined }))).toEqual([['New', 'abcd']]); // as its file says it
  }
});

test('a copy has ids of its own for itself and its comments', () => {
  const text = richText('x'), comments = [{ id: '0.4', author: '0', text }, { id: '0.7', author: '0', text, parent: '0.4' }, { id: '{A}', author: '{B}', text }];
  const document: Presentation = { ...blank, slides: [{ ...blank.slides[0]!, comments }] }, copy = after(document, duplicateSlides(document, selectSlides(0))).slides[1]!;
  expect(copy.comments![0]!.id).toMatch(/^0\.\d+$/);
  expect(copy.comments![1]!.parent).toBe(copy.comments![0]!.id);
  expect(new Set([...comments, ...copy.comments!].map(({ id }) => id)).size).toBe(6);
  expect(copy.comments![2]!.id).toMatch(/^\{[\dA-F-]{36}\}$/);
  expect(copy.id).not.toBe('256');
  expect(copy.shapes).toBe(document.slides[0]!.shapes);
});

test('hiding goes for all, unless all are hidden', () => {
  const document = deck('ab'), hidden = after(document, hideSlides(document, selectSlides(0)));
  expect(after(hidden, hideSlides(hidden, selectSlides(0, 1))).slides.map((slide) => slide.hidden)).toEqual([true, true]);
  expect(hideSlides(hidden, selectSlides(0)).ops).toEqual([{ path: ['slides', 0, 'hidden'], set: undefined }]);
});

// ---- layouts ----

const onSlide = (name: string, ...shapes: Drawing[]): Presentation => ({ ...blank, slides: [{ id: '256', layout: layout(name), shapes }] });
const changed = (document: Presentation, name: string): Slide => after(document, setSlideLayout(document, selectSlides(0), layout(name))).slides[0]!;
const places = (slide: Slide): string => slide.shapes.map((shape) => `${shape.type === 'shape' && shape.text ? plainText(shape.text) : `(${shape.type})`}:${shape.placeholder?.type ?? ''}${shape.placeholder?.index ?? ''}`).join(' ');

test('contents go to the places of another layout in order, its own kind first', () => {
  const two = onSlide('Two Content', holder('1', 'title', undefined, 'T'), holder('2', 'object', 1, 'left'), holder('3', 'object', 2, 'right'));
  expect(places(changed(two, 'Comparison'))).toBe('T:title left:object2 right:object4 :body1 :body3');
  expect(places(changed(onSlide('Title Slide', holder('1', 'centeredTitle', undefined, 'T'), holder('2', 'subtitle', 1, 'sub')), 'Title and Content'))).toBe('T:title sub:object1');
});

test('what is full and has no place stays where it was, what is empty goes', () => {
  const document = onSlide('Two Content', holder('1', 'title', undefined), holder('2', 'object', 1, 'left'), holder('3', 'object', 2));
  const slide = changed(document, 'Blank');
  expect(places(slide)).toBe(`left:object${NOWHERE}`);
  expect(slide.shapes[0]!.frame).toEqual(frameOf(document.slides[0]!.shapes[1]!, sheetOf(document, document.slides[0]!)));
  const back = changed({ ...document, slides: [slide] }, 'Title and Content');
  expect(places(back)).toBe('left:object1 :title');
  expect(back.shapes[0]).not.toHaveProperty('frame');
});

test('the same layout again puts everything back in its place, and brings back what was deleted', () => {
  const slide = changed(onSlide('Two Content', holder('3', 'object', 2, 'right', { frame: { x: 1, y: 2, width: 3, height: 4 } })), 'Two Content');
  expect(places(slide)).toBe('right:object2 :title :object1');
  expect(slide.shapes[0]).not.toHaveProperty('frame');
});

test('a picture fills its place or fits in it', () => {
  const media = { a: { type: 'image/png', data: encodePng({ width: 400, height: 100, data: new Uint8Array(400 * 100 * 4) }) } };
  const document = { ...onSlide('Title and Content', { type: 'picture', id: '2', placeholder: { type: 'object', index: 1 }, image: { type: 'image', media: 'a' } }), media };
  const inside = changed(document, 'Two Content').shapes[0]!, filling = changed(document, 'Picture with Caption').shapes[0]!;
  expect(inside.frame!.width / inside.frame!.height).toBeCloseTo(4);
  expect(filling.frame!.width).toBeCloseTo(6172200 / 12700);
  expect(filling).toMatchObject({ image: { crop: { top: 0, bottom: 0 } } });
});

test('reset takes away what placeholders say of their looks, and keeps what is written', () => {
  const text = { blocks: [paragraph([run('a', { bold: true, language: 'de' }), run('b', { link: { url: 'x' } })], { level: 1, align: 'center' })] };
  const document = onSlide('Title and Content', holder('1', 'title', undefined, 'T'), { ...holder('2', 'object', 1), text, fill: { type: 'none' }, body: { wrap: false }, frame: { x: 0, y: 0, width: 9, height: 9 } }, { type: 'shape', id: '3', fill: { type: 'none' } });
  const [, content, free] = after(document, resetSlides(document, selectSlides(0))).slides[0]!.shapes;
  expect(content).toEqual({ ...holder('2', 'object', 1), body: {}, text: { blocks: [paragraph([run('a', { language: 'de' }), run('b', { link: { url: 'x' } })], { level: 1 })] } });
  expect(free).toBe(document.slides[0]!.shapes[2]);
});

test('a show has slides under a name, changed one by one, and loses those that are deleted', () => {
  const document: Presentation = { ...blank, slides: ['256', '257', '258'].map((id) => ({ id, layout: layout('Blank'), shapes: [] })) };
  const one = after(document, setShow(document, undefined, { name: 'Short', slides: ['258', '256', '9'] })), [show] = one.customShows!;
  expect(show).toMatchObject({ name: 'Short', slides: ['258', '256'] });
  expect(setShow(one, undefined, { slides: ['258', '257', '256'] }, show!.id).ops).toEqual([{ path: ['customShows', 0, 'slides'], at: 1, remove: 0, insert: ['257'] }]);
  expect(after(one, deleteSlides(one, selectSlides(2))).customShows![0]!.slides).toEqual(['256']);
  expect(after(one, removeShow(one, undefined, show!.id)).customShows).toEqual([]);
  const chosen = { ...one, show: { loop: true, slides: { show: show!.id } } };
  expect(after(chosen, removeShow(chosen, undefined, show!.id)).show).toEqual({ loop: true });
});
