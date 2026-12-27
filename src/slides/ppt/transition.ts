// How a slide comes in and when it goes (SlideShowSlideInfoAtom, MS-PPT 2.6.6).
import { entryOf } from '../../core/entries.ts';
import type { Transition } from '../model.ts';
import { bytes, findRecord, writeRecord, type OleRecord } from '../../core/ole/records.ts';
import { T } from './names.ts';
import type { Objects } from './objects.ts';

type Options = Readonly<Record<string, string>>;

const SIDES = ['l', 'u', 'r', 'd'].map((dir) => ({ dir })), CORNERS = ['lu', 'ru', 'ld', 'rd'].map((dir) => ({ dir }));
const ACROSS = [{ dir: 'horz' }, { dir: 'vert' }], NONE: readonly Options[] = [{}];

// By number: the kind, and its options by the number of the direction. What a .pptx leaves out is the first of `usual`.
const KINDS: Readonly<Record<number, readonly [type: string, directions: readonly (Options | undefined)[], usual?: Options]>> = {
  0: ['cut', [{}, { thruBlk: '1' }]], 1: ['random', NONE], 2: ['blinds', [...ACROSS].reverse(), { dir: 'horz' }], 3: ['checker', ACROSS, { dir: 'horz' }],
  4: ['cover', [...SIDES, ...CORNERS], { dir: 'l' }], 5: ['dissolve', NONE], 6: ['fade', [{ thruBlk: '1' }]], 7: ['pull', [...SIDES, ...CORNERS], { dir: 'l' }],
  8: ['randomBar', ACROSS, { dir: 'horz' }], 9: ['strips', [undefined, undefined, undefined, undefined, ...CORNERS], { dir: 'lu' }], 10: ['wipe', SIDES, { dir: 'l' }],
  11: ['zoom', [{ dir: 'out' }, { dir: 'in' }], { dir: 'out' }],
  13: ['split', [{ orient: 'horz', dir: 'out' }, { orient: 'horz', dir: 'in' }, { orient: 'vert', dir: 'out' }, { orient: 'vert', dir: 'in' }], { orient: 'horz', dir: 'out' }],
  17: ['diamond', NONE], 18: ['plus', NONE], 19: ['wedge', NONE], 20: ['push', SIDES, { dir: 'l' }], 21: ['comb', ACROSS, { dir: 'horz' }], 22: ['newsflash', NONE],
  23: ['fade', NONE], 26: ['wheel', [], { spokes: '4' }], 27: ['circle', NONE],
};
const CUT = 0, WHEEL = 26, SMOOTH_FADE = 23;
const FLAGS = { click: 1, hidden: 4, sound: 0x10, loop: 0x40, stop: 0x100, after: 0x400 } as const;
const SPEEDS = ['slow', 'medium', 'fast'] as const;

export function readShowInfo(list: readonly OleRecord[], objects: Objects): { readonly transition?: Transition; readonly hidden?: true } {
  const data = findRecord(list, T.SlideShowSlideInfoAtom)?.data;
  if (!data || data.length < 13) return {};
  const view = new DataView(data.buffer, data.byteOffset), flags = view.getUint16(10, true), [direction, kind] = [data[8]!, data[9]!];
  const known = KINDS[kind], options = kind === WHEEL ? { spokes: String(direction) } : known?.[1][direction];
  const type = known && options ? known[0] : 'none', sound = flags & FLAGS.sound ? objects.sounds.get(view.getUint32(4, true)) : undefined;
  const speed = SPEEDS[data[12]!] ?? 'fast';
  const transition: Transition = {
    type, ...said(options, known?.[2]), ...((type !== 'none' || speed !== 'fast') && { speed }), ...(!(flags & FLAGS.click) && { onClick: false }),
    ...(flags & FLAGS.after && { after: Math.max(0, view.getInt32(0, true)) / 1000 }),
    ...(sound && { sound: { ...sound, ...(flags & FLAGS.loop && { loop: true }) } }), ...(flags & FLAGS.stop && { sound: 'stop' as const }),
  };
  return { ...((type !== 'none' || Object.keys(transition).length > 1) && { transition }), ...(flags & FLAGS.hidden && { hidden: true as const }) };
}

function said(options: Options | undefined, usual: Options = {}): { options?: Options } {
  const entries = Object.entries(options ?? {}).filter(([name, value]) => entryOf(usual, name) !== value);
  return entries.length ? { options: Object.fromEntries(entries) } : {};
}

// Other numbers of spokes make PowerPoint 2021 refuse the whole presentation.
export const allowedWheel = ({ type, options }: Transition): boolean => type !== 'wheel' || [1, 2, 3, 4, 8].includes(Number(options?.['spokes'] ?? 4));
export const advanceTime = (seconds: number): number => Math.max(0, Math.min(0x7fffffff, Math.round(seconds * 1000)));

function numbersOf({ type, options = {} }: Transition): readonly [kind: number, direction: number] {
  // PowerPoint 2021 distinguishes no transition (2) from a cut (0), even though both are immediate.
  if (type === 'none') return [CUT, 2];
  if (type === 'cut') return [CUT, flag(options['thruBlk']) ? 1 : 0];
  if (type === 'wheel') return [WHEEL, allowedWheel({ type, options }) ? Number(options['spokes'] ?? 4) : 4];
  for (const [kind, [name, directions, usual]] of Object.entries(KINDS)) {
    if (name !== type) continue;
    const wanted = { ...usual, ...options }, found = directions.findIndex((direction) => direction && Object.entries(direction).every(([key, value]) => same(entryOf(wanted, key), value)));
    if (found >= 0 && (Number(kind) !== SMOOTH_FADE || !flag(options['thruBlk']))) return [Number(kind), found];
  }
  return [SMOOTH_FADE, 0];                 // the many that came later: PowerPoint too shows a fade then
}
export const isKnownTransition = ({ type }: Transition): boolean => type === 'none' || Object.values(KINDS).some(([name]) => name === type);
const flag = (value: string | undefined): boolean => value === '1' || value === 'true';
const same = (a: string | undefined, b: string): boolean => a === b || (b === '1' && flag(a));

export function writeShowInfo(transition: Transition | undefined, hidden: boolean | undefined, sound: (media: string, name?: string) => number): Uint8Array | undefined {
  if (!transition && !hidden) return undefined;
  const { onClick = true, after, speed = 'fast', sound: heard } = transition ?? { type: 'none' }, [kind, direction] = numbersOf(transition ?? { type: 'none' });
  const id = heard && heard !== 'stop' ? sound(heard.media, heard.name) : 0;
  const flags = (onClick ? FLAGS.click : 0) | (hidden ? FLAGS.hidden : 0) | (id ? FLAGS.sound : 0) | (heard && heard !== 'stop' && heard.loop ? FLAGS.loop : 0)
    | (heard === 'stop' ? FLAGS.stop : 0) | (after === undefined ? 0 : FLAGS.after);
  return writeRecord(T.SlideShowSlideInfoAtom, bytes('i4 u4 u1 u1 u2 u1 u1 u2', advanceTime(after ?? 0), id, direction, kind, flags, SPEEDS.indexOf(speed), 0, 0));
}
