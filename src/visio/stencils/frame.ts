// What the containers of all stencils have in common: shapes that others are put into and then go along with. What makes them so
// are their cells User.msvStructureType and those beside it, and a part that is their heading.
import { group, type Extras, type Given, type Part, type Shape, type Size } from './build.ts';

// As they come: 0.125 inches between the frame and what is in it, and larger when something needs more room.
const rules = (kind: 'Container' | 'List', more: Given): Given => ({ msvStructureType: kind, msvSDContainerMargin: 0.125, msvSDContainerResize: 1, msvSDContainerLocked: 0, msvSDContainerExcludedCategories: 'DoNotContain', ...more });
// Behind everything, in nobody's way when shapes are placed, and to be written on in the heading alone.
const CELLS: Given = { ObjType: 1, ShapePlaceStyle: 15, DisplayLevel: -25000, DontMoveChildren: 1, IsTextEditTarget: 0 }, FAST: Given = { LockMoveX: 1, LockMoveY: 1, LockDelete: 1, LockRotate: 1 };

export interface Frame extends Extras {
  readonly side?: 'top' | 'left';          // where the heading is
  readonly high?: number;                  // points: how thick it is
  readonly head?: Part;                    // how it differs from a bar with the fill of the shape
  readonly about?: Given;                  // rows of User beside the usual ones
  readonly more?: readonly Part[];         // parts behind the heading
}
export const PLAIN: Part = { fill: 'none', line: 'none', text: 'dark', align: 'left' }; // a heading that is text alone

function framed(kind: 'Container' | 'List', name: string, words: string, [w, h]: Size, { side = 'top', high = 22, head = {}, about = {}, more = [], label = 'Heading', cells = {}, ...rest }: Frame): Shape {
  const isTop = side === 'top', [, , wide, tall] = head.box ?? (isTop ? [0, 0, w, high] : [0, 0, high, h]);
  const heading: Part = {
    box: [0, 0, wide, tall], draw: `B0 0 ${wide} ${tall}`, label, text: 'on', bold: true, size: 10, inset: 3, turned: !isTop, ...head,
    cells: { ...FAST, ...head.cells }, user: { msvStructureType: 'Heading', msvSDContainerHeadingEdge: isTop ? 'Bottom' : 'Right' },
  };
  return group(name, `container,frame,group,${words}`, [w, h], [...more, heading], {
    draw: `-B0 0 ${w} ${h}`, fill: 'none', keep: isTop ? [0, high, 0, 0] : [high, 0, 0, 0], points: `${w / 2} 0,${w} ${h / 2},${w / 2} ${h},0 ${h / 2}`, ...rest, cells: { ...CELLS, ...cells }, user: rules(kind, about),
  });
}
export const container = (name: string, words: string, of: Size, frame: Frame = {}): Shape => framed('Container', name, words, of, frame);
// One that keeps what is in it in a row: to the right (0), to the left (1), down (2) or up (3).
export const list = (name: string, words: string, of: Size, direction: 0 | 1 | 2 | 3, { about, ...frame }: Frame = {}): Shape => framed('List', name, words, of, {
  ...frame, about: { msvSDContainerMargin: 0, msvSDContainerResize: 0, msvSDListDirection: direction, msvSDListSpacing: 0, msvSDListAlignment: 0, ...about },
});
