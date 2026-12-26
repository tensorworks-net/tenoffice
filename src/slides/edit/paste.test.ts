import { expect, test } from 'vitest';
import { addMedia, chart, Draft, pictureFrom, table, textBox } from '../../core/drawing/edit/index.ts';
import { drawnShapes } from '../../core/drawing/diagram-shapes.ts';
import { insertDiagram } from '../../core/drawing/edit/diagram/index.ts';
import { OFFICE_THEME } from '../../core/drawing/office-theme.ts';
import type { DiagramFrame, Drawing, Picture, Shape, TableFrame } from '../../core/drawing/model.ts';
import { applyAll, type Edit } from '../../core/document/op.ts';
import { encodePng } from '../../core/image/png.ts';
import { paragraph, plainText, richText, run } from '../../core/text/text.ts';
import { createPresentation } from '../create.ts';
import type { Presentation, Slide } from '../model.ts';
import { pptx } from '../pptx/index.ts';
import { frameOf, paragraphOf, resolveDrawing, sheetOf } from '../resolve/index.ts';
import { addAnimation, animationsOf } from './animations.ts';
import { EFFECTS, effectOf } from './effects/index.ts';
import { copyDrawings, copySlides } from './clip.ts';
import { selectSlides } from './context.ts';
import { applyDesign, pasteDrawings, pasteSlides } from './paste.ts';

const blank = createPresentation(), after = <D>(document: D, { ops }: Pick<Edit<unknown>, 'ops'>): D => applyAll(document, ops);
const layout = (name: string, { layouts } = blank): string => Object.keys(layouts).find((id) => layouts[id]!.name === name)!;
const holder = (id: string, type: NonNullable<Shape['placeholder']>['type'], index: number, text = ''): Shape => ({ type: 'shape', id, placeholder: { type, index }, text: richText(text) });
const box = (id: string, text: string, more: Partial<Shape> = {}): Shape => ({ ...textBox({ x: 100, y: 100, width: 100, height: 30 }, text), id, ...more });
const deck = (slides: readonly Partial<Slide>[], base = blank): Presentation => ({ ...base, slides: slides.map((slide, i) => ({ id: String(256 + i), layout: layout('Title and Content', base), shapes: [], ...slide })) });
const list = ['slides', 0, 'shapes'], at = (...indexes: number[]) => ({ drawings: indexes.map((index) => ({ path: [...list, index] })) });

// The same presentation in another design: red, in Georgia, with a wide title.
const red: Presentation = (() => {
  const theme = Object.keys(blank.themes)[0]!, [master] = blank.masterOrder;
  return {
    ...blank, themes: { [theme]: { ...blank.themes[theme]!, name: 'Red', colors: { ...OFFICE_THEME.colors, accent1: { rgb: 'FF0000' } }, minor: { latin: 'Georgia', eastAsian: '', complex: '' } } },
    masters: { [master!]: { ...blank.masters[master!]!, background: { fill: { type: 'solid', color: { theme: 'accent1' } } } } },
  };
})();
const png = (color: number) => pictureFrom(encodePng({ width: 4, height: 2, data: new Uint8Array(32).fill(color) }));
const withPicture = (base: Presentation, color: number, name = '/ppt/media/image1.png'): Presentation => ({
  ...base, media: { 'image1.png': { ...png(color), name } }, slides: [{ ...base.slides[0]!, shapes: [...base.slides[0]!.shapes, { type: 'picture', id: '90', frame: { x: 0, y: 0, width: 4, height: 2 }, image: { type: 'image', media: 'image1.png' }, extra: '<a:x r:embed="image|/ppt/media/image1.png"/>' }] }],
});

test('slides go into another presentation and take on its design', () => {
  const clip = copySlides(deck([{}, { shapes: [holder('2', 'title', 0, 'Hi')] }], red), selectSlides(1))!, edit = pasteSlides(deck([{}, {}]), selectSlides(0), clip), pasted = after(deck([{}, {}]), edit);
  expect(clip.content.slides).toHaveLength(1);
  expect(edit.ops).toHaveLength(1);
  expect(edit.selection).toEqual(selectSlides(1));
  expect(pasted.slides).toHaveLength(3);
  expect(pasted.slides[1]!.layout).toBe(layout('Title and Content'));
  expect(pasted.slides[1]!.id).not.toBe('257');
});

