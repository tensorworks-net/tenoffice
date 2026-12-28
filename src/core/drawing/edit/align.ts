// Aligning drawings and spreading them out evenly. What counts is the box around a drawing as it is seen, turned.
import type { Edit } from '../../document/op.ts';
import type { Rect } from '../../paint/scene.ts';
import type { Frame } from '../model.ts';
import { around, rearrange } from './arrange.ts';
import { placedIn, type DrawingOptions, type DrawingSelection } from './places.ts';
import { boundsOf } from './transform.ts';

// Where to: which axis, and which share of what is left over goes before the drawing.
const EDGES = {
  left: ['x', 0], center: ['x', 0.5], right: ['x', 1],
  top: ['y', 0], middle: ['y', 0.5], bottom: ['y', 1],
} as const;
export type AlignTo = keyof typeof EDGES;

const EXTENT = { x: 'width', y: 'height' } as const;

export interface AlignOptions extends DrawingOptions {
  readonly within?: Rect;                  // the slide, to align to that; absent: to each other
}

export function align<D>(document: D, selection: DrawingSelection, to: AlignTo, options: AlignOptions = {}): Edit<DrawingSelection> {
  return rearrange(document, selection, placedIn(document, selection, options, 'move'), (frames) => alignFrames(frames, to, options.within), options);
}

export function distribute<D>(document: D, selection: DrawingSelection, direction: 'horizontal' | 'vertical', options: AlignOptions = {}): Edit<DrawingSelection> {
  return rearrange(document, selection, placedIn(document, selection, options, 'move'), (frames) => distributeFrames(frames, direction, options.within), options);
}

// ---- frames ----

export function alignFrames(frames: readonly Frame[], to: AlignTo, within?: Rect): readonly Frame[] {
  const [axis, share] = EDGES[to], extent = EXTENT[axis], box = within ?? around(frames);
  return frames.map((frame) => {
    const own = boundsOf(frame);
    return { ...frame, [axis]: frame[axis] + box[axis] + (box[extent] - own[extent]) * share - own[axis] };
  });
}

// The same space between each and the next. The outermost stay where they are; or, within the slide, there is as much
// before the first and after the last.
export function distributeFrames(frames: readonly Frame[], direction: 'horizontal' | 'vertical', within?: Rect): readonly Frame[] {
  const axis = direction === 'horizontal' ? 'x' : 'y', extent = EXTENT[axis], box = within ?? around(frames), gaps = frames.length + (within ? 1 : -1);
  if (gaps < 1) return frames;
  const bounds = frames.map(boundsOf);
  const gap = (box[extent] - bounds.reduce((sum, own) => sum + own[extent], 0)) / gaps;
  const order = frames.map((_, i) => i).sort((a, b) => bounds[a]![axis] + bounds[a]![extent] / 2 - bounds[b]![axis] - bounds[b]![extent] / 2 || a - b);
  const result = [...frames];
  let at = box[axis] + (within ? gap : 0);
  for (const i of order) {
    result[i] = { ...frames[i]!, [axis]: frames[i]![axis] + at - bounds[i]![axis] };
    at += bounds[i]![extent] + gap;
  }
  return result;
}
