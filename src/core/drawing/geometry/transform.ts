// Frames of drawings: turned, mirrored, and in groups, whose inner coordinates have a scale of their own.
import type { Frame } from '../model.ts';
import { IDENTITY, multiply, rotation, transformPoint, translation, type Matrix, type PathCommand, type PathData } from '../../paint/scene.ts';

export interface GroupFrames {
  readonly frame?: Frame;
  readonly inner: Frame;
}

// From a drawing's own box, 0, 0 to its width and height, to what it is in: mirrored first, then turned.
export function frameMatrix({ x, y, width, height, rotation: degrees = 0, flipH, flipV }: Frame): Matrix {
  const mirrored: Matrix = flipH || flipV ? [flipH ? -1 : 1, 0, 0, flipV ? -1 : 1, flipH ? width : 0, flipV ? height : 0] : IDENTITY;
  return multiply(translation(x, y), degrees ? multiply(rotation(degrees, width / 2, height / 2), mirrored) : mirrored);
}

// Whether a drawing lies on its side: then its width counts as height for what is around it.
export function isSideways(degrees = 0): boolean {
  const angle = ((degrees % 180) + 180) % 180;
  return angle >= 45 && angle < 135;
}

// A child in the box of its group, 0, 0 to the group's width and height, before the group itself is turned.
export function scaleInGroup(child: Frame, { frame, inner }: GroupFrames): Frame {
  const { width, height } = frame ?? inner;
  const scaleX = inner.width ? width / inner.width : 1, scaleY = inner.height ? height / inner.height : 1;
  const sideways = isSideways(child.rotation);
  const ownWidth = child.width * (sideways ? scaleY : scaleX), ownHeight = child.height * (sideways ? scaleX : scaleY);
  const centerX = (child.x + child.width / 2 - inner.x) * scaleX, centerY = (child.y + child.height / 2 - inner.y) * scaleY;
  return { ...child, x: centerX - ownWidth / 2, y: centerY - ownHeight / 2, width: ownWidth, height: ownHeight };
}

export const NO_FRAME: Frame = { x: 0, y: 0, width: 0, height: 0 };

// The frame a child would have beside its group and look the same: what ungrouping gives it.
export function frameInParent(child: Frame, group: GroupFrames): Frame {
  const outer = group.frame ?? group.inner;
  const { width, height, rotation: own = 0, flipH, flipV, ...scaled } = scaleInGroup(child, group);
  const [centerX, centerY] = transformPoint(frameMatrix(outer), scaled.x + width / 2, scaled.y + height / 2);
  const turned = (outer.rotation ?? 0) + (!outer.flipH === !outer.flipV ? own : -own); // a mirror turns the other way
  const degrees = ((turned % 360) + 360) % 360;
  return {
    x: centerX - width / 2, y: centerY - height / 2, width, height,
    ...(degrees && { rotation: degrees }),
    ...(!flipH !== !outer.flipH && { flipH: true }),
    ...(!flipV !== !outer.flipV && { flipV: true }),
  };
}

// An outline in other coordinates. Its other tools are in path.ts, which not every document needs.
export function transformPath(path: PathData, matrix: Matrix): PathData {
  // A cubic has three points. Write them straight into the result without
  // allocating and spreading three temporary coordinate pairs.
  const x = (u: number, v: number): number => matrix[0] * u + matrix[2] * v + matrix[4];
  const y = (u: number, v: number): number => matrix[1] * u + matrix[3] * v + matrix[5];
  const result = new Array<PathCommand>(path.length);
  for (let i = 0; i < path.length; i++) {
    const command = path[i]!;
    switch (command[0]) {
      case 'M':
      case 'L': result[i] = [command[0], x(command[1], command[2]), y(command[1], command[2])]; break;
      case 'Q': result[i] = ['Q', x(command[1], command[2]), y(command[1], command[2]), x(command[3], command[4]), y(command[3], command[4])]; break;
      case 'C': result[i] = ['C', x(command[1], command[2]), y(command[1], command[2]), x(command[3], command[4]), y(command[3], command[4]), x(command[5], command[6]), y(command[5], command[6])]; break;
      case 'Z': result[i] = command; break;
    }
  }
  return result;
}
