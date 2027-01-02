// What is done with the pointer less often: `pointer.edit(new PointEditing())` shows the points of a shape, `pointer.edit(cropping)` the
// sides of a picture. With `pointer.draw(scribble())` one draws by hand, with `{ shapes: true }` so that a rough rectangle becomes a
// rectangle, with `pointByPoint()` from click to click, and with `pen()`, `highlighter()` and `eraser()` as on paper. To be loaded when
// somebody does that.
import { shape, type NewDrawing, type NewShape } from '../../insert.ts';
import { drawn } from '../../points.ts';
import type { Tool } from '../drag.ts';
import { distance } from '../grips.ts';
import { fitted } from './fit.ts';
import { recognized } from './recognize.ts';
import { comeBack, outlined } from './trace.ts';

export { cropping, PointEditing } from './edit.ts';
export { eraser, highlighter, isInk, pen, type Pen } from './pen.ts';
export { fitted, recognized };

// ---- drawing by hand, and from click to click ----

const CLOSES = 10, OUT = 20;               // points from the end to the beginning, and that may stick out there
const TREMBLE = 1;                         // points that the line may be beside the hand

// The way of the hand as a smooth line, with a node only where it takes one. Whoever comes back to the beginning has drawn a shape
// that can be filled. With `shapes` it is the line, arrow, rectangle, ellipse, triangle or diamond that was meant, if it is one.
export const scribble = (look: NewShape = {}, { shapes = false }: { readonly shapes?: boolean } = {}): Tool => ({
  trace(way) {
    const meant = shapes ? recognized([way], look) : undefined;
    if (meant) return meant;
    const ring = comeBack(way, CLOSES, OUT), nodes = fitted(ring ?? way, TREMBLE, !!ring);
    return nodes.length > 1 && way.some((at) => distance(at, way[0]!) >= LEAST) ? shaped(drawn([{ path: 0, closed: !!ring, nodes }], !!ring), !!ring, look) : undefined;
  },
});
const LEAST = 2;                           // points, or the hand has not moved

// Its corners, or with `curved` the places that a curve goes through, are clicked one after the other.
export const pointByPoint = (look: NewShape = {}, { curved = false }: { readonly curved?: boolean } = {}): Tool => ({
  clicks: true,
  trace(way) {
    const places = way.filter((at, i) => !i || distance(at, way[i - 1]!) > 0), closed = places.length > 3 && distance(places[0]!, places.at(-1)!) === 0;
    if (closed) places.pop();
    return places.length > 1 ? shaped(outlined(places, closed, curved), closed, look) : undefined;
  },
});

const shaped = ({ geometry, frame }: ReturnType<typeof outlined>, closed: boolean, look: NewShape): NewDrawing =>
  shape(geometry, frame, { ...(!closed && { fill: { type: 'none' } }), ...look });
