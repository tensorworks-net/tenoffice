// Masters and layouts. Since 2007 a master in the file has its layouts beside it (roundtrip.ts), but only with their
// placeholders. For each of them that adds something to the master there is another, "composite" master, on which older
// programs find all that is behind such a slide, and we what the layout adds. In older files slides have one of a fixed
// number of arrangements of placeholders: a layout is made for each that is in use. The title master, a second one for
// title slides alone, becomes the layout of these.
import type { Drawing, Frame, ListStyle, Placeholder, Shape } from '../../core/drawing/model.ts';
import type { Theme } from '../../core/drawing/theme.ts';
import { entryOf, setEntry } from '../../core/entries.ts';
import { allShapes, readShapes, type ArtProps } from '../../core/ole/art/index.ts';
import { findRecord, records, type OleRecord } from '../../core/ole/records.ts';
import type { FontNames } from '../../core/text/properties.ts';
import { embedded, paragraph, richText, type RichText } from '../../core/text/text.ts';
import type { Layout, Master } from '../model.ts';
import { readClient, type Client } from './client.ts';
import type { PptFile } from './file.ts';
import { dateField, numberField, type Footers } from './footers.ts';
import { T, TEXT } from './names.ts';
import {
  arrangementOf, BLANK, CONTENT, FOOTERS, layoutType, ON_SLIDE, PLACEHOLDERS, SIZES, TITLE_AND_BODY, TITLE_MASTER, TITLE_ONLY, TITLE_SLIDE, TWO_CONTENTS, type Place,
} from './placeholders.ts';
import { readFooterDefaults, readRoundTripLayouts, readRoundTripMap, readRoundTripStyles, readRoundTripTheme, readRoundTripTiming, type TextStyles } from './roundtrip.ts';
import { colorsOf, DEFAULT_SCHEME, mapOf, readScheme, sameScheme, schemeOn, themeOf, type Scheme } from './scheme.ts';
import { behindOf, readPageShapes, type Deck, type Page, type PageShapes } from './shapes.ts';
import { difference, readStyles, wholeStyle, type Styles } from './styles.ts';
import { added, stringAt } from './tags.ts';
import { readAtom, readSlideList, type SlideAtom } from './slide-atom.ts';
import { relit } from './text-shadow.ts';
import { overLevel } from './text-style.ts';
import { readShowInfo } from './transition.ts';

export interface ReadMaster {
  readonly id: string;
  readonly scheme: Scheme;
  readonly behind: ArtProps | undefined;                       // its background
  readonly styles: Styles;
  readonly list: readonly OleRecord[];
  readonly props: ReadonlyMap<number, ArtProps>;
  readonly layouts: Map<string | number, string>;              // ids by what slides call them: the instance, or the arrangement
  readonly clients: ReadonlyMap<string, Client>;               // of what dates, footers and numbers there are, by type
  readonly fixed: boolean;                                     // the file brings the layouts
}

export interface Masters {
  readonly masters: Record<string, Master>;
  readonly layouts: Record<string, Layout>;
  readonly themes: Record<string, Theme>;
  readonly order: readonly string[];
  // What a slide stands on.
  // `clients` and what is `behind` are the master's, or the title master's.
  layoutOf(slide: readonly OleRecord[], atom: SlideAtom): { readonly id: string; readonly master: ReadMaster } & Pick<ReadMaster, 'clients' | 'behind'> | undefined;
}

export interface Size { readonly width: number; readonly height: number }

const u32 = ({ data }: OleRecord, at = 0): number => (at + 4 <= data.length ? new DataView(data.buffer, data.byteOffset).getUint32(at, true) : 0);

const FIRST_ID = 2147483648;
const fontOf = (style: ListStyle | undefined): FontNames | undefined => style?.levels[0]?.character?.font;

const relitAll = (styles: TextStyles | undefined, scheme: Scheme): TextStyles | undefined =>
  styles && Object.fromEntries(Object.entries(styles).map(([name, style]) => [name, relit(style, scheme)]));

export function readMasterStyles(list: readonly OleRecord[], deck: Pick<Deck, 'style'>): Styles {
  return readStyles(list, added(list, 9), added(list, 10), deck.style);
}

