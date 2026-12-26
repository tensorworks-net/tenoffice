import { expect, test } from 'vitest';
import { fixedFonts } from '../../../fonts/fixed-fonts.ts';
import { sceneBounds } from '../../../paint/bounds.ts';
import type { Rect } from '../../../paint/scene.ts';
import type { DiagramFrame, Drawing, Group, Shape } from '../../model.ts';
import { paintDrawing } from '../drawing.ts';
import type { DrawingEnvironment } from '../environment.ts';
import { hitTest } from '../hit.ts';
import { paintingWith } from '../load.ts';
import { painters } from '../testing.ts';

const bytes = (xml: string) => new TextEncoder().encode(xml), PARTS = 'xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"';
const TURNED = '<a:camera prst="perspectiveRight"/><a:lightRig rig="threePt" dir="t"/>', STRAIGHT = '<a:camera prst="orthographicFront"/><a:lightRig rig="flat" dir="t"/>';
const style = (scene: string) => ({ type: 'x', data: bytes(`<dgm:styleDef ${PARTS}><dgm:scene3d>${scene}</dgm:scene3d></dgm:styleDef>`) });
const data = (scene: string) => ({ type: 'x', data: bytes(`<dgm:dataModel ${PARTS}><dgm:ptLst><dgm:pt modelId="1" type="doc"><dgm:spPr>${scene}</dgm:spPr></dgm:pt></dgm:ptLst></dgm:dataModel>`) });
const environment: DrawingEnvironment = {
  ...paintingWith(painters, { turned: style(TURNED), straight: style(STRAIGHT), plain: data(''), chosen: data(`<a:scene3d>${TURNED}</a:scene3d>`) }), fonts: fixedFonts(),
};
const box = (id: string, x: number, scene3d?: string): Shape =>
  ({ type: 'shape', id, frame: { x, y: 40, width: 20, height: 20 }, fill: { type: 'solid', color: { rgb: '0000FF' } }, line: { fill: { type: 'none' } }, ...(scene3d && { scene3d }) });
const children = [box('left', 0), box('right', 80)], frame = { x: 0, y: 0, width: 100, height: 100 };
const group = (scene3d?: string, inside: readonly Drawing[] = children): Group => ({ type: 'group', id: 'g', frame, inner: frame, children: inside, ...(scene3d && { scene3d }) });
const diagram = (parts: DiagramFrame['parts']): DiagramFrame => ({ type: 'diagram', id: 'd', frame, parts, shapes: children });
// How high the two boxes are, which are as high as each other seen straight on.
const heights = (drawing: Drawing): number[] => {
  let items = paintDrawing(drawing, environment);
  while (items.length === 1 && items[0]!.type === 'group') items = items[0]!.items;
  return items.map((item): Rect => sceneBounds([item])).map(({ height }) => Math.round(height * 10) / 10);
};

test('the members of a group stand before its camera together: what is nearer is larger', () => {
  const [left, right] = heights(group(`<a:scene3d>${TURNED}</a:scene3d>`));
  expect(Math.abs(left! - right!)).toBeGreaterThan(0.5);
  expect(heights(group())).toEqual([20, 20]);
});

test('so do those of groups in it, whatever camera they have themselves', () => {
  const inner = group(`<a:scene3d><a:camera prst="isometricTopUp"/></a:scene3d>`), scene3d = `<a:scene3d>${TURNED}</a:scene3d>`;
  const [flat] = [heights(group(scene3d))];
  expect(heights({ ...inner, scene3d } as Group)).toEqual(flat);
  expect(sceneBounds(paintDrawing(group(scene3d, [inner]), environment))).toEqual(sceneBounds(paintDrawing(group(scene3d), environment)));
});

test('and the shapes of a diagram, before the camera of its style or the one that somebody chose', () => {
  const [left, right] = heights(diagram({ data: 'plain', style: 'turned' }));
  expect(Math.abs(left! - right!)).toBeGreaterThan(0.5);
  expect(heights(diagram({ data: 'chosen', style: 'straight' }))).toEqual([left, right]);
  expect(heights(diagram({ data: 'plain', style: 'straight' }))).toEqual([20, 20]);
});

test('a member is hit where it is seen', () => {
  const turned = group(`<a:scene3d><a:camera prst="orthographicFront" zoom="50000"/></a:scene3d>`), hit = (x: number): string | undefined => hitTest([turned], x, 50, environment).at(-1)?.drawing.id;
  expect([hit(5), hit(30), hit(70)]).toEqual([undefined, 'left', 'right']);
});
