// An OpenDocument link can name a shape. Keep its name in the link while editing,
// and jump to the slide that contains it in a show or in PowerPoint.
import { everyDrawing } from '../../core/drawing/edit/ids.ts';
import type { Slide } from '../model.ts';
import { remember } from './remember.ts';

const byShape = remember((slides: readonly Slide[]) => {
  const names = new Map<string, string | undefined>();
  for (const { id, shapes } of slides) for (const { name } of everyDrawing(shapes)) {
    if (name) names.set(name, names.has(name) && names.get(name) !== id ? undefined : id);
  }
  return names;
});

export function slideLinks<T>(slides: readonly Slide[], byId: (id: string) => T | undefined): (anchor: string) => T | undefined {
  return (anchor) => {
    const direct = byId(anchor);
    if (direct !== undefined) return direct;
    const slide = byShape(slides).get(anchor);
    return slide === undefined ? undefined : byId(slide);
  };
}