// The style that a placeholder's text has on the master, before what shapes there say.
export const styleFor = ({ type }: Placeholder, { titleStyle, bodyStyle, otherStyle }: Pick<Master, 'titleStyle' | 'bodyStyle' | 'otherStyle'>): ListStyle | undefined =>
  (type === 'title' || type === 'centeredTitle' ? titleStyle : type === 'date' || type === 'footer' || type === 'header' || type === 'slideNumber' ? otherStyle : bodyStyle);

export const combined = (under: ListStyle | undefined, over: ListStyle | undefined): ListStyle | undefined => (under && over
  ? { levels: Array.from({ length: Math.max(under.levels.length, over.levels.length) }, (_, level) => overLevel(under.levels[level], over.levels[level])) } : under ?? over);

const textStylesOf = (styles: Styles, deck: Deck, scheme: Scheme): Required<Pick<Master, 'titleStyle' | 'bodyStyle' | 'otherStyle'>> => ({
  titleStyle: wholeStyle(TEXT.title, styles, deck.environment, deck.text, scheme), bodyStyle: wholeStyle(TEXT.body, styles, deck.environment, deck.text, scheme),
  otherStyle: wholeStyle(TEXT.other, styles, deck.environment, deck.text, scheme),
});

export function readMasters(document: readonly OleRecord[], file: PptFile, deck: Deck, size: Size, footers: Footers | undefined): Masters {
  const masters: Record<string, Master> = {}, layouts: Record<string, Layout> = {}, themes: Record<string, Theme> = {}, order: string[] = [];
  const byNumber = new Map<number, ReadMaster>(), titles = new Map<number, Pick<ReadMaster, 'clients' | 'behind'> & { readonly master: ReadMaster; readonly layout: string }>();
  const listed = readSlideList(document, 'masters').flatMap(({ part, id }) => {
    const record = file.part(part, T.MainMaster, T.Slide);
    return record ? [{ record, id, list: records(record) }] : [];
  });
  if (!listed.some(({ record }) => record.type === T.MainMaster)) {
    for (const [i, record] of file.all(T.MainMaster).entries()) listed.push({ record, id: FIRST_ID + i, list: records(record) });
  }
  const main = listed.filter(({ record }) => record.type === T.MainMaster), used = new Set<string>();
  const originals = new Map(main.flatMap(({ id, list }) => {
    const original = findRecord(list, T.RoundTripOriginalMasterId);
    return original && !findRecord(list, T.RoundTripCompositeMasterId) ? [[u32(original), id] as const] : [];
  }));
  const free = (): string => {
    for (let id = FIRST_ID; ; id++) if (!used.has(String(id))) return String(id);
  };
  const claim = (wanted: number | undefined): string => {
    const id = wanted !== undefined && !used.has(String(wanted)) ? String(wanted) : free();
    used.add(id);
    return id;
  };

  // A composite master has its master's shapes, unless the layout hides them, and then the layout's own. The layout is there,
  // and not among those of the master.
  const composites: { readonly id: number; readonly original: number; readonly list: readonly OleRecord[] }[] = [];
  const kept = main.filter(({ id, list }) => {
    const composite = findRecord(list, T.RoundTripCompositeMasterId), original = composite && originals.get(u32(composite));
    if (original !== undefined && original !== id) composites.push({ id, original, list });
    return original === undefined || original === id;
  });
  const layoutsOf = new Map<number, number>(); // of composite masters: the number of the layout
  const onComposite = new Map<number, Pick<ReadMaster, 'styles' | 'scheme' | 'behind'>>(); // what slides on them go by
  const ids = kept.map(({ id, list }) => {
    const original = findRecord(list, T.RoundTripOriginalMasterId);
    return claim(original ? u32(original) : id);
  });

  for (const [i, { id: number, list }] of kept.entries()) {
    const id = ids[i]!, styles = readMasterStyles(list, deck), scheme = readScheme(list) ?? DEFAULT_SCHEME;
    const real = schemeOn(behindOf(list), scheme), text = relitAll(readRoundTripStyles(list, deck.pictures), real) ?? textStylesOf(styles, deck, real);
    const theme = readRoundTripTheme(list, deck.pictures) ?? themeOf(scheme, stringAt(list, 2) || 'Default Design', fontOf(text.titleStyle), fontOf(text.bodyStyle));
    const themeId = `theme${order.length + 1}`;
    setEntry(themes, themeId, theme);
    const page: Page = {
      kind: 'master', styles, scheme, footers, inherited: (placeholder) => styleFor(placeholder, text),
      place: ({ kind, known }) => known ?? { ...kind, ...(kind.type !== 'title' && MASTER_INDEXES[kind.type] && { index: MASTER_INDEXES[kind.type]! }) },
    };
    const read = readPageShapes(list, page, deck), { shapes, background, props } = read;
    const { transition } = readShowInfo(list, deck.objects), timing = readRoundTripTiming(list, deck.pictures), found = new Map(readRoundTripLayouts(list, deck.pictures).map(({ instance, layout }) => [instance, layout]));
    for (const composite of composites) {
      if (composite.original !== number) continue;
      const [only] = readRoundTripLayouts(composite.list, deck.pictures);
      if (!only) continue;
      const taken = new Set(only.layout.shapes.map((shape) => shape.id)), away = (id: number): string => (taken.has(String(id)) ? away(id + APART) : String(id));
      const own = readMasterStyles(composite.list, deck), theirs = readScheme(composite.list) ?? scheme;
      const whole = readPageShapes(composite.list, { ...page, styles: own, scheme: theirs, id: (shape) => away(shape.id) }, deck);
      const override = overrideOf(readRoundTripTheme(composite.list, deck.pictures) ?? { ...theme, ...(!sameScheme(theirs, scheme) && { colors: colorsOf(theirs) }) }, theme);
      const map = override && (readRoundTripMap(composite.list) ?? mapOf(theirs));
      found.set(only.instance, { ...withOwn(only.layout, whole, read), ...(override && { theme: override }), ...(map && { colorMap: map }) });
      layoutsOf.set(composite.id, only.instance);
      onComposite.set(composite.id, { styles: own, scheme: theirs, behind: whole.behind });
    }
    const master: ReadMaster = { id, scheme, behind: read.behind, styles, list, props, layouts: new Map(), clients: footersOf(read), fixed: found.size > 0 };
    byNumber.set(number, master);
    order.push(id);
    for (const [instance, layout] of [...found].sort(([a], [b]) => a - b)) {
      const layoutId = claim(undefined);
      setEntry(layouts, layoutId, { master: id, ...layout });
      master.layouts.set(instance, layoutId);
    }
    setEntry(masters, id, {
      theme: themeId, colorMap: readRoundTripMap(list) ?? mapOf(scheme), layouts: [...master.layouts.values()], ...text, ...readFooterDefaults(list),
      ...(background && { background }), shapes, ...(transition && { transition }), ...(timing && { timing }),
    });
  }
  for (const { id, original } of composites) byNumber.set(id, { ...byNumber.get(original)!, ...onComposite.get(id) });

  const addLayout = (master: ReadMaster, key: string | number, layout: Omit<Layout, 'master'>): string => {
    const id = claim(undefined), of = entryOf(masters, master.id)!;
    setEntry(layouts, id, { master: master.id, ...layout });
    master.layouts.set(key, id);
    setEntry(masters, master.id, { ...of, layouts: [...of.layouts, id] });
    return id;
  };

  // ---- title masters ----

  for (const { record, id, list } of listed) {
    if (record.type !== T.Slide) continue;
    const atom = readAtom(list), master = byNumber.get(atom.master) ?? byNumber.values().next().value;
    if (!master) continue;
    const { id: masterId, styles } = master, of = entryOf(masters, masterId)!, scheme = atom.ownScheme ? readScheme(list) ?? master.scheme : master.scheme;
    const page: Page = {
      kind: 'layout', styles, scheme, footers, master: (shape) => master.props.get(shape),
      behind: atom.masterBackground ? master.behind : undefined, inherited: (placeholder) => combined(styleFor(placeholder, of), masterShape(placeholder, of.shapes)?.listStyle),
      place: ({ kind, known }) => known ?? { ...kind, ...indexOf(kind.type, 1) },
    };
    const read = readPageShapes(list, page, deck), { shapes, background } = read, { transition } = readShowInfo(list, deck.objects);
    const isOwn = background && !atom.masterBackground && JSON.stringify(background) !== JSON.stringify(of.background); // most have their master's again
    const layout = addLayout(master, `title ${id}`, {
      name: arrangementOf(TITLE_MASTER).name, type: 'title', ...(atom.masterShapes || atom.geometry === TITLE_MASTER ? { showMasterShapes: false } : {}), ...(isOwn && { background }), shapes,
      ...(transition && { transition }), ...(atom.ownScheme && { theme: { colors: themeOf(scheme, '').colors, colorsName: 'Office' }, colorMap: mapOf(scheme) }),
    });
    titles.set(id, { master, layout, clients: footersOf(read), behind: atom.masterBackground ? master.behind : read.behind });
  }

  // ---- the layouts of slides ----

  const arranged = (master: ReadMaster, geometry: number, kinds: readonly number[]): string => {
    const key = `${geometry} ${kinds.slice(0, arrangementOf(geometry).text.length).join(' ')}`;
    return master.layouts.get(key) ?? addLayout(master, key, arrange(geometry, kinds, entryOf(masters, master.id)!, master, deck, size));
  };
  for (const master of new Set(byNumber.values())) {
    if (master.fixed) continue;
    const titled = [...titles.values()].some((title) => title.master === master);
    for (const [geometry, ...kinds] of [...(titled ? [] : [[TITLE_SLIDE, 15, 16]]), [TITLE_AND_BODY, 13, 14], [TITLE_ONLY, 13], [BLANK]]) arranged(master, geometry!, kinds);
  }

  // Slides that older versions have made or changed do not name their layout. They get one with places for the same things,
  // but none that only a composite master shows; where there is none, one is made.
  const fitting = (master: ReadMaster, slide: readonly OleRecord[], atom: SlideAtom): string => {
    const { geometry, kinds } = atom.kinds.some(Boolean) ? atom : arrangementOn(slide), types = kinds.filter(Boolean).map((kind) => PLACEHOLDERS[kind]?.type ?? 'object');
    const elsewhere = new Set<string | number>(layoutsOf.values()), own = [...master.layouts].flatMap(([instance, id]) => (elsewhere.has(instance) ? [] : [id]));
    const type = layoutType(geometry, types), wanted = placesOf(types);
    return own.find((id) => entryOf(layouts, id)!.type === type) ?? own.find((id) => placesOf(entryOf(layouts, id)!.shapes.flatMap(({ placeholder }) => placeholder?.type ?? [])) === wanted) ?? arranged(master, geometry, kinds);
  };

  return {
    masters, layouts, themes, order,
    layoutOf: (slide, atom) => {
      const title = titles.get(atom.master);
      if (title) return { ...title, id: title.layout };
      const master = byNumber.get(atom.master) ?? byNumber.values().next().value, content = findRecord(slide, T.RoundTripLayoutId);
      if (!master) return undefined;
      const { fixed, clients, behind } = master, known = fixed ? master.layouts.get((content && u32(content, 4) & 0xffff) ?? layoutsOf.get(atom.master) ?? -1) ?? fitting(master, slide, atom) : undefined;
      return { id: known ?? arranged(master, atom.geometry, atom.kinds), master, clients, behind };
    },
  };
}

