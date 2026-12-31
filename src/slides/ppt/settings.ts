// How the presentation is shown (SlideShowDocInfoAtom, MS-PPT 2.6.1), the shows made of some of its slides (2.6.2), and the
// guides to align shapes with (GuideAtom, 2.4.21.11).
import { bytes, concat, findRecord, readUtf16, records, utf16, writeContainer, writeRecord, type OleRecord } from '../../core/ole/records.ts';
import type { ColorContext } from '../../core/color.ts';
import type { CustomShow, Guide, LineBreakRules, ShowSettings } from '../model.ts';
import { distinctNames } from '../names.ts';
import { points, T, units } from './names.ts';
import { stringAt } from './tags.ts';
import { readIndexedColor, writeIndexedColor } from './text-style.ts';

const FLAGS = { auto: 1, still: 2, range: 4, named: 8, window: 0x10, kiosk: 0x20, silent: 0x40, loop: 0x80, noScrollbar: 0x100 } as const;
const NAME = 64, MANUAL = 1;

// The old record is Japanese only. PowerPoint 2000 added two bits per language to the document's version 9 tags.
// In both containers PowerPoint stores the characters forbidden at the *end* in string 0 and those at the start in 1.
const LANGUAGES = ['ko-KR', 'zh-CN', 'zh-TW', 'ja-JP'] as const;
export function readLineBreakRules(environment: readonly OleRecord[], nine: readonly OleRecord[]): LineBreakRules {
  const lists = (source: readonly OleRecord[]) => {
    const record = findRecord(source, T.Kinsoku);
    return record ? records(record) : [];
  };
  const old = lists(environment), newer = lists(nine);
  const level = (list: readonly OleRecord[]) => findRecord(list, T.KinsokuAtom)?.data[0];
  const levels = level(newer) ?? ((level(old) ?? 0) & 3) << 6, strict = (levels >> 6) === 1;
  const language = LANGUAGES.find((_, i) => ((levels >> (2 * i)) & 3) === 2);
  if (!language) return { strict };
  const source = language === 'ja-JP' && level(old) === 2 ? old : newer;
  return { strict, custom: { language, notAtStart: stringAt(source, 1) ?? '', notAtEnd: stringAt(source, 0) ?? '' } };
}

export function writeLineBreakRules({ strict, custom }: LineBreakRules = { strict: true }): { readonly old: Uint8Array; readonly nine: Uint8Array[] } {
  const code = custom ? LANGUAGES.indexOf(custom.language) : -1, level = code === 3 ? 2 : strict ? 1 : 0;
  const container = (value: number, lists: boolean) => writeContainer(T.Kinsoku, [
    writeRecord(T.KinsokuAtom, bytes('u4', value), { instance: 3 }),
    lists && custom && writeRecord(T.String, utf16(custom.notAtEnd)),
    lists && custom && writeRecord(T.String, utf16(custom.notAtStart), { instance: 1 }),
  ], 2);
  const levels = (level << 6) | (code >= 0 ? 2 << (2 * code) : 0);
  return { old: container(level, code === 3), nine: custom || !strict ? [container(levels, code !== 3)] : [] };
}

export function readShow(list: readonly OleRecord[], shows: readonly CustomShow[]): ShowSettings | undefined {
  const data = findRecord(list, T.SlideShowDocInfoAtom)?.data;
  if (!data || data.length < 78) return undefined;
  const view = new DataView(data.buffer, data.byteOffset), flags = view.getUint16(12 + NAME, true), has = (flag: number): boolean => (flags & flag) !== 0;
  const penColor = readIndexedColor(view.getUint32(0, true)), restart = view.getUint32(4, true), named = shows.find(({ name }) => name === readUtf16(data.subarray(12, 12 + NAME)));
  return {
    type: has(FLAGS.kiosk) ? 'kiosk' : has(FLAGS.window) ? 'window' : 'presenter', ...(has(FLAGS.kiosk) && restart > 0 && { restartAfter: restart / 1000 }),
    ...(has(FLAGS.window) && has(FLAGS.noScrollbar) && { scrollbar: false }), ...(has(FLAGS.loop) && { loop: true }), narration: !has(FLAGS.silent),
    ...(has(FLAGS.still) && { animation: false }), ...(!has(FLAGS.auto) && { useTimings: false }),
    ...(has(FLAGS.named) && named ? { slides: { show: named.id } } : has(FLAGS.range) ? { slides: { from: view.getInt16(8, true), to: view.getInt16(10, true) } } : {}),
    ...(penColor && { penColor }),
  };
}

