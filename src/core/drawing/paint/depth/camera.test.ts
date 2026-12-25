import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { viewOf, type View } from './camera.ts';
import { depthOf } from './scene.ts';

const box = { x: 100, y: 50, width: 200, height: 100 }, near = (a: readonly number[], b: readonly number[]): boolean => a.every((value, i) => Math.abs(value - b[i]!) < 1e-6);
const seen = (camera: string, frame: typeof box & { rotation?: number } = box): View => viewOf(depthOf(`<a:scene3d><a:camera ${camera}</a:camera></a:scene3d>`), frame)!;

describe('cameras', () => {
  it('see nothing but the face of a shape straight on', () => assert.equal(viewOf(depthOf('<a:scene3d><a:camera prst="perspectiveFront"/></a:scene3d>'), box), undefined));

  it('have a matrix for the plane of the page unless they are near', () => {
    assert.ok(seen('prst="isometricLeftDown">').matrix);
    assert.equal(seen('prst="perspectiveLeft">').matrix, undefined);
  });

  it('show the depth behind a shape at its upper right if they stand there', () => {
    const [x, y] = seen('prst="obliqueTopRight">').at(200, 100, -40);
    assert.ok(x > 200 && y < 100);
  });

  it('make larger what is nearer', () => {
    const { at } = seen('prst="perspectiveLeft">'), height = (x: number): number => at(x, 150, 0)[1] - at(x, 50, 0)[1];
    assert.ok(Math.abs(height(200) - 100) < 1e-6 && (height(100) > 100) !== (height(300) > 100));
  });

  it('look at the shape before it is rotated on the page', () => {
    const view = seen('prst="perspectiveRight">', { ...box, rotation: 90 }), plain = seen('prst="perspectiveRight">');
    const [x, y] = plain.at(300, 100, 0); // the middle of its right side, which is at the bottom after the turn
    assert.ok(near(view.at(200, 200, 0), [200 - (y - 100), 100 + (x - 200)]));
  });

  it('find the place on the shape that is seen at a place on the page', () => {
    for (const camera of ['prst="perspectiveContrastingLeftFacing">', 'prst="obliqueTopLeft"><a:rot lat="1200000" lon="1800000" rev="600000"/>', 'prst="legacyPerspectiveTopRight"><a:rot lat="0" lon="1800000" rev="0"/>']) {
      const { at, onPlane } = seen(camera, { ...box, rotation: 20 });
      assert.ok(near(onPlane(...at(130, 80, 0)), [130, 80]), camera);
    }
  });

  it('face a side that is turned to them', () => {
    const { toward } = seen('prst="isometricLeftDown">');
    assert.ok(toward(0, 0, 0)[2] > 0);
  });
});
