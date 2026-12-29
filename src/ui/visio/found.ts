// What somebody is looking for, under what is selected.
import type { Rgba } from '../../core/color.ts';
import { rectPath, solid, type Scene } from '../../core/paint/scene.ts';
import { selectionRects } from '../../visio/layout/index.ts';
import type { ChartUi } from './ui.ts';

const YELLOW: Rgba = [255, 214, 64, 0.45];

export function foundOn({ found, index, document, view: { environment } }: ChartUi): Scene {
  return found.filter(({ path }) => path[0] === 'pages' && path[1] === index).flatMap((range) => {
    const { rects = [], matrix } = selectionRects(document, range, environment) ?? {};
    return rects.length ? [{ type: 'group', ...(matrix && { transform: matrix }), items: rects.map((rect) => ({ type: 'path', path: rectPath(rect), fill: solid(YELLOW) }) as const) } as const] : [];
  });
}
