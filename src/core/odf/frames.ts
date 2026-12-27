// Where a drawing is: svg:x, svg:y, svg:width and svg:height, and for what is turned draw:transform (§19.228), a list of
// steps that are done one after the other ↔ `Frame`, which has the box before it is turned about its middle.
import type { Frame } from '../drawing/model.ts';
import { IDENTITY, multiply, transformPoint, type Matrix } from '../paint/scene.ts';
import { length, round, toLength, type Attributes } from './values.ts';

const STEP = /(?<![a-z])([a-z]+)\s*\(([^()]*)\)/gi;

// Angles are radians, counterclockwise.
export function parseTransform(text: string | undefined): Matrix {
  let matrix: Matrix = IDENTITY;
  for (const [, name = '', operands = ''] of (text ?? '').matchAll(STEP)) {
    const [a, b, ...more] = operands.trim().split(/[\s,]+/), turn = -(Number(a) || 0);
    let step: Matrix | undefined;
    if (name === 'rotate') step = [Math.cos(turn), Math.sin(turn), -Math.sin(turn), Math.cos(turn), 0, 0];
    else if (name === 'translate') step = [1, 0, 0, 1, length(a) ?? 0, length(b) ?? 0];
    else if (name === 'scale') step = [Number(a) || 1, 0, 0, Number(b ?? a) || 1, 0, 0];
    else if (name === 'skewX') step = [1, 0, Math.tan(turn), 1, 0, 0];
    else if (name === 'skewY') step = [1, Math.tan(turn), 0, 1, 0, 0];
    else if (name === 'matrix') step = [Number(a) || 0, Number(b) || 0, Number(more[0]) || 0, Number(more[1]) || 0, length(more[2]) ?? 0, length(more[3]) ?? 0];
    if (step) matrix = multiply(step, matrix);
  }
  return matrix;
}

const EMPTY: Frame = { x: 0, y: 0, width: 0, height: 0 };

export function readFrame(attributes: Attributes, size: { readonly width?: number; readonly height?: number } = {}): Frame {
  const width = size.width ?? length(attributes['svg:width']) ?? 0, height = size.height ?? length(attributes['svg:height']) ?? 0;
  const x = length(attributes['svg:x']) ?? 0, y = length(attributes['svg:y']) ?? 0, transform = attributes['draw:transform'];
  // A size below zero goes to the other side.
  const frame = { x: Math.min(x, round(x + width)), y: Math.min(y, round(y + height)), width: Math.abs(width), height: Math.abs(height), ...(width < 0 && { flipH: true }), ...(height < 0 && { flipV: true }) };
  return transform ? transformed(frame, parseTransform(transform)) : frame;
}

// A box after a transformation: where its middle goes, how far it is turned, and how its sides are stretched. That it
// may lean over is left out, for a frame cannot.
export function transformed(frame: Frame, matrix: Matrix): Frame {
  const [a, b, c, d] = matrix, [centerX, centerY] = transformPoint(matrix, frame.x + frame.width / 2, frame.y + frame.height / 2);
  const scaleX = Math.hypot(a, b) || 1, determinant = a * d - b * c, scaleY = Math.abs(determinant) / scaleX || 1;
  const width = round(frame.width * scaleX), height = round(frame.height * scaleY), rotation = round((((Math.atan2(b, a) * 180) / Math.PI + (frame.rotation ?? 0)) % 360 + 360) % 360, 3) % 360;
  const flipV = Boolean(frame.flipV) !== determinant < 0;
  return { x: round(centerX - width / 2), y: round(centerY - height / 2), width, height, ...(rotation && { rotation }), ...(frame.flipH && { flipH: true }), ...(flipV && { flipV }) };
}

// Impress mirrors a custom shape after turning it. DrawingML mirrors first. Each single
// reflection reverses the angle, leaving the center fixed. This works in both directions.
export function customFrame(frame: Frame, geometry: Attributes): Frame {
  const horizontal = geometry['draw:mirror-horizontal'] === 'true', vertical = geometry['draw:mirror-vertical'] === 'true';
  return frame.rotation && horizontal !== vertical ? { ...frame, rotation: (360 - frame.rotation % 360) % 360 } : frame;
}

// The attributes for a frame. In text, a drawing that is not turned has its place from its anchor.
export function writeFrame({ x, y, width, height, rotation = 0 }: Frame, placed = true): Record<string, string | undefined> {
  const size = { 'svg:width': toLength(Math.max(0, width)), 'svg:height': toLength(Math.max(0, height)) };
  if (!rotation) return { ...size, ...(placed && { 'svg:x': toLength(x), 'svg:y': toLength(y) }) };
  const angle = (-rotation * Math.PI) / 180, [cos, sin] = [Math.cos(-angle), Math.sin(-angle)];
  // Turned about its corner, that corner has to go where turning about the middle would bring it.
  const left = x + width / 2 - (cos * width) / 2 + (sin * height) / 2, top = y + height / 2 - (sin * width) / 2 - (cos * height) / 2;
  const turn = rotation > 180 ? angle + 2 * Math.PI : angle;
  return { ...size, 'draw:transform': `rotate (${Number(turn.toFixed(10))}) translate (${toLength(left)} ${toLength(top)})` };
}

export function unionOf(frames: readonly Frame[]): Frame {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { x, y, width, height, rotation = 0 } of frames) {
    const angle = (rotation * Math.PI) / 180, [cos, sin] = [Math.abs(Math.cos(angle)), Math.abs(Math.sin(angle))];
    const across = (cos * width + sin * height) / 2, down = (sin * width + cos * height) / 2, [centerX, centerY] = [x + width / 2, y + height / 2];
    [left, top, right, bottom] = [Math.min(left, centerX - across), Math.min(top, centerY - down), Math.max(right, centerX + across), Math.max(bottom, centerY + down)];
  }
  return left > right ? EMPTY : { x: round(left), y: round(top), width: round(right - left), height: round(bottom - top) };
}
