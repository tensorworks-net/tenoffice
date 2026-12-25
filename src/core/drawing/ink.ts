// The picture that ink has for those who cannot draw it. It is larger than the ink by the width of the pen, and so reaches
// beyond the frame, which its negative `stretch` says.
import type { Frame, ImageFill, InkDrawing, Picture } from './model.ts';

export function reaching(outer: Frame | undefined, frame: Frame | undefined): Pick<ImageFill, 'stretch'> | undefined {
  if (!outer || !frame || !(frame.width > 0 && frame.height > 0)) return undefined;
  const left = (outer.x - frame.x) / frame.width, top = (outer.y - frame.y) / frame.height;
  const right = 1 - left - outer.width / frame.width, bottom = 1 - top - outer.height / frame.height;
  return left || top || right || bottom ? { stretch: { left, top, right, bottom } } : undefined;
}

// The same where only the sizes can be compared, as in Word: it reaches as far on each side.
export function reachingAround(outer: Frame | undefined, frame: Frame | undefined): Pick<ImageFill, 'stretch'> | undefined {
  if (!outer || !frame) return undefined;
  return reaching({ ...outer, x: frame.x + (frame.width - outer.width) / 2, y: frame.y + (frame.height - outer.height) / 2 }, frame);
}

// As a picture of its own, in its own frame.
export function pictureOfInk({ id, name = '', frame, image }: InkDrawing): Picture | undefined {
  if (!image) return undefined;
  const { stretch, ...rest } = image;
  const outer = frame && stretch ? {
    ...frame, x: frame.x + stretch.left * frame.width, y: frame.y + stretch.top * frame.height,
    width: frame.width * (1 - stretch.left - stretch.right), height: frame.height * (1 - stretch.top - stretch.bottom),
  } : frame;
  return { type: 'picture', id, name, ...(outer && { frame: outer }), image: rest, geometry: { preset: 'rect' } };
}