const footersOf = ({ shapes, clients }: PageShapes): ReadonlyMap<string, Client> => new Map(shapes.flatMap(({ id, placeholder }) => {
  const client = placeholder && placeholder.type in FOOTERS ? clients.get(id) : undefined;
  return client ? [[placeholder!.type, client] as const] : [];
}));

// What there is place for: a title, one in the middle, and how many other things.
function placesOf(types: readonly Placeholder['type'][]): string {
  const contents = types.filter((type) => type !== 'title' && type !== 'centeredTitle' && !(type in FOOTERS));
  return types.includes('centeredTitle') ? 'centered' : `${types.includes('title') ? 'title' : 'none'} ${contents.length}`;
}

// The arrangement of a slide that does not tell it, by what is on it.
function arrangementOn(slide: readonly OleRecord[]): Pick<SlideAtom, 'geometry' | 'kinds'> {
  const drawing = findRecord(slide, T.Drawing), [container] = drawing ? records(drawing) : [];
  const types = container ? [...allShapes(readShapes(container).shapes)].flatMap((shape) => readClient(shape).placeholder?.kind.type ?? []) : [];
  const others = types.filter((type) => type !== 'title' && type !== 'centeredTitle' && !(type in FOOTERS)).map((type) => entryOf(ON_SLIDE, type) ?? ON_SLIDE.object);
  if (types.includes('centeredTitle')) return { geometry: TITLE_SLIDE, kinds: [ON_SLIDE.centeredTitle, ON_SLIDE.subtitle] };
  if (!types.includes('title')) return others.length ? { geometry: CONTENT, kinds: others.slice(0, 1) } : { geometry: BLANK, kinds: [] };
  return { geometry: others.length > 1 ? TWO_CONTENTS : others.length ? TITLE_AND_BODY : TITLE_ONLY, kinds: [ON_SLIDE.title, ...others.slice(0, 2)] };
}

