// What drawings are called and are allowed (*:cNvPr, *:cNvSpPr, p:nvPr and the like), wherever they stand. The elements
// have the same local names in slides, sheets and charts, under other prefixes; Word leaves out the one around them.
import { entryOf } from '../../entries.ts';
import type { Drawing, MediaPlayback, Placeholder } from '../model.ts';
import { readKept } from '../../package/kept.ts';
import { attribute, child, elements, xml, type XmlElement } from '../../package/xml.ts';
import { keepXml, readTarget, relateMedia, relateUrl, restoreXml, type ReadContext, type WriteContext } from './context.ts';
import { extension, writeExtension } from './extra.ts';
import { readLink, writeLink } from './link.ts';
import { bool, defined, localName, number, unlessEmpty, words } from './values.ts';

type Properties = Pick<Drawing, 'id' | 'name' | 'title' | 'description' | 'hidden' | 'decorative' | 'link' | 'hoverLink' | 'locks' | 'placeholder'>;

export const inner = (element: XmlElement | undefined, name: string): XmlElement | undefined => {
  for (const node of elements(element)) if (localName(node) === name) return node;
  return undefined;
};

// The elements with the properties of a drawing: *:cNvPr, the one for its kind, and p:nvPr.
export function propertiesOf(element: XmlElement): { readonly common?: XmlElement; readonly specific?: XmlElement; readonly application?: XmlElement } {
  const holder = [...elements(element)].find((node) => /^nv\w+Pr$/.test(localName(node))) ?? element;
  const specific = [...elements(holder)].find((node) => /^cNv\w+Pr$/.test(localName(node)));
  return defined({ common: inner(holder, 'cNvPr'), specific, application: inner(holder, 'nvPr') });
}

const DECORATIVE = '{C183D7F6-B498-43B3-948B-1728B52AA6E4}';

const LOCKS = words({
  noGrp: 'group', noUngrp: 'ungroup', noSelect: 'select', noRot: 'rotate', noChangeAspect: 'aspect', noMove: 'move', noResize: 'resize', noEditPoints: 'points',
  noAdjustHandles: 'adjust', noChangeArrowheads: 'arrowheads', noChangeShapeType: 'shapeType', noTextEdit: 'text', noCrop: 'crop', noDrilldown: 'drilldown',
});

// `outer` is Word's wp:docPr, which says more than what is in the drawing itself.
export function readProperties(element: XmlElement, context: ReadContext, outer?: XmlElement, outerSpecific?: XmlElement): Properties {
  const { common: own, specific, application } = propertiesOf(element);
  const common = outer ?? own;
  const text = (name: string): string | undefined => attribute(common, name) || (outer && attribute(own, name)) || undefined;
  const link = inner(common, 'hlinkClick') ?? inner(own, 'hlinkClick'), hover = inner(common, 'hlinkHover');
  const locks = [...elements(specific), ...elements(outerSpecific)].flatMap((node) => (localName(node).endsWith('Locks') ? Object.entries(node.attributes) : []))
    .flatMap(([name, value]) => (bool(value) ? LOCKS.read(name) ?? [] : []));
  return defined<Properties>({
    id: common ? context.ids?.of(common) ?? attribute(common, 'id') ?? '0' : '0',
    name: text('name'),
    title: text('title'),
    description: text('descr'),
    hidden: bool(attribute(common, 'hidden')) || undefined,
    decorative: bool(attribute(child(extension(common, DECORATIVE), 'adec:decorative'), 'val')) || undefined,
    link: link && readLink(link, context),
    hoverLink: hover && readLink(hover, context),
    locks: locks.length ? [...new Set(locks)] : undefined,
    placeholder: application && readPlaceholder(child(application, 'p:ph')),
  });
}

export function writeCommon(name: string, drawing: Drawing, context: WriteContext): XmlElement {
  return xml(name, {
    id: context.ids?.write(drawing.id) ?? drawing.id, name: drawing.name ?? '', descr: drawing.description, hidden: drawing.hidden, title: drawing.title,
  },
    drawing.link && writeLink(drawing.link, 'a:hlinkClick', context),
    drawing.hoverLink && writeLink(drawing.hoverLink, 'a:hlinkHover', context),
    drawing.decorative && writeExtension(DECORATIVE, xml('adec:decorative', { val: 1 })));
}

// The locks that make sense for a kind of drawing. The schema allows no others.
const EVERY = ['group', 'select', 'aspect', 'move', 'resize'], OUTLINE = ['rotate', 'points', 'adjust', 'arrowheads', 'shapeType'];
const ALLOWED: Readonly<Record<string, readonly string[]>> = {
  'a:spLocks': [...EVERY, ...OUTLINE, 'text'],
  'a:cxnSpLocks': [...EVERY, ...OUTLINE],
  'a:picLocks': [...EVERY, ...OUTLINE, 'crop'],
  'a:grpSpLocks': [...EVERY, 'rotate', 'ungroup'],
  'a:graphicFrameLocks': [...EVERY, 'drilldown'],
};
export function writeLocks(name: string, locks: readonly string[] | undefined): XmlElement | undefined {
  const allowed = locks?.filter((lock) => entryOf(ALLOWED, name)!.includes(lock)) ?? [];
  return allowed.length ? xml(name, Object.fromEntries(allowed.map((lock) => [LOCKS.write(lock as 'group')!, 1]))) : undefined;
}

// ---- placeholders ----

