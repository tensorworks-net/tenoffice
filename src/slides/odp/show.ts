// How the slides are shown, <presentation:settings> (ODF 1.4 §10.9.4.7) ↔ `ShowSettings` and custom shows. Slides go by their names there.
import { parseKept } from '../../core/odf/kept.ts';
import { duration, toDuration } from '../../core/odf/values.ts';
import { elements, serialize, xml, type XmlElement } from '../../core/package/xml.ts';
import type { CustomShow, Presentation, ShowSettings, Slide } from '../model.ts';
import { distinctNames } from '../names.ts';

const OURS: ReadonlySet<string> = new Set(['presentation:endless', 'presentation:pause', 'presentation:full-screen', 'presentation:force-manual', 'presentation:animations', 'presentation:show', 'presentation:start-page']);

export function readShow(element: XmlElement | undefined, ids: ReadonlyMap<string, string>, order: readonly string[]): Pick<Presentation, 'show' | 'customShows'> {
  if (!element) return {};
  const { attributes } = element, get = (name: string): string | undefined => attributes[`presentation:${name}`];
  const customShows = [...elements(element, 'presentation:show')].map(({ attributes: own }, i): CustomShow => ({
    id: String(i), name: own['presentation:name'] ?? '', slides: (own['presentation:pages'] ?? '').split(',').flatMap((name) => ids.get(name) ?? ids.get(name.trim()) ?? []),
  }));
  // A start page overrides a named show, even if it is the first slide (ODF 1.4 §19.423).
  const first = order.indexOf(ids.get(get('start-page') ?? '') ?? ''), pause = duration(get('pause'));
  const chosen = first < 0 && customShows.find(({ name }) => name === get('show'));
  const rest = Object.fromEntries(Object.entries(attributes).filter(([name]) => !OURS.has(name)));
  const show: ShowSettings = {
    ...(get('full-screen') === 'false' && { type: 'window' }), ...(get('endless') === 'true' && { loop: true }), ...(pause && { restartAfter: pause }), ...(get('animations') === 'disabled' && { animation: false }),
    ...(get('force-manual') === 'true' && { useTimings: false }), ...(chosen ? { slides: { show: chosen.id } } : first > 0 ? { slides: { from: first + 1, to: order.length } } : {}),
    ...(Object.keys(rest).length && { extra: serialize(xml('presentation:settings', rest)) }),
  };
  return { ...(Object.keys(show).length && { show }), ...(customShows.length && { customShows }) };
}

// Links and shows go by page names. They must be unique, and a name in a show cannot contain the separator of its list.
function namesFor(slides: readonly Slide[], listed: ReadonlySet<string>, warn: (message: string) => void): Map<string, string> {
  const pageName = distinctNames((n) => ` ${n}`);
  return new Map(slides.map(({ id, name }, i) => {
    let wanted = name || `page${i + 1}`;
    if (listed.has(id) && wanted.includes(',')) {
      warn('Commas in the names of slides in custom shows are replaced by semicolons');
      wanted = wanted.replaceAll(',', ';');
    }
    return [id, pageName(wanted)];
  }));
}

export function writeShow({ show, customShows = [], slides }: Presentation, warn: (message: string) => void): { nameOf: (id: string) => string; settings: XmlElement | undefined } {
  // ODF selects a show by name, so two shows with distinct ids need distinct names as well.
  const range = show?.slides, showName = distinctNames();
  const shows = customShows.map(({ name, slides }) => ({ name: showName(name), slides }));
  let start: string | undefined, chosen: string | undefined;
  if (range && 'show' in range) chosen = shows[customShows.findIndex(({ id }) => id === range.show)]?.name;
  else if (range && (range.to < slides.length || range.from > slides.length)) {
    // A start page alone cannot describe a show that ends early or has lost all its slides.
    chosen = showName(`Slides ${range.from}–${range.to}`);
    shows.push({ name: chosen, slides: slides.slice(Math.max(0, range.from - 1), range.to).map(({ id }) => id) });
  } else if (range) start = slides[range.from - 1]?.id;
  const names = namesFor(slides, new Set(shows.flatMap(({ slides }) => slides)), warn), nameOf = (id: string) => names.get(id) ?? id;
  const element = xml('presentation:settings', {
    ...parseKept(show?.extra ?? '').find(({ name }) => name === 'presentation:settings')?.attributes, 'presentation:start-page': start && nameOf(start), 'presentation:show': chosen, 'presentation:full-screen': show?.type === 'window' ? 'false' : undefined,
    'presentation:endless': show?.loop || show?.type === 'kiosk' ? 'true' : undefined, 'presentation:pause': show?.restartAfter === undefined ? undefined : toDuration(show.restartAfter), 'presentation:force-manual': show?.useTimings === false ? 'true' : undefined,
    'presentation:animations': show?.animation === false ? 'disabled' : undefined,
  }, shows.map(({ name, slides: ids }) => xml('presentation:show', { 'presentation:name': name, 'presentation:pages': ids.map(nameOf).join(',') })));
  return { nameOf, settings: Object.keys(element.attributes).length || element.children.length ? element : undefined };
}