const APART = 1 << 20;                     // enough for numbers of shapes not to be those of others

const fixed = (shapes: readonly Drawing[]): Drawing[] => shapes.filter(({ placeholder }) => !placeholder);
const said = (props: ArtProps = {}): string => JSON.stringify(props, (name, value: unknown) => (value instanceof Uint8Array ? value.join() : /^fillRect|^bWMode/.test(name) ? undefined : value));

// What a layout's theme has instead of its master's.
function overrideOf(own: Theme, { colors, major, minor }: Theme): Partial<Theme> | undefined {
  const other = (a: object, b: object): boolean => JSON.stringify(a) !== JSON.stringify(b), colored = other(own.colors, colors), lettered = other([own.major, own.minor], [major, minor]);
  return colored || lettered ? {
    ...(colored && { colors: own.colors, ...(own.colorsName && { colorsName: own.colorsName }) }),
    ...(lettered && { major: own.major, minor: own.minor, ...(own.fontsName && { fontsName: own.fontsName }) }),
  } : undefined;
}

// The layout with what a composite master shows beyond its master.
function withOwn(layout: Omit<Layout, 'master'>, whole: PageShapes, master: PageShapes): Omit<Layout, 'master'> {
  const theirs = layout.showMasterShapes === false ? [] : fixed(master.shapes), all = fixed(layout.shapes).length ? [] : fixed(whole.shapes);
  const other = all.findIndex((shape, i) => shape.type !== theirs[i]?.type), own = other < 0 ? [] : all.slice(other);
  const differs = said(whole.behind) !== said(master.behind) && JSON.stringify(whole.background) !== JSON.stringify(master.background);
  const { background = differs ? whole.background : undefined } = layout;
  return { ...layout, ...(background && { background }), ...(own.length && { shapes: [...own, ...layout.shapes] }) };
}

