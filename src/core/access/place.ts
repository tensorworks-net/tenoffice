// Where things are, seen from what is around them.
import { invertMatrix, multiply, type Matrix } from '../paint/scene.ts';
import type { AccessNode } from './tree.ts';

// What has its own coordinates, 0, 0 to its size, and the matrix from there to the page: as a box in what is around it, whose
// matrix is `around`. Text that is not turned has no `turn`.
export function placed(matrix: Matrix, { width, height }: { readonly width: number; readonly height: number }, around?: Matrix): Pick<AccessNode, 'box' | 'turn'> {
  const [a, b, c, d, x, y] = around ? multiply(invertMatrix(around), matrix) : matrix;
  return { box: { x, y, width, height }, ...((Math.abs(a - 1) > NEARLY || Math.abs(d - 1) > NEARLY || Math.abs(b) > NEARLY || Math.abs(c) > NEARLY) && { turn: [a, b, c, d] as const }) };
}
const NEARLY = 1e-6;