test('or keep their own, which comes along once', () => {
  const target = deck([{}]), clip = copySlides(deck([{ shapes: [holder('2', 'title', 0, 'Hi')] }], red), selectSlides(0))!;
  const once = after(target, pasteSlides(target, selectSlides(0), clip, { formatting: 'source' })), twice = after(once, pasteSlides(once, selectSlides(0), clip, { formatting: 'source' }));
  expect([once.masterOrder.length, twice.masterOrder.length, Object.keys(twice.themes).length]).toEqual([2, 2, 2]);
  expect(sheetOf(twice, twice.slides[1]!).theme.name).toBe('Red');
  expect(twice.slides[1]!.layout).toBe(twice.slides[2]!.layout);
  const home = after(target, pasteSlides(target, selectSlides(0), copySlides(target, selectSlides(0))!, { formatting: 'source' }));
  expect(home.masterOrder).toHaveLength(1);
  expect(home.slides[1]!.layout).toBe(home.slides[0]!.layout);
});

test('a layout that is not there comes along, and one with other places gets what fits', () => {
  const own = layout('Two Content'), { [own]: two, ...others } = blank.layouts, [master] = blank.masterOrder, target: Presentation = {
    ...deck([{}]), layouts: others, masters: { [master!]: { ...blank.masters[master!]!, layouts: blank.masters[master!]!.layouts.filter((id) => id !== own) } },
  };
  const source = deck([{ layout: own, shapes: [holder('3', 'object', 1, 'a'), holder('4', 'object', 2, 'b')] }]), pasted = after(target, pasteSlides(target, selectSlides(0), copySlides(source, selectSlides(0))!));
  const added = pasted.slides[1]!.layout;
  expect(pasted.layouts[added]).toEqual({ ...two, master });
  expect(pasted.masters[master!]!.layouts.at(-1)).toBe(added);
  const renamed: Presentation = { ...target, layouts: { ...others, [layout('Title Only')]: { ...others[layout('Title Only')]!, name: 'Two Content' } } };
  const moved = after(renamed, pasteSlides(renamed, selectSlides(0), copySlides(source, selectSlides(0))!)).slides[1]!;
  expect(moved.shapes.map(({ placeholder, frame }) => [placeholder?.type, frame?.width])).toEqual([['object', expect.closeTo(408)], ['object', expect.closeTo(408)], ['title', undefined]]);
});

test('files come along under a name of their own, also in kept XML, and only once', () => {
  const source = withPicture(deck([{}]), 200), target = withPicture(deck([{}]), 7), clip = copySlides(source, selectSlides(0))!;
  const pasted = after(target, pasteSlides(target, selectSlides(0), clip)), picture = pasted.slides[1]!.shapes[0] as Picture, medium = pasted.media[picture.image.media!]!;
  expect(medium.data).toEqual(png(200).data);
  expect(medium.name).toMatch(/^\/ppt\/media\/\d+\.png$/);
  expect(picture.extra).toBe(`<a:x r:embed="image|${medium.name}"/>`);
  expect(Object.keys(after(pasted, pasteSlides(pasted, selectSlides(0), clip)).media)).toHaveLength(2);
  expect(Object.keys(copySlides(deck([{}, {}]), selectSlides(1))!.content.media)).toEqual([]);
  const tagged = deck([{ extra: '<p:cSld><p:custDataLst><p:tags r:id="tags|/ppt/tags/tag1.xml"/></p:custDataLst></p:cSld>' }]);
  expect(after(target, pasteSlides(target, selectSlides(0), copySlides(tagged, selectSlides(0))!)).slides[1]!.extra).toBe('<p:cSld><p:custDataLst/></p:cSld>');
});

