// For tests: drawings as Excalidraw writes them, some with everything that there is, and others at random.
import { pick, type Dice } from '../../../test/dice.ts';
import { encodePng } from '../../core/image/png.ts';
import { dataUrl } from './read.ts';

export type Given = Readonly<Record<string, unknown>>;

const BASE: Given = {
  angle: 0, strokeColor: '#1e1e1e', backgroundColor: 'transparent', fillStyle: 'solid', strokeWidth: 2, strokeStyle: 'solid', roughness: 1, opacity: 100, groupIds: [], frameId: null, index: null, roundness: null, seed: 1, version: 3, versionNonce: 7,
  isDeleted: false, boundElements: null, updated: 1700000000000, link: null, locked: false,
};
const LINE: Given = { points: [[0, 0], [100, 50]], startBinding: null, endBinding: null, startArrowhead: null, endArrowhead: null };
const OWN: Readonly<Record<string, Given>> = {
  text: { text: 'Text', fontSize: 20, fontFamily: 5, textAlign: 'left', verticalAlign: 'top', containerId: null, originalText: 'Text', autoResize: true, lineHeight: 1.25, width: 40, height: 25 },
  line: { ...LINE, polygon: false }, arrow: { ...LINE, endArrowhead: 'arrow', elbowed: false }, freedraw: { points: [[0, 0], [100, 50]], pressures: [], simulatePressure: true },
  image: { fileId: 'picture', status: 'saved', scale: [1, 1], crop: null }, frame: { name: null }, magicframe: { name: null }, embeddable: {}, iframe: {},
};

export const element = (type: string, id: string, more: Given = {}): Given => ({ id, type, x: 0, y: 0, width: 100, height: 50, ...BASE, ...OWN[type], ...more });
// A text that stands in another element, with where it stands there.
export const label = (id: string, containerId: string, text: string, more: Given = {}): Given => element('text', id, { containerId, text, originalText: text, textAlign: 'center', verticalAlign: 'middle', ...more });

const PNG = encodePng({ width: 4, height: 2, data: Uint8Array.from({ length: 32 }, (_, i) => (i % 4 === 3 ? 255 : (i * 37) % 256)) });
export const PICTURE: Given = { mimeType: 'image/png', id: 'picture', dataURL: dataUrl('image/png', PNG), created: 1700000000000, lastRetrieved: 1700000000000 };

export const fileOf = (elements: readonly unknown[], more: Given = {}): Given => ({ type: 'excalidraw', version: 2, source: 'https://excalidraw.com', elements, appState: { gridSize: 20, gridStep: 5, gridModeEnabled: false, viewBackgroundColor: '#ffffff' }, files: {}, ...more });
export const dataOf = (file: unknown): Uint8Array<ArrayBuffer> => new TextEncoder().encode(JSON.stringify(file, null, 2));

