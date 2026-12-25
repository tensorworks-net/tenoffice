// How the slides are shown, <presentation:settings> (§16.4) ↔ `ShowSettings` and custom shows. Slides go by their names there.
import { parseKept } from '../../core/odf/kept.ts';
import { duration, toDuration } from '../../core/odf/values.ts';
import { elements, serialize, xml, type XmlElement } from '../../core/package/xml.ts';
import type { CustomShow, Presentation, ShowSettings } from '../model.ts';

const OURS: ReadonlySet<string> = new Set(['presentation:endless', 'presentation:pause', 'presentation:full-screen', 'presentation:force-manual', 'presentation:animations', 'presentation:show', 'presentation:start-page']);

export function readShow(element: XmlElement | undefined, ids: ReadonlyMap<string, string>, order: readonly string[]): Pick<Presentation, 'show' | 'customShows'> {
  if (!element) return {};
  const { attributes } = element, get = (name: string): string | undefined => attributes[`presentation:${name}`];
  const customShows = [...elements(element, 'presentation:show')].map(({ attributes: own }, i): CustomShow => ({
    id: String(i), name: own['presentation:name'] ?? '', slides: (own['presentation:pages'] ?? '').split(',').flatMap((name) => ids.get(name.trim()) ?? []),
  }));
  const chosen = customShows.find(({ name }) => name === get('show')), first = order.indexOf(ids.get(get('start-page') ?? '') ?? ''), pause = duration(get('pause'));
  const rest = Object.fromEntries(Object.entries(attributes).filter(([name]) => !OURS.has(name)));
  const show: ShowSettings = {
    ...(get('full-screen') === 'false' && { type: 'window' }), ...(get('endless') === 'true' && { loop: true }), ...(pause && { restartAfter: pause }), ...(get('animations') === 'disabled' && { animation: false }),
    ...(get('force-manual') === 'true' && { useTimings: false }), ...(chosen ? { slides: { show: chosen.id } } : first > 0 ? { slides: { from: first + 1, to: order.length } } : {}),
    ...(Object.keys(rest).length && { extra: serialize(xml('presentation:settings', rest)) }),
  };
  return { ...(Object.keys(show).length && { show }), ...(customShows.length && { customShows }) };
}

export function writeShow({ show, customShows = [], slides }: Pick<Presentation, 'show' | 'customShows' | 'slides'>, nameOf: (slide: string) => string): XmlElement | undefined {
  const range = show?.slides, first = range && 'from' in range ? slides[range.from - 1] : undefined, chosen = range && 'show' in range ? customShows.find(({ id }) => id === range.show) : undefined;
  const element = xml('presentation:settings', {
    ...parseKept(show?.extra ?? '').find(({ name }) => name === 'presentation:settings')?.attributes, 'presentation:start-page': first && nameOf(first.id), 'presentation:show': chosen?.name, 'presentation:full-screen': show?.type === 'window' ? 'false' : undefined,
    'presentation:endless': show?.loop || show?.type === 'kiosk' ? 'true' : undefined, 'presentation:pause': show?.restartAfter === undefined ? undefined : toDuration(show.restartAfter), 'presentation:force-manual': show?.useTimings === false ? 'true' : undefined,
    'presentation:animations': show?.animation === false ? 'disabled' : undefined,
  }, customShows.map(({ name, slides: ids }) => xml('presentation:show', { 'presentation:name': name, 'presentation:pages': ids.map(nameOf).join(',') })));
  return Object.keys(element.attributes).length || element.children.length ? element : undefined;
}