test('links lead to the slides that came along, or to those there if it is the same document', () => {
  const link = (anchor: string): Shape => ({ type: 'shape', id: anchor, link: { anchor } }), source = deck([{ shapes: [link('257'), link('258')] }, {}, {}]);
  const anchors = (into?: string) => { const pasted = after(source, pasteSlides(source, selectSlides(2), copySlides(source, selectSlides(0, 1), 'me')!, into ? { into } : {})); return [pasted.slides[3]!.shapes.map((shape) => shape.link?.anchor), pasted.slides[4]!.id]; };
  const [same, id] = anchors('me');
  expect(same).toEqual([id, '258']);
  const [other, now] = anchors('another');
  expect(other).toEqual([now, undefined]);
});

test('slides of another size are fitted', () => {
  const small: Presentation = { ...deck([{ shapes: [box('2', 'x')] }]), width: 480, height: 360 }, target = deck([{}]);
  const [shape] = after(target, pasteSlides(target, selectSlides(0), copySlides(small, selectSlides(0))!)).slides[1]!.shapes;
  expect(shape!.frame).toMatchObject({ x: 270, y: 150, width: 150, height: 45 });
});

test('comments come with their authors', () => {
  const comment = { id: '1.4', author: '1', text: richText('c') }, source: Presentation = { ...deck([{ comments: [comment, { ...comment, id: '1.5', parent: '1.4' }] }]), commentAuthors: { 1: { name: 'Ann' } } };
  const target: Presentation = { ...deck([{}]), commentAuthors: { 1: { name: 'Bob' }, 2: { name: 'Ann' } } }, { comments } = after(target, pasteSlides(target, selectSlides(0), copySlides(source, selectSlides(0))!)).slides[1]!;
  expect(comments!.map(({ author }) => author)).toEqual(['2', '2']);
  expect(comments![1]!.parent).toBe(comments![0]!.id);
  expect(comments![0]!.id).toMatch(/^2\.\d+$/);
});

// ---- shapes ----

test('shapes are pasted beside themselves, or where they were on another slide', () => {
  const document = deck([{ shapes: [box('2', 'x')] }, {}]), clip = copyDrawings(document, at(0))!, places = (from: Presentation, index = 0) => from.slides[index]!.shapes.map(({ frame }) => frame!.x);
  const once = after(document, pasteDrawings(document, list, clip)), twice = after(once, pasteDrawings(once, list, clip));
  expect(places(twice)).toEqual([100, 112, 124]);
  expect(places(after(document, pasteDrawings(document, ['slides', 1, 'shapes'], clip)), 1)).toEqual([100]);
  expect(places(after(document, pasteDrawings(document, list, clip, { at: [300, 300] })))).toEqual([100, 250]);
});

test('out of a group they stand where they were seen, with what the show does with them', () => {
  const group: Drawing = { type: 'group', id: '5', frame: { x: 100, y: 0, width: 200, height: 200 }, inner: { x: 0, y: 0, width: 100, height: 100 }, children: [box('6', 'x', { frame: { x: 10, y: 10, width: 20, height: 20 } })] };
  const document = deck([{ shapes: [group, box('7', 'y')] }, {}]), animated = after(document, addAnimation(document, at(0, 1), { effect: EFFECTS.entrance.fade })), inner = { drawings: [{ path: [...list, 0, 'children', 0] }] };
  const all = after(animated, addAnimation(animated, inner, { effect: EFFECTS.entrance.fly })), pasted = after(all, pasteDrawings(all, ['slides', 1, 'shapes'], copyDrawings(all, inner)!)), [shape] = pasted.slides[1]!.shapes;
  expect(shape!.frame).toEqual({ x: 120, y: 20, width: 40, height: 40 });
  expect(animationsOf(pasted, ['slides', 1]).map(({ shape, node }) => [shape, effectOf(node)?.key])).toEqual([[shape!.id, 'fly']]);
  expect(pasted.slides[1]!.timing!.builds).toMatchObject([{ shape: shape!.id }]);
});