const MASTER_INDEXES: Readonly<Partial<Record<Placeholder['type'], number>>> = { body: 1, date: 2, footer: 3, slideNumber: 4 };

export const indexOf = (type: Placeholder['type'], position: number): { index?: number } =>
  (type === 'title' || type === 'centeredTitle' ? {} : { index: type === 'date' || type === 'footer' || type === 'slideNumber' ? FOOTERS[type] : position });

const masterShape = ({ type }: Placeholder, shapes: readonly Drawing[]): Shape | undefined => {
  const wanted = type === 'centeredTitle' ? 'title' : type === 'subtitle' ? 'body' : type;
  return shapes.find((shape): shape is Shape => shape.type === 'shape' && shape.placeholder?.type === wanted);
};

// ---- made layouts ----

const PROMPTS: Readonly<Partial<Record<Placeholder['type'], string>>> = {
  title: 'Click to edit Master title style', centeredTitle: 'Click to edit Master title style', subtitle: 'Click to edit Master subtitle style',
};
const LEVELS = ['Click to edit Master text styles', 'Second level', 'Third level', 'Fourth level', 'Fifth level'];
const NAMES: Readonly<Partial<Record<Placeholder['type'], string>>> = {
  title: 'Title', centeredTitle: 'Title', subtitle: 'Subtitle', body: 'Text Placeholder', object: 'Content Placeholder', chart: 'Chart Placeholder', table: 'Table Placeholder',
  clipArt: 'Online Image Placeholder', diagram: 'SmartArt Placeholder', media: 'Media Placeholder', picture: 'Picture Placeholder', date: 'Date Placeholder',
  footer: 'Footer Placeholder', slideNumber: 'Slide Number Placeholder', header: 'Header Placeholder', slideImage: 'Slide Image Placeholder',
};
export const nameOf = (type: Placeholder['type'], id: string): string => `${NAMES[type] ?? 'Placeholder'} ${Number(id) - 1}`;

