import { expect, test } from 'vitest';
import type { Media } from '../../document/document.ts';
import { fixedFonts } from '../../fonts/fixed-fonts.ts';
import { toDisplayable } from '../../image/displayable.ts';
import { decodePng, encodePng } from '../../image/png.ts';
import type { Picture } from '../../image/recorder.ts';
import { flat } from '../../image/testing.ts';
import { solid, type Item, type PathItem, type Scene, type TextItem } from '../../paint/scene.ts';
import { drawnMedia, sceneEmf } from './scene-emf.ts';

const fonts = fixedFonts(), RED = [255, 0, 0, 1] as const, BLUE = [0, 0, 255, 1] as const;
async function again(scene: Scene, media: Record<string, Media> = {}): Promise<{ readonly picture: Picture; readonly items: readonly Item[] }> {
  const data = sceneEmf({ width: 144, height: 72, scene, media }, fonts), picture = await toDisplayable({ type: 'image/x-emf', data }, fonts);
  if (!picture || !('scene' in picture)) throw new Error('This is no drawing');
  return { picture, items: flat(picture.scene) };
}
const box = [['M', 10, 20], ['L', 50, 20], ['L', 50, 40], ['L', 10, 40], ['Z']] as const;
const corners = ({ path }: PathItem): number[][] => path.filter((command) => command[0] !== 'Z').map((command) => command.slice(1).map((value) => Math.round(Number(value) * 10) / 10));

test('shapes are where they were, with their color, line and dashes', async () => {
  const { picture, items } = await again([
    { type: 'path', path: box, fill: solid(RED), stroke: { paint: solid(BLUE), width: 2, dash: [4, 2] } },
    { type: 'group', transform: [2, 0, 0, 2, 5, 5], opacity: 0.5, items: [{ type: 'path', path: [['M', 0, 0], ['C', 1, 2, 3, 4, 10, 10]], stroke: { paint: solid(RED), width: 1 } }] },
  ]);
  expect([picture.width, picture.height].map(Math.round)).toEqual([144, 72]);
  const [filled, curve] = items as [PathItem, PathItem];
  expect(corners(filled)).toEqual([[10, 20], [50, 20], [50, 40], [10, 40]]);
  expect(filled).toMatchObject({ fill: { color: [255, 0, 0, 1] }, stroke: { paint: { color: [0, 0, 255, 1] } } });
  expect(filled.stroke!.width).toBeCloseTo(2, 1);
  expect(filled.stroke!.dash?.map(Math.round)).toEqual([4, 2]);
  expect(corners(curve)).toEqual([[5, 5], [7, 9, 11, 13, 25, 25]]);
  expect(curve).toMatchObject({ stroke: { paint: { color: [255, 128, 128, 1] } } }); // on white
});

test('text keeps its place, font and width, also when it is turned', async () => {
  const text: TextItem = { type: 'text', x: 10, y: 30, text: 'Grüße, 你好', font: { family: 'Georgia', size: 12, bold: true }, fill: solid(BLUE), width: 80 };
  const [straight, turned] = (await again([text, { type: 'group', transform: [0, 1, -1, 0, 100, 0], items: [text] }])).items as TextItem[];
  expect(straight).toMatchObject({ text: 'Grüße, 你好', font: { family: 'Georgia', bold: true }, fill: { color: [0, 0, 255, 1] } });
  expect([straight!.x, straight!.y, straight!.width, straight!.font.size].map(Math.round)).toEqual([10, 30, 80, 12]);
  expect(turned?.text).toBe('Grüße, 你好');
});

test('a fade is made of stripes from the first color to the last', async () => {
  const { items } = await again([{ type: 'path', path: box, fill: { type: 'linear', from: [10, 0], to: [50, 0], stops: [{ at: 0, color: RED }, { at: 1, color: BLUE }] } }]);
  const colors = (items as PathItem[]).map(({ fill }) => fill?.type === 'solid' && fill.color);
  expect(colors.length).toBeGreaterThan(20);
  expect([colors[0], colors.at(-1)]).toEqual([[252, 0, 3, 1], [3, 0, 252, 1]]);
});

test('pixels are the same, and those that nothing covers are white', async () => {
  const data = encodePng({ width: 2, height: 2, data: Uint8Array.from([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 9, 9, 9, 0]) });
  const { picture } = await again([{ type: 'image', image: 'a', bounds: { x: 0, y: 0, width: 144, height: 72 } }], { a: { type: 'image/png', data } });
  const { data: pixels } = decodePng(Object.values(picture.media)[0]!.data);
  expect([0, 1, 2, 3].map((i) => [...pixels.subarray(i * 4, i * 4 + 3)])).toEqual([[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 255]]);
});

test('only pictures without a place are drawn anew', async () => {
  const png: Media = { type: 'image/png', data: encodePng({ width: 1, height: 1, data: new Uint8Array(4) }) }, sound: Media = { type: 'audio/wav', data: new Uint8Array(4) }, damaged: Media = { type: 'image/x-svm', data: new TextEncoder().encode('VCLMTF') };
  const media = { png, sound, damaged };
  expect(await drawnMedia(media, fonts)).toBe(media);
});
