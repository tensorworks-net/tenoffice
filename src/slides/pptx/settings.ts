// What is said about the presentation as a whole, in p:presentation and p:presentationPr: how it is shown, custom shows,
// sections, guides. Its slides and masters are read.ts's and write.ts's.
import type { CustomShow, Guide, LineBreakRules, Presentation, PrintSettings, Section, ShowSettings } from '../model.ts';
import { distinctNames } from '../names.ts';
import { readColor, writeColor } from '../../core/drawing/ooxml/color.ts';
import type { ReadContext, WriteContext } from '../../core/drawing/ooxml/context.ts';
import { child, elements, isElement, xml, type XmlElement } from '../../core/package/xml.ts';
import { attributeNames, flag, integer, readAttributes, seconds, share, writeAttributes, type AttributeTable } from './attributes.ts';
import { extension, keepLeftover, merge } from './extra.ts';
import { distinctGuids, distinctNumbers } from './ids.ts';

export const SECTIONS = '{521415D9-36F7-43E2-AB2F-B90AF26B5E84}';
export const SLIDE_GUIDES = '{EFAFB233-063F-42B5-8137-9DF3F51BA10A}';
export const NOTES_GUIDES = '{2D200454-40CA-4A62-9FC3-DE9A4176ACB9}';

// Save fractional splitter positions in thousandths of a percent, as PowerPoint does.
export function writeView(extra: string | undefined, context: WriteContext): XmlElement {
  const view = merge(xml('p:viewPr'), extra, context), normal = child(view, 'p:normalViewPr');
  if (!normal) return view;
  const children = normal.children.map((pane) => {
    if (!isElement(pane) || (pane.name !== 'p:restoredLeft' && pane.name !== 'p:restoredTop')) return pane;
    const size = pane.attributes['sz'];
    const value = size?.endsWith('%') ? share.read(size) : undefined;
    return value === undefined ? pane : { ...pane, attributes: { ...pane.attributes, sz: share.write(Math.max(0, Math.min(1, value))) } };
  });
  return { ...view, children: view.children.map((node) => node === normal ? { ...normal, children } : node) };
}

// ---- sections and custom shows ----

export function readSections(presentation: XmlElement): Section[] {
  return [...elements(child(extension(presentation, SECTIONS), 'p14:sectionLst'), 'p14:section')].map(({ attributes: { id = '', name = '' }, children }) => ({
    id, name, slides: [...elements(children.find((node) => typeof node === 'object' && 'name' in node && node.name === 'p14:sldIdLst') as XmlElement | undefined)]
      .flatMap((slide) => slide.attributes['id'] ?? []),
  }));
}

export function writeSections(sections: readonly Section[] | undefined, slideNumber: (id: string) => number | undefined): XmlElement | undefined {
  const guid = distinctGuids();
  return sections?.length ? xml('p14:sectionLst', null, sections.map(({ id, name, slides }) => xml('p14:section', { name, id: guid(id) },
    xml('p14:sldIdLst', null, slides.flatMap((slide) => slideNumber(slide) ?? []).map((number) => xml('p14:sldId', { id: number })))))) : undefined;
}

// In these, slides are relationships. `slideOf` gives the id of the slide in a part.
export function readCustomShows(presentation: XmlElement, context: ReadContext): CustomShow[] {
  return [...elements(child(presentation, 'p:custShowLst'), 'p:custShow')].map((show) => ({
    id: show.attributes['id'] ?? '0',
    name: show.attributes['name'] ?? '',
    slides: [...elements(child(show, 'p:sldLst'), 'p:sld')].flatMap((slide) => {
      const part = context.package.relationship(context.source, slide.attributes['r:id'])?.target;
      return (part && context.anchor?.(part)) ?? [];
    }),
  }));
}

