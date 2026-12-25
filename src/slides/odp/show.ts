// How the slides are shown, <presentation:settings> (§16.4) ↔ `ShowSettings` and custom shows. Slides go by their names there.
import { duration } from '../../core/odf/values.ts';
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