const PLACEHOLDER = words({
  obj: 'object', title: 'title', ctrTitle: 'centeredTitle', subTitle: 'subtitle', body: 'body', chart: 'chart', tbl: 'table', clipArt: 'clipArt', dgm: 'diagram',
  media: 'media', pic: 'picture', sldImg: 'slideImage', dt: 'date', ftr: 'footer', hdr: 'header', sldNum: 'slideNumber',
});
const SIZE = words({ full: 'full', half: 'half', quarter: 'quarter' });

const readPlaceholder = (element: XmlElement | undefined): Placeholder | undefined => element && defined<Placeholder>({
  type: PLACEHOLDER.read(attribute(element, 'type')) ?? 'object',
  index: number(attribute(element, 'idx')),
  size: SIZE.read(attribute(element, 'sz')),
  vertical: attribute(element, 'orient') === 'vert' || undefined,
  customPrompt: bool(attribute(element, 'hasCustomPrompt')) || undefined,
});

const writePlaceholder = ({ type, vertical, size, index, customPrompt }: Placeholder): XmlElement => xml('p:ph', {
  type: type === 'object' ? undefined : PLACEHOLDER.write(type), orient: vertical ? 'vert' : undefined, sz: SIZE.write(size), idx: index, hasCustomPrompt: customPrompt,
});

// ---- sound and video ----

const PLAYED = '{DAA4B4D4-6D71-4841-9C94-3DE7FCFB9230}', MICROSOFT_MEDIA = 'http://schemas.microsoft.com/office/2007/relationships/media';
// PowerPoint ends when the DrawingML in a .ppt has a film or a sound: it has only the picture there. In an extension of our own it is
// for ourselves.
const BESIDE = '{492506CB-EA55-40ED-8210-93AD78D3861E}';
const KINDS: Readonly<Record<string, MediaPlayback['kind']>> = { videoFile: 'video', quickTimeFile: 'video', audioFile: 'audio', wavAudioFile: 'audio' };

const seconds = (element: XmlElement | undefined, name: string): number | undefined => {
  const value = number(attribute(element, name));
  return value === undefined ? undefined : value / 1000;
};
const milliseconds = (value: number | undefined): number | undefined => (value === undefined ? undefined : Math.round(value * 1e6) / 1e3);

export function readPlayback(element: XmlElement, context: ReadContext): MediaPlayback | undefined {
  const { application } = propertiesOf(element), holder = extension(application, BESIDE) ?? application;
  const file = [...elements(holder)].find((node) => Object.hasOwn(KINDS, localName(node)));
  if (!file) return undefined;
  const media = child(extension(holder, PLAYED), 'p14:media');
  const trim = child(media, 'p14:trim'), fade = child(media, 'p14:fade'), more = child(media, 'p14:extLst');
  const own = readTarget(attribute(file, 'r:link') ?? attribute(file, 'r:embed'), context);
  const embedded = readTarget(attribute(media, 'r:embed') ?? attribute(media, 'r:link'), context);
  const bookmarks = [...elements(child(media, 'p14:bmkLst'))].map((mark) => ({ name: attribute(mark, 'name') ?? '', at: seconds(mark, 'time') ?? 0 }));
  return defined<MediaPlayback>({
    kind: entryOf(KINDS, localName(file))!,
    media: embedded.media ?? own.media,
    url: own.url ?? embedded.url,
    start: seconds(trim, 'st'),
    end: seconds(trim, 'end'),
    fadeIn: seconds(fade, 'in'),
    fadeOut: seconds(fade, 'out'),
    bookmarks: unlessEmpty(bookmarks),
    extra: more && keepXml(more, context),
  });
}

function writePlayback({ kind, media, url, start, end, fadeIn, fadeOut, bookmarks, extra }: MediaPlayback, context: WriteContext): XmlElement[] {
  const embedded = relateMedia(media, context, 'media', MICROSOFT_MEDIA);
  const trim = start !== undefined || end !== undefined, fade = fadeIn !== undefined || fadeOut !== undefined;
  const linked = !embedded && (trim || fade || bookmarks || extra) ? relateUrl(url, context, 'media', MICROSOFT_MEDIA) : undefined;
  const content = [
    xml(kind === 'video' ? 'a:videoFile' : 'a:audioFile', { 'r:link': relateUrl(url, context, kind) ?? relateMedia(media, context, kind) ?? '' }),
    ...(embedded || linked ? [xml('p:extLst', null, xml('p:ext', { uri: PLAYED }, xml('p14:media', { 'r:embed': embedded, 'r:link': linked },
      trim && xml('p14:trim', { st: milliseconds(start), end: milliseconds(end) }),
      fade && xml('p14:fade', { in: milliseconds(fadeIn), out: milliseconds(fadeOut) }),
      bookmarks && xml('p14:bmkLst', null, bookmarks.map(({ name, at }) => xml('p14:bmk', { name, time: milliseconds(at) }))),
      extra && readKept(restoreXml(extra, context)))))] : []),
  ];
  return context.beside ? [xml('p:extLst', null, xml('p:ext', { uri: BESIDE }, content))] : content;
}

// p:nvPr, which only slides have.
export const writeApplication = (drawing: Drawing, context: WriteContext): XmlElement => xml('p:nvPr', null,
  drawing.placeholder && writePlaceholder(drawing.placeholder),
  drawing.type === 'picture' && drawing.media && writePlayback(drawing.media, context));