test('a placeholder fills an empty one, or is a text box that looks the same', () => {
  const document = deck([{ shapes: [holder('2', 'title', 0, 'Hi')] }, { shapes: [holder('2', 'title', 0)] }, {}]), clip = copyDrawings(document, at(0))!;
  const { shapes: [filled, ...more] } = after(document, pasteDrawings(document, ['slides', 1, 'shapes'], clip)).slides[1]!;
  expect(filled).toMatchObject({ placeholder: { type: 'title' }, text: richText('Hi') });
  expect(filled).not.toHaveProperty('frame');
  expect(more).toEqual([]);
  const free = after(document, pasteDrawings(document, ['slides', 2, 'shapes'], clip)), [shape] = free.slides[2]!.shapes as Shape[], sheet = sheetOf(document, document.slides[0]!);
  expect(shape).not.toHaveProperty('placeholder');
  expect(paragraphOf(shape!, {}, sheetOf(free, free.slides[2]!))).toMatchObject(paragraphOf(document.slides[0]!.shapes[0] as Shape, {}, sheet));
  expect(shape!.frame).toEqual(frameOf(document.slides[0]!.shapes[0]!, sheet));
});

test('source formatting says what the theme said where they were', () => {
  const { fill: _, line: __, ...plain } = box('2', 'x'), styled: Shape = { ...plain, style: { fill: { index: 1, color: { theme: 'accent1', changes: [['lumMod', 0.5]] } }, line: { index: 2, color: { theme: 'accent1' } }, effect: { index: 0 }, font: { role: 'minor', color: { theme: 'lt1' } } } };
  const made: TableFrame = { ...table(2, 1, { x: 0, y: 200, width: 100 }), id: '3' }, source = deck([{ shapes: [styled, made, { ...chart({ plots: [], series: [], axes: [] }, { x: 0, y: 0, width: 9, height: 9 }), id: '4' }] }], red), target = deck([{}]), clip = copyDrawings(source, at(0, 1, 2))!;
  const kept = after(target, pasteDrawings(target, list, clip, { formatting: 'source' })), [shape, grid, graph] = kept.slides[0]!.shapes as [Shape, TableFrame, Extract<Drawing, { type: 'chart' }>];
  expect(shape.fill).toEqual({ type: 'solid', color: { rgb: 'FF0000', changes: [['lumMod', 0.5]] } });
  expect(shape.line).toMatchObject({ fill: { color: { rgb: 'FF0000' } } });
  expect(shape).not.toHaveProperty('style');
  expect(paragraphOf(shape, {}, sheetOf(kept, kept.slides[0]!)).character).toMatchObject({ font: { latin: 'Georgia' }, color: { rgb: 'FFFFFF' } });
  expect(/accent1"|\+mn-/.test(JSON.stringify([shape, grid]))).toBe(false);
  expect(kept.tableStyles[grid.table.style!]!.parts.firstRow!.fill).toEqual({ type: 'solid', color: { rgb: 'FF0000' } });
  expect(graph.chart.theme!.colors!.accent1).toEqual({ rgb: 'FF0000' });
  const taken = after(target, pasteDrawings(target, list, clip)).slides[0]!.shapes;
  expect(resolveDrawing(taken[0]!, sheetOf(target, target.slides[0]!))).toMatchObject({ style: styled.style });
  expect(after(source, pasteDrawings(source, list, clip, { formatting: 'source' })).slides[0]!.shapes[3]).toMatchObject({ style: styled.style });
});

test('defaults of the text elsewhere do not come through', () => {
  const slanted: Presentation = { ...deck([{}]), defaultText: { levels: [{ character: { italic: true, spacing: 3 }, paragraph: { spaceAfter: 9 } }] } }, plain = deck([{ shapes: [holder('2', 'title', 0, 'T'), box('3', 'x'), holder('4', 'footer', 11, 'F')] }], red);
  const pasted = after(slanted, pasteSlides(slanted, selectSlides(0), copySlides(plain, selectSlides(0))!, { formatting: 'source' })), sheet = sheetOf(pasted, pasted.slides[1]!);
  for (const [i, shape] of (pasted.slides[1]!.shapes as readonly Shape[]).entries()) {
    const { character = {}, paragraph: { spaceAfter } = {} } = paragraphOf(shape, {}, sheet), before = paragraphOf(plain.slides[0]!.shapes[i] as Shape, {}, sheetOf(plain, plain.slides[0]!));
    expect([character.italic, character.spacing, spaceAfter].filter(Boolean), shape.name).toEqual([]);
    expect(character.size).toBe(before.character!.size);
  }
  const [alone] = after(slanted, pasteDrawings(slanted, list, copyDrawings(plain, at(1))!, { formatting: 'source' })).slides[0]!.shapes;
  expect((alone as Shape).listStyle!.levels[0]!.character).toMatchObject({ italic: false, spacing: 0 });
  // Not said without need: nothing there would have changed it.
  expect((alone as Shape).listStyle!.levels[0]!.character).not.toHaveProperty('strike');
});

test('a design of another presentation', () => {
  const document = deck([{ shapes: [holder('2', 'title', 0, 'T')] }, { layout: layout('Title Slide') }]), designed = after(document, applyDesign(document, selectSlides(), red));
  expect(designed.masterOrder).toHaveLength(1);
  expect(Object.keys(designed.themes)).toHaveLength(1);
  expect(designed.slides.map((slide) => [sheetOf(designed, slide).theme.name, designed.layouts[slide.layout]!.name])).toEqual([['Red', 'Title and Content'], ['Red', 'Title Slide']]);
  expect(designed.slides[0]!.shapes).toEqual(document.slides[0]!.shapes);
  const one = after(document, applyDesign(document, selectSlides(1), red));
  expect(one.slides.map((slide) => sheetOf(one, slide).theme.name)).toEqual([blank.themes[Object.keys(blank.themes)[0]!]!.name, 'Red']);
  expect(applyDesign(one, selectSlides(1), red).ops).toEqual([]);
});

test('a picture bullet and a picture in a layout come along too', () => {
  const target = deck([{}]), draft = new Draft(deck([{ shapes: [{ ...box('2', ''), text: richText([paragraph([run('x')], { bullet: { type: 'picture', picture: 'b.png' } })]) }] }]));
  draft.set(['media', 'b.png'], png(9));
  draft.set(['layouts', layout('Title and Content'), 'background'], { fill: { type: 'image', media: addMedia(draft, png(30)) } });
  const pasted = after(target, pasteSlides(target, selectSlides(0), copySlides(draft.document, selectSlides(0))!, { formatting: 'source' }));
  expect(Object.keys(pasted.media)).toHaveLength(2);
  expect(plainText((pasted.slides[1]!.shapes[0] as Shape).text!)).toBe('x');
  expect(pasted.media[(pasted.layouts[pasted.slides[1]!.layout]!.background as { fill: { media: string } }).fill.media]).toBeDefined();
});

test('SmartArt that was pasted with its own design keeps it in the file, and when it is edited there', async () => {
  const point = (text: string) => ({ id: `{${text}}`, level: 0, text: richText(text) }), start = deck([{}], red), { ops } = insertDiagram(start, list, { x: 50, y: 50, width: 400, height: 200 }, { layout: 'process1' }, [point('One'), point('Two')]);
  const source = await pptx.read!(await pptx.write!(after(start, { ops }))), target = deck([{}]), saved = async (document: Presentation) => await pptx.read!(await pptx.write!(document));
  const back = await saved(after(target, pasteDrawings(target, list, copyDrawings(source, at(0))!, { formatting: 'source' }))), path = [...list, 0];
  const looks = (document: Presentation) => (drawnShapes(document.slides[0]!.shapes[0] as DiagramFrame) as Shape[]).flatMap(({ fill, text }) => (text && plainText(text) ? [[plainText(text), fill]] : []));
  const ofRed = { type: 'solid', color: expect.objectContaining({ rgb: 'FF0000' }) };
  expect(looks(back)).toEqual([['One', ofRed], ['Two', ofRed]]);
  expect(looks(await saved(applyAll(back, [{ path: [...path, 'content', 'points', 1, 'text'], delta: [{ insert: 'And ' }] }])))).toEqual([['One', ofRed], ['And Two', ofRed]]);
});
