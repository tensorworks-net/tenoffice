// What painting a drawing needs from the document and the application around it.
import type { Rgba, ColorContext } from '../../color.ts';
import type { Paint, Rect } from '../../paint/scene.ts';

export interface PaintEnvironment {
  readonly colors?: ColorContext;
  // A picture's own size in points: its pixels at its resolution. Undefined while unknown.
  readonly images?: (media: string) => { readonly width: number; readonly height: number } | undefined;
}

export const withPlaceholder = <E extends PaintEnvironment>(environment: E, placeholder: Rgba | undefined): E =>
  (placeholder ? { ...environment, colors: { ...environment.colors, placeholder } } : environment);

// A fill that spans more than the shape it is seen in: a group's, or a slide's background.
export interface SharedFill {
  readonly paint: Paint;
  readonly bounds: Rect;
}
