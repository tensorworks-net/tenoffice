// Where shapes are (MS-ODRAW 2.2.38 and 2.2.39): the boxes of turned and mirrored ones, and the coordinates of groups.
import { unlikeChildren, UNSEEN, withBackdrop, withRoom } from '../../drawing/backdrop.ts';
import { isSideways } from '../../drawing/geometry/transform.ts';
import type { Drawing, Frame, Group, Shape } from '../../drawing/model.ts';
import type { ArtProps } from './properties.ts';

export const turn = ({ rotation = 0, flipH }: Frame, flipV: boolean | undefined): ArtProps => (rotation ? { rotation: !flipH !== !flipV ? 360 - rotation : rotation } : {});

// `turned` is the angle in the file.
export function toAnchor(frame: Frame, turned: ArtProps): Frame {
  if (!isSideways(turned.rotation)) return frame;
  const { x, y, width, height } = frame;
  return { ...frame, x: x + (width - height) / 2, y: y + (height - width) / 2, width: height, height: width };
}

const isWordArt = ({ body }: Shape): boolean => body?.warp !== undefined && body.warp.preset !== 'textNoShape';

// Mirrored from top to bottom, a shape takes its text with it in DrawingML, but not in the old drawings, other than those of
// PowerPoint, which can turn text over by itself as well; for these `over` says whether the old shape is the new one upside
// down. As it is the same to mirror a shape sideways and turn it by half, there is always a way in which the text comes out
// as it should. Letters of WordArt were shapes and mirrored like these, which they no longer are.
export function withText(drawing: Drawing, frame: Frame, over?: boolean): { readonly frame: Frame; readonly props?: ArtProps } {
  if (drawing.type !== 'shape' || !drawing.text) return { frame };
  const { rotation = 0, flipH = false, flipV = false } = frame, { rotation: turned, direction = 'horizontal' } = drawing.body ?? {}, isUpright = turned === 180;
  if (isWordArt(drawing)) return { frame: flipH === flipV && !isUpright ? frame : { ...frame, rotation: (rotation + (flipV !== isUpright ? 180 : 0)) % 360, flipH: false, flipV: false } };
  if ((over ?? flipV) === isUpright) return { frame };
  if (over !== undefined && direction === 'horizontal') return { frame, props: { cdirFont: 2 } };
  return { frame: { ...frame, rotation: (rotation + 180) % 360, flipH: !flipH, flipV: !flipV } };
}

// The box that is written for a drawing.
export function boxOf(drawing: Drawing): Frame | undefined {
  if (!drawing.frame) return undefined;
  const { frame } = withText(drawing, drawing.frame); // on its side or not, whichever way its text is
  return toAnchor(frame, turn(frame, frame.flipV));
}

// ---- groups ----

// The coordinates of a group are always just what the boxes of its children cover together, and LibreOffice goes by the
// boxes and not by what the group says. In DrawingML it may be anything. The same group as it is there, with all in its place.
export function closeGroup(group: Group): Group {
  const { background: _, ...rest } = group, children = withBackdrop(group).map((child) => (child.type === 'group' ? closeGroup(child) : child)), closed: Group = { ...rest, children };
  const { frame, inner } = group, around = unlikeChildren(closed, boxOf);
  if (!frame || !around || !inner.width || !inner.height) return closed;
  const { x, y, width, height, rotation = 0, flipH, flipV } = frame, across = width / inner.width, down = height / inner.height;
  // A turned group turns about its middle, which is another one now.
  const [right, below] = [(around.x - inner.x + (around.width - inner.width) / 2) * across * (flipH ? -1 : 1), (around.y - inner.y + (around.height - inner.height) / 2) * down * (flipV ? -1 : 1)];
  const angle = (rotation * Math.PI) / 180, [cos, sin] = [Math.cos(angle), Math.sin(angle)], own = { width: around.width * across, height: around.height * down };
  const middle = { x: x + width / 2 + right * cos - below * sin, y: y + height / 2 + right * sin + below * cos };
  return { ...closed, inner: around, frame: { ...frame, x: middle.x - own.width / 2, y: middle.y - own.height / 2, ...own } };
}

// The same for a group that stands for something with a box of its own, a chart or a diagram: the box stays.
export function fillGroup(group: Group): Group {
  const apart = { ...group, children: group.children.flatMap(textApart) }, filled = withRoom(apart, boxOf);
  return filled === apart ? group : filled;
}

// In diagrams text has a place that is not that of its shape. Old shapes know no such thing: it gets a box of its own.
export function textApart(drawing: Drawing): Drawing[] {
  if (drawing.type !== 'shape' || !drawing.textFrame || !drawing.text) return [drawing];
  const { text, body, listStyle, textFrame, ...shape } = drawing, { style, frame } = shape, { rotation = 0, ...place } = textFrame;
  const box: Shape = {
    type: 'shape', id: `${drawing.id}:text`, textBox: true, frame: { ...place, rotation: (rotation + (frame?.rotation ?? 0)) % 360 }, ...UNSEEN, text, ...(body && { body }), ...(listStyle && { listStyle }), ...(style && { style }),
  };
  return [shape, box];
}
