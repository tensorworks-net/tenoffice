// A chart in which one series stands out, or one of its points, as when a pointer is over it.
import type { Item, Scene } from '../../paint/scene.ts';
import type { Chart } from '../model.ts';
import { elementOf } from '../paint/elements.ts';
import { meantBy, type ChartPart } from './parts.ts';

const FAINT = 0.25;

// The same scene with everything pale that is of another series, or that is another point of it if `part` is one, also in the
// legend. What belongs to all, as titles and axes do, stays as it is, and so does everything if `part` is of no series. There
// is still the same to be found in it.
export function highlighted(chart: Chart, scene: Scene, part: ChartPart | undefined, opacity = FAINT): Scene {
  const wanted = part && meantBy(chart, part);
  if (!wanted || !('series' in wanted)) return scene;
  const point = 'point' in wanted ? wanted.point : undefined;
  const isOther = (own: ChartPart): boolean => 'series' in own && (own.series !== wanted.series || (point !== undefined && 'point' in own && own.point !== undefined && own.point !== point));
  const shown = (item: Item): Item => {
    const own = elementOf(item), about = own && meantBy(chart, own);
    if (about && isOther(about)) return { type: 'group', items: [item], opacity, source: item.source };
    return item.type === 'group' && (!about || !('series' in about)) ? { ...item, items: item.items.map(shown) } : item;
  };
  return scene.map(shown);
}