// Everything there is, once.
export function everything(): Given {
  const index = (elements: readonly Given[]): readonly Given[] => elements.map((one, i) => ({ ...one, index: `a${'0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'[i]}` }));
  return fileOf(index([
    element('rectangle', 'r1', { x: -200, y: -100, width: 160, height: 80, backgroundColor: '#a5d8ff', roundness: { type: 3 }, boundElements: [{ type: 'text', id: 'r1t' }, { id: 'a1', type: 'arrow' }], customData: { mine: [1, { two: null }] } }),
    label('r1t', 'r1', 'A box', { x: -145, y: -72.5, width: 50 }),
    element('ellipse', 'e1', { x: 60, y: -100, width: 140, height: 90, backgroundColor: '#ffec99', fillStyle: 'hachure', strokeColor: '#e03131', angle: 0.4, boundElements: [{ id: 'a1', type: 'arrow' }] }),
    element('diamond', 'd1', { x: 280, y: -110, width: 130, height: 110, backgroundColor: '#b2f2bb', fillStyle: 'cross-hatch', strokeWidth: 4, roundness: { type: 2 }, boundElements: [{ type: 'text', id: 'd1t' }, { id: 'a2', type: 'arrow' }] }),
    label('d1t', 'd1', 'Which way?', { x: 312, y: -67.5, width: 66, height: 25, fontSize: 14 }),
    element('rectangle', 'r2', { x: 480, y: -100, width: 120, height: 80, backgroundColor: '#ffc9c9', fillStyle: 'zigzag', strokeStyle: 'dashed', opacity: 60, boundElements: [{ id: 'a2', type: 'arrow' }] }),
    element('arrow', 'a1', { x: -35, y: -60, width: 90, height: 8, points: [[0, 0], [90, 8]], startBinding: { elementId: 'r1', focus: 0.1, gap: 5 }, endBinding: { elementId: 'e1', focus: -0.2, gap: 6 }, boundElements: [{ type: 'text', id: 'a1t' }] }),
    label('a1t', 'a1', 'goes', { x: -10, y: -68, width: 40, height: 20, fontSize: 16 }),
    element('arrow', 'a2', { x: 415, y: -55, width: 60, height: 0, points: [[0, 0], [30, 0], [30, 2], [60, 2]], elbowed: true, fixedSegments: null, startIsSpecial: null, endIsSpecial: null, startBinding: { elementId: 'd1', focus: 0, gap: 5, fixedPoint: [1.04, 0.5001] }, endBinding: { elementId: 'r2', focus: 0, gap: 5, fixedPoint: [-0.04, 0.5] }, endArrowhead: 'triangle' }),
    element('arrow', 'a3', { x: -200, y: 40, width: 200, height: 60, points: [[0, 0], [60, 60], [140, -20], [200, 40]], roundness: { type: 2 }, startArrowhead: 'circle_outline', endArrowhead: 'diamond', strokeColor: '#1971c2' }),
    element('line', 'l1', { x: 40, y: 30, width: 120, height: 80, points: [[0, 0], [120, 10], [80, 80], [0, 0]], polygon: true, backgroundColor: '#d0bfff', fillStyle: 'hachure', roughness: 2 }),
    element('line', 'l2', { x: 200, y: 40, width: 150, height: 50, points: [[0, 0], [50, 50], [100, 0], [150, 50]], roundness: { type: 2 }, strokeStyle: 'dotted', angle: 0.3 }),
    element('freedraw', 'p1', { x: 400, y: 40, width: 80, height: 40, points: [[0, 0], [10, 20], [30, 35], [50, 10], [80, 40]], pressures: [0.2, 0.5, 0.9, 0.6, 0.3], simulatePressure: false, strokeWidth: 4 }),
    element('freedraw', 'p2', { x: 500, y: 40, width: 60, height: 50, points: [[0, 0], [30, 50], [60, 10], [2, 2]], backgroundColor: '#ffd8a8' }),
    element('text', 't1', { x: -200, y: 140, width: 160, height: 60, text: 'By itself,\nin two lines', originalText: 'By itself,\nin two lines', fontFamily: 6, fontSize: 24, textAlign: 'right', lineHeight: 1.35, angle: -0.1, link: 'https://example.com/' }),
    element('text', 't2', { x: 0, y: 140, width: 90, height: 72, text: 'broken\nwhere it\nhas to be', originalText: 'broken where it has to be', autoResize: false, fontFamily: 3, fontSize: 16, lineHeight: 1.2 }),
    element('image', 'i1', { x: 140, y: 140, width: 120, height: 60, roundness: { type: 3 } }),
    element('image', 'i2', { x: 280, y: 140, width: 60, height: 60, scale: [-1, 1], crop: { x: 1, y: 0, width: 2, height: 2, naturalWidth: 4, naturalHeight: 2 } }),
    element('image', 'i3', { x: 360, y: 140, width: 60, height: 60, fileId: 'gone', status: 'pending' }),
    element('rectangle', 'g1', { x: 460, y: 140, width: 60, height: 40, groupIds: ['inner', 'outer'], locked: true }),
    element('ellipse', 'g2', { x: 500, y: 160, width: 60, height: 40, groupIds: ['inner', 'outer'] }),
    element('diamond', 'g3', { x: 540, y: 130, width: 60, height: 40, groupIds: ['outer'], roughness: 0 }),
    element('rectangle', 'f1c', { x: -180, y: 260, width: 80, height: 60, frameId: 'f1', backgroundColor: '#1e1e1e' }),
    element('ellipse', 'f1d', { x: -40, y: 300, width: 120, height: 80, frameId: 'f1' }),
    element('frame', 'f1', { x: -200, y: 240, width: 200, height: 120, name: 'A frame', strokeColor: '#bbb', roughness: 0 }),
    element('magicframe', 'f2', { x: 40, y: 240, width: 160, height: 120, strokeColor: '#bbb', roughness: 0 }),
    element('embeddable', 'w1', { x: 240, y: 240, width: 200, height: 120, link: 'https://www.youtube.com/watch?v=gkGMXY0wekg', roundness: { type: 3 } }),
    element('iframe', 'w2', { x: 460, y: 240, width: 140, height: 120, customData: { generationData: { status: 'done', html: '<b>no</b>' } } }),
    element('rectangle', 'x1', { isDeleted: true }),
    element('hologram', 'x2', { strange: true }),
  ]), { files: { picture: PICTURE, unused: { ...PICTURE, id: 'unused' } } });
}

const COLORS = ['transparent', '#1e1e1e', '#ffc9c9', '#a5d8ff80', 'red', '#fff'], WORDS = ['one', 'two words', 'a rather longer text that has to be broken', 'x\ny', 'Ünï 😀'], HEADS = [null, 'arrow', 'bar', 'dot', 'circle', 'circle_outline', 'triangle', 'triangle_outline', 'diamond', 'diamond_outline', 'crowfoot_one', 'crowfoot_many', 'crowfoot_one_or_many', 'cardinality_many', 'strange'];

