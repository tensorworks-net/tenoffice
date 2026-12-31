import { expect, test } from 'vitest';
import { tinyFont } from '../../../test/tiny-font.ts';
import { loadPresets } from '../../core/drawing/geometry/presets.ts';
import type { Drawing, Shape } from '../../core/drawing/model.ts';
import { painters } from '../../core/drawing/paint/testing.ts';
import { fontsFor } from '../../core/fonts/document-fonts.ts';
import { fileFonts, readFonts } from '../../core/fonts/files/index.ts';
import { rectPath, type GroupItem, type PathData, type Scene, type TextItem } from '../../core/paint/scene.ts';
import { embedded, paragraph, richText, run, type Block } from '../../core/text/text.ts';
import type { WordLayout } from './layout.ts';
import { paintPage } from './paint.ts';
import { lay, wordDocument, type Parts } from './testing.ts';

const SHADOW = { outerShadow: { color: { rgb: '000000' }, blur: 4, distance: 3, direction: 45 } };
const frame = (width: number, height: number) => ({ x: 0, y: 0, width, height });
const shape = (id: string, text = 'in it'): Drawing => ({ type: 'shape', id, frame: frame(40, 20), fill: { type: 'solid', color: { rgb: 'ff0000' } },
  effects: SHADOW, text: richText(text) }) as unknown as Drawing;
const picture: Drawing = { type: 'picture', id: 'picture', frame: frame(20, 20), image: { type: 'image', media: 'm' }, effects: SHADOW } as unknown as Drawing;
const group: Drawing = { type: 'group', id: 'group', frame: frame(40, 20), inner: frame(40, 20), children: [shape('child')] } as unknown as Drawing;
const placed = (drawing: Drawing, anchor?: object) => embedded({ type: 'drawing', drawing, ...(anchor && { anchor }) } as never);
const BESIDE = { x: { relativeTo: 'column', offset: 60 }, y: { relativeTo: 'paragraph', offset: 0 }, wrap: 'square' };

// The items of drawings by their names, and how far down each is.
function drawn(layout: WordLayout, page = 0): Map<string, { readonly item: GroupItem; readonly y: number }> {
  const found = new Map<string, { item: GroupItem; y: number }>();
  const look = (scene: Scene, top: number): void => {
    for (const item of scene) {
      if (item.type !== 'group') continue;
      const y = top + (item.transform?.[5] ?? 0), { id } = (item.source ?? {}) as Partial<Drawing>;
      if (id) found.set(id, { item, y });
      look(item.items, y);
    }
  };
  look(paintPage(layout.context, layout.pages[page]!).scene, 0);
  return found;
}
const edited = (layout: WordLayout, at: number, block: Block): WordLayout =>
  layout.update({ ...layout.document, body: { blocks: layout.document.body.blocks.with(at, block) } }).finish();
const texts = (scene: Scene): string[] => scene.flatMap((item) => (item.type === 'group' ? texts(item.items) : item.type === 'text' ? [item.text] : []));

const BLOCKS = [paragraph('above'), paragraph([placed(shape('beside'), BESIDE), run('text')]), paragraph([placed(shape('inline')), placed(picture)]),
  paragraph([placed(group)])];
const names = ['beside', 'child', 'group', 'inline', 'picture'];

test('drawings are the same items after a letter is typed above them, though they have moved', () => {
  const before = lay(wordDocument(BLOCKS)), after = edited(before, 0, paragraph('above, and now a second line of it')), old = drawn(before), now = drawn(after);
  expect([...now.keys()].toSorted()).toEqual(names);
  expect(names.filter((name) => now.get(name)!.item === old.get(name)!.item)).toEqual(names);
  expect(names.map((name) => now.get(name)!.y - old.get(name)!.y)).toEqual([10, 10, 10, 10, 10]);
});

test('and after a letter is typed in the paragraph beside them', () => {
  const before = lay(wordDocument(BLOCKS)), [first, second] = BLOCKS[2]!.content as [never, never];
  let after = edited(before, 1, { ...BLOCKS[1]!, content: [...BLOCKS[1]!.content, run('s')] });
  after = edited(after, 2, paragraph([run('a'), first, second]));
  const old = drawn(before), now = drawn(after);
  expect(names.filter((name) => now.get(name)!.item === old.get(name)!.item)).toEqual(names);
});

