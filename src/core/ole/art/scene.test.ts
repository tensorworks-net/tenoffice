import { expect, test } from 'vitest';
import type { Paint, Scene } from '../../paint/scene.ts';
import { writtenFonts } from './measures.ts';
import { sceneShapes } from './scene.ts';
import { withColor, withoutStyle } from './themed.ts';
import type { Shape } from '../../drawing/model.ts';
import { OFFICE_THEME } from '../../drawing/office-theme.ts';

const RED: Paint = { type: 'solid', color: [255, 0, 0, 1] };
const shapesOf = (...scene: Scene) => sceneShapes(scene, 'c', writtenFonts);

test('what is painted becomes shapes, where the groups around it put it', () => {
  const box = { type: 'path', path: [['M', 0, 0], ['L', 20, 0], ['L', 20, 10], ['L', 0, 10], ['Z']], fill: RED } as const;
  expect(shapesOf({ type: 'group', transform: [2, 0, 0, 2, 100, 50], opacity: 0.5, items: [box] })).toEqual([{
    type: 'shape', id: 'c:1', geometry: { preset: 'rect' }, frame: { x: 100, y: 50, width: 40, height: 20 }, line: { fill: { type: 'none' } },
    fill: { type: 'solid', color: { rgb: 'FF0000', changes: [['alpha', 0.5]] } },
  }]);
});

test('lines go the way they were drawn, and other outlines are freeforms', () => {
  const stroke = { paint: RED, width: 2, dash: [4, 2] };
  const [falling, rising, curve] = shapesOf(
    { type: 'path', path: [['M', 0, 0], ['L', 10, 10]], stroke }, { type: 'path', path: [['M', 0, 10], ['L', 10, 0]], stroke }, { type: 'path', path: [['M', 0, 0], ['Q', 5, 10, 10, 0]], stroke },
  );
  expect(falling).toMatchObject({ geometry: { preset: 'line' }, line: { width: 2, dash: [2, 1] }, frame: { x: 0, y: 0, width: 10, height: 10 } });
  expect(rising).toMatchObject({ frame: { flipV: true } });
  expect(curve).toMatchObject({ fill: { type: 'none' }, geometry: { custom: { paths: [{ fill: 'none', commands: [['moveTo', 0, 0], ['quadTo', 500, 1000, 1000, 0]] }] } } });
});

test('a text gets a box around its middle, turned as it is; what is not seen gets none', () => {
  const text = { type: 'text', x: 10, y: 20, width: 30, text: 'Sales', font: { family: 'Arial', size: 10 } } as const;
  const [upright, turned, ...others] = shapesOf({ ...text, fill: RED }, { type: 'group', transform: [0, -1, 1, 0, 0, 0], items: [{ ...text, fill: RED }] }, text, { ...text, text: ' ', fill: RED });
  expect(upright).toMatchObject({ textBox: true, frame: { x: 10, width: 30 }, text: { blocks: [{ content: [{ text: 'Sales', props: { size: 10, color: { rgb: 'FF0000' } } }] }] } });
  expect(turned).toMatchObject({ frame: { width: 30, rotation: 270 } });
  expect(others).toEqual([]);
});

test('what a shape has from its style is laid into it, in the color that the style says', () => {
  const styled: Shape = { type: 'shape', id: '1', line: { width: 7 }, style: { fill: { index: 1, color: { theme: 'accent2' } }, line: { index: 1, color: { theme: 'accent3' } } } };
  const plain = withoutStyle(styled, OFFICE_THEME);
  expect(plain).toMatchObject({ fill: { type: 'solid', color: { theme: 'accent2' } }, line: { width: 7, fill: { type: 'solid', color: { theme: 'accent3' } } } });
  expect(plain.style).toBeUndefined();
  expect(withColor({ theme: 'phClr', changes: [['tint', 0.5]] }, { rgb: '112233', changes: [['alpha', 0.1]] })).toEqual({ rgb: '112233', changes: [['alpha', 0.1], ['tint', 0.5]] });
});