// One that Excalidraw could have written, for the most part.
export function randomFile(roll: Dice): Given {
  const elements: Given[] = [], groups = ['g1', 'g2', 'g3'], number = (most: number): number => Math.round((roll(most * 2) - most + roll(1000) / 1000) * 1e4) / 1e4, size = (): number => (roll(20) ? 1 + roll(200) + roll(100) / 100 : 0);
  const count = 1 + roll(14), look = (): Given => ({
    x: number(500), y: number(500), width: size(), height: size(), angle: roll(3) ? 0 : roll(628) / 100, strokeColor: pick(roll, COLORS), backgroundColor: pick(roll, COLORS), fillStyle: pick(roll, ['solid', 'hachure', 'cross-hatch', 'zigzag']),
    strokeWidth: pick(roll, [1, 2, 4, 0.5]), strokeStyle: pick(roll, ['solid', 'solid', 'dashed', 'dotted']), roughness: roll(3), opacity: pick(roll, [100, 100, 50, 0]), seed: roll(1e6), locked: roll(9) === 0, groupIds: roll(3) ? [] : groups.slice(roll(3)),
    frameId: roll(4) ? null : 'frame', roundness: pick(roll, [null, null, { type: 2 }, { type: 3 }, { type: 3, value: 9 }]), link: roll(9) ? null : 'https://example.com/',
  });
  const points = (count: number): readonly (readonly [number, number])[] => [[0, 0], ...Array.from({ length: count }, () => [number(200), number(200)] as const)];
  const bindable: string[] = [];
  if (roll(3) === 0) elements.push(element('frame', 'frame', { ...look(), groupIds: [], frameId: null, name: pick(roll, [null, 'Frame', 'A name']), angle: 0 }));
  for (let i = 0; i < count; i++) {
    const id = `e${i}`, type = pick(roll, ['rectangle', 'rectangle', 'ellipse', 'diamond', 'arrow', 'arrow', 'line', 'freedraw', 'text', 'image', 'embeddable']), all = look();
    if (type === 'arrow' || type === 'line' || type === 'freedraw') {
      const spots = points(type === 'freedraw' ? 1 + roll(80) : roll(3) ? 1 : 1 + roll(5)), binding = (): Given | null => (bindable.length && roll(2) && type === 'arrow' ? pick(roll, [{ elementId: pick(roll, bindable), focus: roll(100) / 100, gap: roll(12) }, { elementId: pick(roll, bindable), fixedPoint: [roll(100) / 100, roll(100) / 100], mode: pick(roll, ['inside', 'orbit']) }]) : null);
      elements.push(element(type, id, {
        ...all, points: spots, roundness: roll(2) ? { type: 2 } : null, ...(type === 'freedraw' ? { ...(roll(2) && { pressures: spots.map(() => roll(100) / 100), simulatePressure: false }) } : { startArrowhead: pick(roll, type === 'arrow' ? HEADS : [null]), endArrowhead: pick(roll, type === 'arrow' ? HEADS : [null]) }),
        ...(type === 'arrow' && { startBinding: binding(), endBinding: binding() }),
      }));
      if (type !== 'arrow' || roll(3)) continue;
    } else {
      const text = pick(roll, WORDS);
      elements.push(element(type, id, { ...all, ...(type === 'text' && { text, originalText: text, fontSize: pick(roll, [16, 20, 28]), fontFamily: pick(roll, [1, 2, 3, 5, 6, 7, 8, 99]), textAlign: pick(roll, ['left', 'center', 'right']), autoResize: roll(3) > 0 }), ...(type === 'image' && { fileId: pick(roll, ['picture', 'gone']), scale: [pick(roll, [1, -1]), 1] }) }));
      bindable.push(id);
      if (type === 'text' || type === 'image' || type === 'embeddable' || roll(2)) continue;
    }
    const text = pick(roll, WORDS), own = elements.at(-1)!;
    elements[elements.length - 1] = { ...own, boundElements: [{ type: 'text', id: `${id}t` }] };
    elements.splice(roll(5) ? elements.length : roll(elements.length + 1), 0, label(`${id}t`, id, text, { x: number(300), y: number(300), groupIds: own['groupIds'], frameId: own['frameId'], angle: type === 'arrow' ? 0 : own['angle'] }));
  }
  if (roll(4) === 0) elements.splice(roll(elements.length), 0, element('rectangle', 'deleted', { isDeleted: true }), pick(roll, [null, 7, {}, element('hologram', 'h')]) as Given);
  return fileOf(roll(3) ? elements.map((one, i) => (one && typeof one === 'object' ? { ...one, index: `a${'0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'[i]}` } : one)) : elements, { files: { picture: PICTURE }, appState: { viewBackgroundColor: pick(roll, ['#ffffff', '#fdf8f6', 'transparent']), gridSize: null } });
}
