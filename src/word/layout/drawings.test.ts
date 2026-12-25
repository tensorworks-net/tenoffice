import { expect, test } from 'vitest';
import type { Drawing } from '../../core/drawing/model.ts';
import type { GroupItem, Scene } from '../../core/paint/scene.ts';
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