// PowerPoint refuses duplicate names, duplicate numbers and references (including links) to missing shows.
export function numberedShows({ customShows = [], show }: Presentation, warn: (message: string) => void): {
  shows: CustomShow[]; settings: ShowSettings | undefined; action: (value: string) => string | undefined;
} {
  const numberOfShow = distinctNumbers(customShows.map(({ id }) => id)), ids = new Map<string, string>(), nameOf = distinctNames();
  const shows = customShows.map(({ id, name, slides }, i) => {
    const number = numberOfShow(id);
    if (!ids.has(id)) ids.set(id, number);
    return { id: number, name: nameOf(name || `Custom Show ${i + 1}`), slides };
  });
  if (shows.some(({ name }, i) => name !== customShows[i]!.name)) warn('Custom shows with empty or repeated names are renamed');
  const numberOf = (id: string) => {
    const number = ids.get(id);
    if (number === undefined) warn('A reference to a missing custom show is left out');
    return number;
  };
  const action = (value: string): string | undefined => {
    const prefix = 'ppaction://customshow?';
    if (!value.startsWith(prefix)) return value;
    const query = new URLSearchParams(value.slice(prefix.length)), id = numberOf(query.get('id') ?? '');
    if (id === undefined) return undefined;
    query.set('id', id);
    return prefix + query.toString();
  };
  if (!show?.slides || !('show' in show.slides)) return { shows, settings: show, action };
  const { slides, ...rest } = show, id = numberOf(slides.show);
  return { shows, settings: id === undefined ? rest : { ...rest, slides: { show: id } }, action };
}

export const writeCustomShows = (shows: readonly CustomShow[] | undefined, context: WriteContext): XmlElement | undefined =>
  shows?.length ? xml('p:custShowLst', null, shows.map(({ id, name, slides }) => xml('p:custShow', { name, id }, xml('p:sldLst', null, slides.flatMap((slide) => {
    const part = context.part?.(slide);
    return part ? xml('p:sld', { 'r:id': context.package.relate(context.source, 'slide', part) }) : [];
  }))))) : undefined;

// ---- guides ----

// Their positions are in eighths of a point.
export function readGuides(list: XmlElement | undefined, ofSheet = false): { guides?: Guide[] } {
  const guides = [...elements(list, 'p15:guide')].map((guide): Guide => {
    const color = readColor(child(guide, 'p15:clr'));
    return {
      direction: guide.attributes['orient'] === 'horz' ? 'horizontal' : 'vertical',
      at: (integer.read(guide.attributes['pos'] ?? '') ?? 0) / 8,
      ...(color && { color }),
      ...(!ofSheet && flag.read(guide.attributes['userDrawn'] ?? '0') && { userDrawn: true }),
    };
  });
  return guides.length ? { guides } : {};
}

export function writeGuides(guides: readonly Guide[] | undefined, warn?: (message: string) => void, name = 'p15:sldGuideLst', ofSheet = false): XmlElement | undefined {
  if (!guides?.length) return undefined;
  return xml(name, null, guides.map(({ direction, at, color, userDrawn }, i) => {
    const position = Math.round(at * 8), pos = Math.max(-0x80000000, Math.min(0x7fffffff, position || 0));
    if (position !== pos) warn?.('Guide positions are limited to signed 32-bit values in eighths of a point');
    return xml('p15:guide', { id: i + 1, orient: direction === 'horizontal' ? 'horz' : undefined, pos, userDrawn: ofSheet || userDrawn },
      xml('p15:clr', null, writeColor(color ?? { rgb: 'A4A3A4' })));
  }));
}

// ---- the show ----

const SHOW: AttributeTable<ShowSettings> = { loop: ['loop', flag], narration: ['showNarration', flag], animation: ['showAnimation', flag], useTimings: ['useTimings', flag] };
const SHOW_TYPES: Readonly<Record<NonNullable<ShowSettings['type']>, readonly [name: string, attributes: AttributeTable<ShowSettings>]>> = {
  presenter: ['p:present', {}], window: ['p:browse', { scrollbar: ['showScrollbar', flag] }], kiosk: ['p:kiosk', { restartAfter: ['restart', seconds] }],
};

export function readShow(presentationProperties: XmlElement | undefined, context: ReadContext): ShowSettings | undefined {
  const element = child(presentationProperties, 'p:showPr');
  if (!element) return undefined;
  const type = (['presenter', 'window', 'kiosk'] as const).find((one) => child(element, SHOW_TYPES[one][0]));
  const range = child(element, 'p:sldRg')?.attributes, show = child(element, 'p:custShow')?.attributes['id'];
  const slides = range ? { from: integer.read(range['st'] ?? '') ?? 1, to: integer.read(range['end'] ?? '') ?? 1 } : show !== undefined ? { show } : undefined;
  const penColor = readColor(child(element, 'p:penClr'));
  return {
    ...(type && { type, ...readAttributes(child(element, SHOW_TYPES[type][0])?.attributes, SHOW_TYPES[type][1]) }),
    ...readAttributes(element.attributes, SHOW),
    ...(slides && { slides }),
    ...(penColor && { penColor }),
    ...keepLeftover(element, {
      attributes: attributeNames(SHOW),
      children: { 'p:present': true, 'p:browse': true, 'p:kiosk': true, 'p:sldAll': true, 'p:sldRg': true, 'p:custShow': true, 'p:penClr': true },
    }, context),
  };
}

