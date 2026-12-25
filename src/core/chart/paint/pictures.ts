// Bars filled with a picture that is not stretched but piled up.
import type { ShapeLook } from '../../drawing/model.ts';
import { rectPath, type Item, type Rect } from '../../paint/scene.ts';
import type { Space } from './axes.ts';
import type { PointView, SeriesView } from './data.ts';
import type { ChartElement } from './elements.ts';
import { clipped, draw, tagged, type Kit } from './look.ts';

const MOST = 500;

// Undefined if the bar is an ordinary one.
export function pictureBar({ series }: SeriesView, { index, value }: PointView, box: Rect, look: ShapeLook, { lying }: Space, kit: Kit, source: ChartElement): Item[] | undefined {
  const { format, unit = 1 } = series.points?.[index]?.picture ?? series.picture ?? {}, { fill } = look;
  if (fill?.type !== 'image' || (format !== 'stack' && format !== 'stackScale')) return undefined;
  const image = fill.media === undefined ? undefined : kit.environment.images?.(fill.media), across = lying ? box.height : box.width;
  const length = lying ? box.width : box.height, ratio = image ? (lying ? image.width / image.height : image.height / image.width) : 1;
  const each = format === 'stack' ? across * ratio : (length * unit) / Math.max(Math.abs(value), 1e-9);
  if (!(each > 0) || length / each > MOST) return undefined;
  const pieces = Array.from({ length: Math.ceil(length / each - 1e-6) }, (_, i): Item[] => {
    const piece = lying ? { ...box, x: box.x + i * each, width: each } : { ...box, y: box.y + box.height - (i + 1) * each, height: each };
    return draw(kit, rectPath(piece), { fill }, { box: piece });
  });
  return tagged([...clipped(pieces.flat(), box), ...draw(kit, rectPath(box), { ...look, fill: { type: 'none' } }, { box })], source);
}
