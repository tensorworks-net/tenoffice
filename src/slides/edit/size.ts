// The size of the slides.
import { Draft, scaleFrame, scaleListStyle, scaleLooks, wholeUnits } from '../../core/drawing/edit/index.ts';
import type { Drawing, Frame } from '../../core/drawing/model.ts';
import type { Edit } from '../../core/document/op.ts';
import { entryOf } from '../../core/entries.ts';
import type { Guide, Master, Presentation, Slide, SlideBase } from '../model.ts';

export type Refit = 'fit' | 'fill' | 'keep';

// The slides become as large as this. What is on them gets as large as still fits ('fit'), or as fills them though some of
// it may reach over the edge ('fill'), or stays as large as it is. Placeholders, and what masters and layouts have, go
// along with the edges.
export function setSlideSize<S>(document: Presentation, selection: S, { width, height }: { readonly width: number; readonly height: number }, refit: Refit = 'fit'): Edit<S> {
  if (!(width > 0 && height > 0) || (width === document.width && height === document.height)) return { ops: [], selection };
  const draft = new Draft(document), change = resized(document, { width, height }, refit);
  draft.set(['width'], width);
  draft.set(['height'], height);
  for (const id of Object.keys(document.masters)) draft.turn(['masters', id], change.standing(entryOf(document.masters, id)!));
  for (const id of Object.keys(document.layouts)) draft.turn(['layouts', id], change.standing(entryOf(document.layouts, id)!));
  for (const [i, slide] of document.slides.entries()) draft.turn(['slides', i], change.slide(slide));
  if (document.defaultText) draft.turn(['defaultText'], scaleListStyle(document.defaultText, change.scale));
  if (document.guides) draft.turn(['guides'], change.guides(document.guides));
  return { ops: draft.ops, selection };
}

type Size = { readonly width: number; readonly height: number };

// How things on a slide of one size are changed to be on one of another.
export function resized(from: Size, to: Size, refit: Refit) {
  const across = to.width / from.width, down = to.height / from.height;
  const scale = refit === 'keep' ? 1 : refit === 'fit' ? Math.min(across, down) : Math.max(across, down);
  const dx = (to.width - from.width * scale) / 2, dy = (to.height - from.height * scale) / 2;
  const covers = ({ x, y, width, height }: Frame): boolean => x <= 0.5 && y <= 0.5 && x + width >= from.width - 0.5 && y + height >= from.height - 0.5;
  const stretched = (frame: Frame): Frame => {
    // Turned by a quarter, its width is what goes down.
    const sideways = Math.abs(((frame.rotation ?? 0) % 180) - 90) < 45, wide = frame.width * (sideways ? down : across), high = frame.height * (sideways ? across : down);
    const x = (frame.x + frame.width / 2) * across, y = (frame.y + frame.height / 2) * down;
    return { ...frame, x: wholeUnits(x - wide / 2), y: wholeUnits(y - high / 2), width: wholeUnits(wide), height: wholeUnits(high) };
  };
  const inProportion = (frame: Frame): Frame => {
    const { x, y } = stretched({ ...frame, x: frame.x + frame.width / 2, y: frame.y + frame.height / 2, width: 0, height: 0 }), { width, height } = scaleFrame(frame, scale);
    return { ...frame, x: x - width / 2, y: y - height / 2, width, height };
  };
  const place = (drawing: Drawing, standing: boolean): Drawing => {
    const scaled = scaleLooks(drawing, scale), { frame } = drawing;
    if (!frame) return scaled;
    const next = drawing.type !== 'table' && (covers(frame) || drawing.placeholder || (standing && drawing.type === 'shape')) ? stretched(frame) : standing ? inProportion(frame) : scaleFrame(frame, scale, dx, dy);
    return { ...scaled, frame: next };
  };
  const guides = (all: readonly Guide[]): Guide[] => all.map((guide) => ({ ...guide, at: guide.at * (guide.direction === 'vertical' ? across : down) }));
  return {
    scale, guides, place,
    // A master or a layout.
    standing: <T extends SlideBase & Pick<Partial<Master>, 'guides' | 'titleStyle' | 'bodyStyle' | 'otherStyle'>>(sheet: T): T => ({
      ...sheet, shapes: sheet.shapes.map((shape) => place(shape, true)), ...(sheet.guides && { guides: guides(sheet.guides) }),
      ...(sheet.titleStyle && { titleStyle: scaleListStyle(sheet.titleStyle, scale) }), ...(sheet.bodyStyle && { bodyStyle: scaleListStyle(sheet.bodyStyle, scale) }),
      ...(sheet.otherStyle && { otherStyle: scaleListStyle(sheet.otherStyle, scale) }),
    }),
    slide: (slide: Slide): Slide => ({
      ...slide, shapes: slide.shapes.map((shape) => place(shape, false)),
      ...(slide.comments && { comments: slide.comments.map((comment) => ({ ...comment, ...(comment.x !== undefined && { x: comment.x * across }), ...(comment.y !== undefined && { y: comment.y * down }) })) }),
    }),
  };
}
