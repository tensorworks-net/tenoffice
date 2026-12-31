import { describe, expect, it } from 'vitest';
import { viewOf, type View } from './camera.ts';
import { depthOf } from './scene.ts';

const box = { x: 100, y: 50, width: 200, height: 100 }, near = (a: readonly number[], b: readonly number[]): boolean => a.every((value, i) => Math.abs(value - b[i]!) < 1e-6);
const seen = (camera: string, frame: typeof box & { rotation?: number } = box): View => viewOf(depthOf(`<a:scene3d><a:camera ${camera}</a:camera></a:scene3d>`)!, frame);

describe('cameras', () => {
  it('see nothing but the face of a shape straight on', () => expect(seen('prst="perspectiveFront">').isStraight).toBe(true));

  it('have a matrix for the plane of the page unless they are near', () => {
    expect(seen('prst="isometricLeftDown">').matrix).toBeDefined();
    expect(seen('prst="perspectiveLeft">').matrix).toBeUndefined();
  });

  it('show the depth behind a shape at its upper right if they stand there', () => {
    const [x, y] = seen('prst="obliqueTopRight">').at(200, 100, -40);
    expect(x > 200 && y < 100).toBe(true);
  });

  it('make larger what is nearer', () => {
    const { at } = seen('prst="perspectiveLeft">'), height = (x: number): number => at(x, 150, 0)[1] - at(x, 50, 0)[1];
    expect(Math.abs(height(200) - 100) < 1e-6 && (height(100) > 100) !== (height(300) > 100)).toBe(true);
  });

  it('look at the shape before it is rotated on the page', () => {
    const view = seen('prst="perspectiveRight">', { ...box, rotation: 90 }), plain = seen('prst="perspectiveRight">');
    const [x, y] = plain.at(300, 100, 0); // the middle of its right side, which is at the bottom after the turn
    expect(near(view.at(200, 200, 0), [200 - (y - 100), 100 + (x - 200)])).toBe(true);
  });

  it('find the place on the shape that is seen at a place on the page', () => {
    for (const camera of ['prst="perspectiveContrastingLeftFacing">', 'prst="obliqueTopLeft"><a:rot lat="1200000" lon="1800000" rev="600000"/>', 'prst="legacyObliqueBottom"><a:rot lat="0" lon="1800000" rev="0"/>']) {
      const { at, onPlane } = seen(camera, { ...box, rotation: 20 });
      expect(near(onPlane(...at(130, 80, 0)), [130, 80]), camera).toBe(true);
      expect(near(onPlane(...at(130, 80, -25), -25), [130, 80]), camera).toBe(true);
    }
  });

  it('make all of it smaller about the middle if they are zoomed out', () => {
    for (const camera of ['prst="orthographicFront" ', 'prst="perspectiveLeft" ']) {
      const { at, onPlane } = seen(`${camera}zoom="80000">`), [x, y] = seen(`${camera}>`).at(120, 60, 5);
      expect(near(at(120, 60, 5), [200 + 0.8 * (x - 200), 100 + 0.8 * (y - 100)]), camera).toBe(true);
      expect(near(onPlane(...at(130, 80, 0)), [130, 80]), camera).toBe(true);
    }
  });

  it('face a side that is turned to them', () => {
    const { toward } = seen('prst="isometricLeftDown">');
    expect(toward(0, 0, 0)[2] > 0).toBe(true);
  });
});