const promptOf = (type: Placeholder['type']): RichText =>
  (PROMPTS[type] ? richText(PROMPTS[type]) : richText(LEVELS.map((text, level) => paragraph(text, level ? { level } : {}))));

const area = (frame: Frame, { x, y, width, height }: Place): Frame => ({
  x: round(frame.x + x * frame.width), y: round(frame.y + y * frame.height), width: round(width * frame.width), height: round(height * frame.height),
});
const round = (value: number): number => Math.round(value * 8) / 8;

function arrange(geometry: number, kinds: readonly number[], master: Master, { styles, scheme, behind }: ReadMaster, deck: Deck, { width, height }: Size): Omit<Layout, 'master'> {
  const { name, places, text } = arrangementOf(geometry), page: Frame = { x: 0, y: 0, width, height };
  const frameOf = (type: 'title' | 'body', otherwise: Place): Frame => masterShape({ type }, master.shapes)?.frame ?? area(page, otherwise);
  const title = frameOf('title', { in: 'page', x: 0.05, y: 0.04, width: 0.9, height: 0.1667 }), body = frameOf('body', { in: 'page', x: 0.05, y: 0.2333, width: 0.9, height: 0.66 });
  const areas = { title, body, page, all: { x: Math.min(title.x, body.x), y: title.y, width: Math.max(title.width, body.width), height: Math.max(title.height, body.y + body.height - title.y) } };
  const shapes: Shape[] = [], types: Placeholder['type'][] = [];
  const add = (placeholder: Placeholder, look: Partial<Shape>): void => {
    const id = String(shapes.length + 2);
    shapes.push({ type: 'shape', id, name: nameOf(placeholder.type, id), placeholder, text: promptOf(placeholder.type), ...look });
  };
  for (const [position, style] of text.entries()) {
    const kind = PLACEHOLDERS[kinds[position] ?? 0] ?? { type: position || text.length === 1 ? 'body' : 'title' } as const, place = places[position];
    const placeholder: Placeholder = { ...kind, ...indexOf(kind.type, position), ...(style === TEXT.halfBody && { size: SIZES[1] }), ...(style === TEXT.quarterBody && { size: SIZES[2] }) };
    const from = styleFor(placeholder, master), listStyle = from && difference(wholeStyle(style, styles, deck.environment, deck.text, schemeOn(behind, scheme)), from);
    const there = masterShape(placeholder, master.shapes)?.frame;
    types.push(kind.type);
    add(placeholder, {
      ...(place ? { frame: area(areas[place.in], place) } : !there && { frame: position ? body : title }), ...(listStyle && { listStyle }),
      ...((kind.type === 'body' || kind.type === 'object') && kind.vertical && { body: { direction: 'eastAsian' } }),
    });
  }
  for (const type of ['date', 'footer', 'slideNumber'] as const) {
    const there = masterShape({ type }, master.shapes);
    if (there) add({ type, ...there.placeholder?.size && { size: there.placeholder.size }, index: FOOTERS[type] }, { text: there.text ?? footerText(type) });
  }
  return { name: name === 'Two Content' && types.every((type) => type !== 'object') ? 'Title and 2-Column Text' : name, type: layoutType(geometry, types), shapes };
}

export const footerText = (type: 'date' | 'footer' | 'slideNumber', footers?: Footers, page?: number): RichText => {
  if (type === 'slideNumber') return richText([paragraph([embedded(numberField(page))])]);
  if (type === 'footer') return richText(footers?.footer ?? '');
  const { date } = footers ?? {};
  return date && 'text' in date ? richText(date.text) : richText([paragraph([embedded(dateField(date?.format ?? 0))])]);
};