// PowerPoint looks up the selected show and the targets of links by name. The selection has just 31 characters and a zero.
export function namedShows(shows: readonly CustomShow[], selection: ShowSettings['slides']): CustomShow[] {
  const nameOf = distinctNames(), selected = selection && 'show' in selection ? selection.show : undefined;
  return shows.map((show) => ({ ...show, name: nameOf(show.name, show.id === selected ? NAME / 2 - 1 : undefined) }));
}

const slideIndex = (index: number): number => Math.max(1, Math.min(32767, index));

export function writeShow(show: ShowSettings, shows: readonly CustomShow[], colors: ColorContext): Uint8Array {
  const { type, slides, restartAfter = 300, penColor } = show, range = slides && 'from' in slides ? slides : undefined, named = slides && 'show' in slides ? shows.find(({ id }) => id === slides.show) : undefined;
  const flags = (show.useTimings === false ? 0 : FLAGS.auto) | (show.animation === false ? FLAGS.still : 0) | (range ? FLAGS.range : 0) | (named ? FLAGS.named : 0) | (type === 'window' ? FLAGS.window : 0)
    | (type === 'kiosk' ? FLAGS.kiosk : 0) | (show.narration ? 0 : FLAGS.silent) | (show.loop || type === 'kiosk' ? FLAGS.loop : 0) | (type === 'window' && show.scrollbar === false ? FLAGS.noScrollbar : 0);
  const name = new Uint8Array(NAME);
  name.set(utf16(named?.name ?? ''));
  // PowerPoint 2021 refuses to open a file if this is anything but zero or five minutes.
  const delay = type === 'kiosk' && restartAfter !== 0 ? 300000 : 0;
  return writeRecord(T.SlideShowDocInfoAtom, concat([
    writeIndexedColor(penColor, colors), bytes('u4 i2', delay, range ? slideIndex(range.from) : 0, range ? slideIndex(range.to) : 0), name, bytes('u2', flags, 0),
  ]), { version: MANUAL });
}

export function readCustomShows(list: readonly OleRecord[], slide: (id: number) => string | undefined): CustomShow[] {
  const container = findRecord(list, T.NamedShows);
  return (container ? records(container) : []).filter(({ type }) => type === T.NamedShow).map((record, i) => {
    const parts = records(record), data = findRecord(parts, T.NamedShowSlides)?.data ?? new Uint8Array(), view = new DataView(data.buffer, data.byteOffset);
    const slides = Array.from({ length: data.length >> 2 }, (_, at) => slide(view.getUint32(at * 4, true)));
    return { id: String(i), name: stringAt(parts, 0) ?? '', slides: slides.filter((id) => id !== undefined) };
  });
}

export const writeCustomShows = (shows: readonly CustomShow[], slide: (id: string) => number | undefined): Uint8Array => writeContainer(T.NamedShows, shows.map(({ name, slides }) =>
  writeContainer(T.NamedShow, [writeRecord(T.String, utf16(name)), writeRecord(T.NamedShowSlides, bytes('u4', ...slides.map(slide).filter((id) => id !== undefined)))])));

// ---- guides ----

const DIRECTIONS = ['horizontal', 'vertical'] as const, MOST_GUIDES = 8; // of each direction
export const GUIDES_OF = { slides: 0, notes: 1 } as const;

// `list` is the document's list of what it says besides.
export function readGuides(list: readonly OleRecord[], of: number): Guide[] {
  const view = findRecord(list, T.SlideViewInfo, of);
  return (view ? records(view) : []).filter(({ type, data }) => type === T.GuideAtom && data.length >= 8).map(({ data }) => {
    const numbers = new DataView(data.buffer, data.byteOffset);
    return { direction: DIRECTIONS[numbers.getUint32(0, true)] ?? 'vertical', at: points(numbers.getInt32(4, true)) };
  });
}

// How large and from where the page is shown: all of it, whatever the size of the window.
const FITTING = concat([bytes('u4', 100, 100, 100, 100), new Uint8Array(24), bytes('i4', 0, 0), bytes('u1', 1, 0, 0, 0)]);

export function writeGuides(guides: readonly Guide[], of: number): Uint8Array {
  const listed = DIRECTIONS.flatMap((direction, i) => guides.filter((guide) => guide.direction === direction).slice(0, MOST_GUIDES).map(({ at }) => bytes('u4 i4', i, units(at))));
  return writeContainer(T.SlideViewInfo, [writeRecord(T.SlideViewInfoAtom, bytes('u1', 0, 1, 0)), writeRecord(T.ZoomViewInfoAtom, FITTING), ...listed.map((guide) => writeRecord(T.GuideAtom, guide, { instance: 7 }))], of);
}