test('only the one that is edited is drawn again', () => {
  const before = lay(wordDocument(BLOCKS)), after = edited(before, 1, paragraph([placed(shape('beside', 'new'), BESIDE), run('text')]));
  const old = drawn(before), now = drawn(after);
  expect(names.filter((name) => now.get(name)!.item !== old.get(name)!.item)).toEqual(['beside']);
  expect(texts(now.get('beside')!.item.items).join(' ')).toBe('new');
});

test('one that says which page it is on, in another even, says so on every page', () => {
  const start = embedded({ type: 'fieldStart', instruction: ' PAGE ' } as never), end = embedded({ type: 'fieldEnd' } as never);
  const inner = { ...shape('inner'), text: { blocks: [paragraph([start, run('?'), end])] } } as unknown as Drawing;
  const outer = { ...shape('outer'), frame: frame(80, 40), text: { blocks: [paragraph([placed(inner)])] } } as unknown as Drawing;
  const parts: Parts = { headers: { h: { blocks: [paragraph([placed(outer)])] } }, section: { headers: { default: 'h' } } };
  const layout = lay(wordDocument([paragraph('a'), paragraph('b', { pageBreakBefore: true })], parts)).finish();
  expect([0, 1].map((page) => texts(drawn(layout, page).get('outer')!.item.items).join(' '))).toEqual(['1', '2']);
  expect(drawn(edited(layout, 0, paragraph('c')), 0).get('outer')!.item).toBe(drawn(layout, 0).get('outer')!.item);
});

// ---- the text in a shape ----

test('old WordArt draws a missing font as Arial, even when a different alternative is named', async () => {
  const presets = await loadPresets();
  const installed = fileFonts(['Liberation Sans', 'Carlito', 'Caladea', 'House'].flatMap((family, i) =>
    readFonts(tinyFont({ family, wider: i * 100 }))), { likeOffice: false });
  const paths = (scene: Scene): PathData[] => scene.flatMap((item) => item.type === 'group' ? paths(item.items) : item.type === 'path' ? [item.path] : []);
  const painted = (latin: string, fromWordArt = true, writer = false): PathData[] => {
    const art: Shape = { type: 'shape', id: 'art', frame: frame(60, 20), text: richText([paragraph([run('AV', { font: { latin } })])]),
      body: { warp: { preset: 'textPlain' }, fullLines: true, fromWordArt } };
    const doc = wordDocument([paragraph([placed(art)])], {
      fonts: { Missing: { family: 'roman' }, Other: { alternative: 'House' }, Own: { embedded: { regular: 'f' } } },
      media: { f: { type: 'font/ttf', data: tinyFont({ wider: 400 }) } }, ...(writer && { settings: { textRules: 'writer' } }),
    });
    return paths(drawn(lay(doc, { presets, fonts: fontsFor(doc, installed) })).get('art')!.item.items);
  };
  const arial = painted('Arial'), house = painted('House');
  expect(arial.length).toBeGreaterThan(0);
  expect(painted('Missing')).toEqual(arial);
  expect(painted('Other')).toEqual(arial);
  expect(house).not.toEqual(arial);
  expect(painted('Own')).not.toEqual(arial);
  expect(painted('Missing', false)).toEqual(painted('Cambria'));
  expect(painted('Other', true, true)).toEqual(house);
});

// Its lines, without margins at the sides, and with 2 points above and below.
function textIn(body: object, text: Block[], height = 34, more: Partial<Shape> = {}): GroupItem {
  const own = { ...shape('own'), frame: frame(40, height), line: { fill: { type: 'none' } }, text: richText(text),
    body: { insetLeft: 0, insetTop: 2, insetRight: 0, insetBottom: 2, ...body }, ...more } as Drawing;
  const placedIn = (group: GroupItem): GroupItem => (group.items[0]?.type === 'group' && group.items[0].tag ? group : placedIn(group.items.at(-1) as GroupItem));
  return placedIn(drawn(lay(wordDocument([paragraph([placed(own)])]))).get('own')!.item);
}
const firstLetter = ({ items: [first] }: GroupItem): readonly [x: number, y: number] => {
  const text = (first as GroupItem).items[0] as TextItem;
  return [text.x, text.y];
};