export function writeShow(show: ShowSettings, context: WriteContext): XmlElement {
  const { type, slides, penColor, extra } = show;
  const settings = type === 'kiosk' && show.loop === undefined ? { ...show, loop: true } : show;
  return merge(xml('p:showPr', writeAttributes(settings, SHOW),
    type && xml(SHOW_TYPES[type][0], writeAttributes(show, SHOW_TYPES[type][1])),
    !slides ? xml('p:sldAll') : 'show' in slides ? xml('p:custShow', { id: slides.show }) : xml('p:sldRg', { st: slides.from, end: slides.to }),
    penColor && xml('p:penClr', null, writeColor(penColor))), extra, context);
}

// ---- printing ----

const PRINT: AttributeTable<PrintSettings> = { hidden: ['hiddenSlides', flag], framed: ['frameSlides', flag], fitToPaper: ['scaleToFitPaper', flag] };
const COLORS = { color: 'clr', gray: 'gray', blackWhite: 'bw' } as const;

export function readPrint(presentationProperties: XmlElement | undefined, context: ReadContext): PrintSettings | undefined {
  const element = child(presentationProperties, 'p:prnPr');
  if (!element) return undefined;
  const { prnWhat = '', clrMode } = element.attributes, count = Number(/^handouts(\d)$/.exec(prnWhat)?.[1]), perPage = ([1, 2, 3, 4, 6, 9] as const).find((one) => one === count);
  const what = perPage ? 'handouts' : (['slides', 'notes', 'outline'] as const).find((one) => one === prnWhat), colors = (['color', 'gray', 'blackWhite'] as const).find((one) => COLORS[one] === clrMode);
  return {
    ...(what && { what }), ...(perPage && { perPage }), ...(colors && { colors }), ...readAttributes(element.attributes, PRINT),
    ...keepLeftover(element, { attributes: [...attributeNames(PRINT), 'prnWhat', 'clrMode'] }, context),
  };
}
export const writePrint = (print: PrintSettings, context: WriteContext): XmlElement =>
  merge(xml('p:prnPr', { prnWhat: print.what === 'handouts' ? `handouts${print.perPage ?? 6}` : print.what, clrMode: print.colors && COLORS[print.colors], ...writeAttributes(print, PRINT) }), print.extra, context);

// ---- attributes of p:presentation ----

export function readLineBreakRules(root: XmlElement, context: ReadContext): LineBreakRules {
  const strict = flag.read(root.attributes.strictFirstAndLastChars ?? '1') !== false, lists = child(root, 'p:kinsoku');
  if (!lists) return { strict };
  const { lang = '', invalStChars = '', invalEndChars = '' } = lists.attributes;
  // The schema makes lang optional, but PowerPoint refuses the entire deck without one of these four languages.
  const language = (['ja-JP', 'zh-CN', 'zh-TW', 'ko-KR'] as const).find((tag) => tag.toLowerCase() === lang.toLowerCase());
  if (!language) context.warn?.({ message: 'The line breaking language is missing or unsupported. Using Japanese' });
  const custom = { language: language ?? 'ja-JP', notAtStart: invalStChars, notAtEnd: invalEndChars };
  return { strict: strict && custom.language !== 'ja-JP', custom };
}

type Attributes = Pick<Presentation, 'firstSlideNumber' | 'rtl' | 'hideTitleFooters'>;
const flagOff = { read: (value: string) => flag.read(value) === false, write: (value: boolean) => flag.write(!value) };
export const PRESENTATION: AttributeTable<Attributes> = {
  firstSlideNumber: ['firstSlideNum', integer], hideTitleFooters: ['showSpecialPlsOnTitleSld', flagOff], rtl: ['rtl', flag],
};
