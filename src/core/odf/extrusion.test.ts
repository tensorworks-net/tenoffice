import { expect, test } from 'vitest';
import type { Color } from '../color.ts';
import { depthOf } from '../drawing/paint/depth/scene.ts';
import { readExtrusion, writeExtrusion } from './extrusion.ts';

const rgb = (color: Color): string => ('rgb' in color ? color.rgb : '000000');
const scene = (camera: string, solid: string, turn = ''): string =>
  `<a:scene3d><a:camera prst="${camera}">${turn}</a:camera><a:lightRig rig="legacyFlat3" dir="b"/></a:scene3d><a:sp3d ${solid}<a:extrusionClr><a:srgbClr val="336699"/></a:extrusionClr></a:sp3d>`;
const again = (scene3d: string) => {
  const { geometry, graphic } = writeExtrusion(scene3d, rgb)!;
  return depthOf(readExtrusion(geometry, graphic, undefined))!;
};

test('the depth of an old shape is said and read again: how deep, where to, in what color and of what', () => {
  const sides = ['ObliqueTopRight', 'ObliqueRight', 'ObliqueBottomLeft', 'ObliqueFront', 'PerspectiveTopLeft', 'PerspectiveBottom'];
  for (const side of sides) {
    const before = depthOf(scene(`legacy${side}`, 'extrusionH="430200" prstMaterial="legacyMetal"><a:bevelT w="13500" h="13500" prst="angle"/>'))!;
    // The legacy extrusion has the same narrow angle on both faces.
    expect(again(scene(`legacy${side}`, 'extrusionH="430200" prstMaterial="legacyMetal"><a:bevelT w="13500" h="13500" prst="angle"/>'))).toEqual({ ...before, backBevel: before.bevel });
  }
});

test('LibreOffice\'s words: its usual light is flat, and a part of the depth may be before the shape', () => {
  const says = (more: Record<string, string>) => depthOf(readExtrusion({ 'draw:extrusion': 'true', 'draw:extrusion-first-light-level': '66%', 'draw:extrusion-brightness': '33%', ...more }, {}, { type: 'solid', color: { rgb: 'FF0000' } }))!;
  expect(says({ 'draw:extrusion-depth': '1in 0.5' })).toMatchObject({ camera: 'legacyObliqueTopRight', light: 'legacyFlat3', extrusionColor: { rgb: 'FF0000' }, extrusion: expect.closeTo(72 - 2.126, 2) });
  expect(says({ 'dr3d:projection': 'perspective', 'draw:extrusion-viewpoint': '(-3.5cm 3.5cm 25cm)' }).camera).toBe('legacyPerspectiveBottomLeft');
  expect(says({ 'draw:extrusion-rotation-angle': '-20 30', 'draw:extrusion-skew': '0 0', 'dr3d:shade-mode': 'draft' })).toMatchObject({ camera: 'legacyObliqueFront', turn: [20, 30, 0], material: 'legacyWireframe' });
  expect(readExtrusion({ 'draw:extrusion-depth': '1in 0' }, {}, undefined)).toBeUndefined();
});

test('a body that is partly before its shape is so again', () => {
  const read = readExtrusion({ 'draw:extrusion': 'true', 'draw:extrusion-depth': '5cm 0.5' }, {}, undefined)!;
  expect(read).toContain('<a:sp3d z="900000" extrusionH="1773000"');
  expect(depthOf(read)!.height).toBeCloseTo(70.87, 2);
  expect(writeExtrusion(read, rgb)!.geometry['draw:extrusion-depth']).toMatch(/ 0\.5$/);
});

test('the sides of a body with a picture on it have the plain color of its style', () => {
  const picture = { type: 'image', media: 'a' } as const, sides = (style: Record<string, string>) => depthOf(readExtrusion({ 'draw:extrusion': 'true' }, style, picture))!.extrusionColor;
  expect([sides({ 'draw:fill-color': '#808080' }), sides({})]).toEqual([{ rgb: '808080' }, undefined]);
});

test('of a newer body its depth stays, turned as its camera sees it; one that has only bevels has none', () => {
  expect(again(scene('isometricLeftDown', 'extrusionH="127000" prstMaterial="plastic">'))).toMatchObject({ camera: 'legacyObliqueFront', turn: [35.264, 45, 0], extrusion: expect.closeTo(10, 3), material: 'legacyPlastic', extrusionColor: { rgb: '336699' } });
  expect(again(scene('obliqueBottomRight', 'extrusionH="127000">')).camera).toBe('legacyObliqueBottomRight');
  expect(again(scene('perspectiveFront', 'extrusionH="127000">', '<a:rot lat="600000" lon="0" rev="0"/>'))).toMatchObject({ camera: 'legacyPerspectiveFront', turn: [10, 0, 0] });
  expect(writeExtrusion(scene('orthographicFront', '><a:bevelT w="63500" h="25400"/>'), rgb)).toBeUndefined();
});