test('text in the middle has the space after it in its height, and is never above the top', () => { // tdf150966_regularInset.docx
  const baseline = (after: number): number => firstLetter(textIn({ anchor: 'center' }, [paragraph('ab', { spaceAfter: after })]))[1];
  expect([baseline(10) - baseline(0), baseline(20) - baseline(0), baseline(99) - baseline(0)]).toEqual([-5, -10, -10]);
});

test('Mongolian lines start on the left and move right, even if they overflow', () => { // tdf149551_mongolianVert.docx
  const placed = (anchor: string, letters: string) => textIn({ direction: 'mongolian', anchor, insetLeft: 5, insetRight: 1 }, [paragraph(letters)]);
  // Before the quarter turn: the left of the shape is y = 40. The two lines leave 14 points to share.
  const first = (anchor: string) => firstLetter(placed(anchor, 'a\vb'))[1];
  expect([first('top') - first('center'), first('center') - first('bottom')]).toEqual([7, 7]);
  const overflow = placed('center', 'a\vb\vc\vd');
  expect(firstLetter(overflow)[1]).toEqual(first('top'));
  expect(overflow.clip).toEqual(rectPath({ x: 0, y: 1, width: 34, height: 34 }));
});

test('text that does not wrap is in the middle of the shape, however narrow that is', () => { // stress015.docx
  expect(firstLetter(textIn({ wrap: false }, [paragraph('abcd', { align: 'center' })]))[0]).toBeCloseTo(10);
});

test('what does not fit between the margins above and below is cut off', () => { // the clips in the thumbnail of tdf150966_regularInset.docx
  expect(textIn({}, [paragraph('ab')]).clip).toBeUndefined();
  expect(textIn({}, [paragraph('ab'), paragraph('ab')], 20).clip).toEqual(rectPath({ x: 0, y: 2, width: 40, height: 16 }));
});

test('the lines of a turned text are as long as the shape is high, in a chain of boxes too', () => { // HappyBirthdayCard_TP10169560.dotx
  const lines = (more: Partial<Shape>): number => (textIn({ direction: 'rotated90' }, [paragraph('ab cd ab c')], 60, more).items[0] as GroupItem).items.length;
  expect([lines({}), lines({ textFlow: { id: 'chain', part: 0 } })]).toEqual([1, 1]);
});

test('text without a color has that of the style of its shape', () => { // fdo83057.docx
  const style = { font: { role: 'minor', color: { rgb: 'ffffff' } } } as const;
  const fills = ({ items }: GroupItem): unknown[] => items.flatMap((item) => (item.type === 'group' ? fills(item) : item.type === 'text' ? [(item as TextItem).fill] : []));
  const [plain] = fills(textIn({}, [paragraph('ab')])), [red] = fills(textIn({}, [paragraph([run('ab', { color: { rgb: 'ff0000' } })])]));
  const text = [paragraph([run('ab')]), paragraph([run('cd', { color: { rgb: 'ff0000' } })]), paragraph([run('ef', { color: { auto: true } })])];
  const [white, ...rest] = fills(textIn({}, text, 60, { style }));
  expect(rest).toEqual([red, plain]);
  expect(white).not.toEqual(plain);
});

test('a drawing whose painter has not been loaded yet is an empty frame of its size, and drawn as soon as there is one', () => {
  const without = lay(wordDocument(BLOCKS), { drawings: undefined }), frames: unknown[] = [];
  const look = (scene: Scene): void => {
    for (const item of scene) if (item.type === 'group') look(item.items); else if (item.type === 'path') frames.push([item.fill, item.path.slice(0, 3).map(([, ...at]) => at)]);
  };
  expect(drawn(without).size).toBe(0);
  look(paintPage(without.context, without.pages[0]!).scene);
  expect(frames).toHaveLength(4);
  expect(frames).toContainEqual([undefined, [[70, 20], [110, 20], [110, 40]]]); // the one beside the text
  expect([...drawn(without.withOptions(painters).finish()).keys()].toSorted()).toEqual(names);
});

test('a text direction that does not exist is as if none were said', () => {
  const texts = ({ items }: GroupItem): unknown[] => items.flatMap((item) => (item.type === 'group' ? texts(item) : item.type === 'text' ? [[item.text, item.x, item.y]] : []));
  const page = (body: object): unknown[] => texts(drawn(lay(wordDocument([paragraph([placed({ ...shape('a'), body } as Drawing)])]))).get('a')!.item);
  expect(page({ direction: 'vertical' })).toEqual(page({}));
  expect(page({})).toHaveLength(1);
});
