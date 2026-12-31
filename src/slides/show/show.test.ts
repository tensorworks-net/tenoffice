import { expect, test } from 'vitest';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import { encodePng } from '../../core/image/png.ts';
import { imagesIn, type Item, type Scene } from '../../core/paint/scene.ts';
import {
  animate, bullets, createPresentation, link, paragraph, picture, pictureFrom, run, shape, type NewPresentation, type NewSlide, type Presentation,
} from '../index.ts';
import { EFFECTS } from '../edit/effects/index.ts';
import type { Picture, Shape } from '../../core/drawing/model.ts';
import { slideAt } from '../animate/index.ts';
import { pptx } from '../pptx/index.ts';
import type { TimeNode } from '../model.ts';
import { frameOf, sheetOf } from '../resolve/index.ts';
import {
  back, blank, click, currentSlide, follow, goTo, isSettled, next, paintNext, paintShow, pause, playing, playingBeside, point, pointAt, progressOf, isToldShow, rehearse, restsFor, resume, shifted, startShow, tick, withFilms, type ShowState,
} from './index.ts';
import { momentOf } from './state.ts';

const environment = { fonts: fixedFonts() };
const deck = (slides: readonly NewSlide[], more: NewPresentation = {}): Presentation => createPresentation({ slides: slides.map((slide, i) => ({ name: 'abcdef'[i]!, ...slide })), ...more });
const at = (presentation: Presentation, state: ShowState): string | undefined => currentSlide(presentation, state)?.name;
const fading = (items: readonly string[]): NewSlide => ({ title: 'T', content: animate(bullets(items), { effect: EFFECTS.entrance.fade, pieces: { by: 'paragraph' }, duration: 1 }) });
const BOX = { x: 100, y: 100, width: 100, height: 100 }, WIDE = pictureFrom(encodePng({ width: 4, height: 2, data: new Uint8Array(32).fill(90) }));
const flat = (scene: Scene): Item[] => scene.flatMap((item) => (item.type === 'group' ? [item, ...flat(item.items)] : [item]));
const texts = (presentation: Presentation, state: ShowState, now: number): string => JSON.stringify(paintShow(presentation, state, now, environment));

test('clicks go through the animations and then on, back takes them away again', () => {
  const all = deck([fading(['one', 'two']), { title: 'End' }]);
  let state = startShow(all, 100);
  const seen = (now: number): boolean[] => ['one', 'two'].map((word) => texts(all, state, now).includes(word));
  expect(seen(100)).toEqual([false, false]);
  state = next(all, state, 101);
  expect([restsFor(all, state, 101.5), restsFor(all, state, 102.1)]).toEqual([0, Infinity]);
  expect(seen(102.1)).toEqual([true, false]);
  state = next(all, next(all, state, 103), 103.1); // faster than it plays
  expect(at(all, state)).toBe('b');
  state = back(all, state, 104);
  expect([at(all, state), seen(104)]).toEqual(['a', [true, true]]);
  state = back(all, state, 105);
  expect(seen(105)).toEqual([true, false]);
  state = next(all, next(all, next(all, state, 106), 107), 108);
  expect([at(all, state), restsFor(all, state, 108)]).toEqual([undefined, Infinity]);
  expect(at(all, next(all, state, 109))).toBe(undefined);
  expect(at(all, back(all, state, 109))).toBe('b');
});

test('hidden slides are passed over, but can be gone to; the end leads back to the beginning in a loop', () => {
  const all = deck([{ title: 'A' }, { title: 'B', hidden: true }, { title: 'C' }], { show: { loop: true } }), start = startShow(all, 0);
  expect(at(all, next(all, start, 1))).toBe('c');
  const hidden = goTo(all, start, { slide: all.slides[1]!.id }, 1);
  expect([at(all, hidden), at(all, next(all, hidden, 2)), at(all, back(all, hidden, 2)), at(all, goTo(all, hidden, 'viewed', 2))]).toEqual(['b', 'c', 'a', 'a']);
  expect(at(all, next(all, next(all, start, 1), 2))).toBe('a');
});

test('the current slide and its neighbors follow a new order and changed hidden flags', () => {
  const original = deck([{ title: 'A' }, { title: 'B' }, { title: 'C', hidden: true }]);
  const start = startShow(original, 0), middle = next(original, start, 1);
  expect(at(original, middle)).toBe('b');
  expect(progressOf(original, middle, 1).slide).toBe(2);
  const [a, b, c] = original.slides, edited = { ...original, slides: [b!, { ...c!, hidden: false }, a!] };
  expect(progressOf(edited, middle, 1).slide).toBe(1);
  expect(at(edited, next(edited, middle, 2))).toBe('c');
  expect(at(edited, back(edited, start, 2))).toBe('c');
  expect(at(original, next(original, middle, 2))).toBeUndefined();
});

test('named drawings lead to one slide, with explicit slide ids taking precedence', () => {
  const base = deck([{ title: 'A' }, { title: 'B' }, { title: 'C' }]);
  const all: Presentation = { ...base, slides: base.slides.map((slide, i) => ({
    ...slide, shapes: [{ ...slide.shapes[0]!, name: i === 1 ? 'Only' : 'Shared' }, { type: 'shape', id: '8', name: i === 1 ? base.slides[2]!.id : 'Other' }],
  })) };
  const first = startShow(all, 0), visit = (anchor: string) => at(all, follow(all, first, { anchor }, 1));
  expect(['Only', 'Shared', 'Missing', all.slides[2]!.id].map(visit)).toEqual(['b', 'a', 'a', 'c']);
});

test('a custom show has its own order, and comes back', () => {
  const plain = deck([{ title: 'A', content: [shape('rect', BOX, { text: 'x', link: { action: 'ppaction://customshow?id=0&return=true' } })] }, { title: 'B' }, { title: 'C' }]);
  const all: Presentation = { ...plain, customShows: [{ id: '0', name: 'Short', slides: [plain.slides[2]!.id, plain.slides[1]!.id] }] };
  let state = startShow(all, 0);
  state = click(all, state, pointAt(all, state, 150, 150, 0, environment), 1);
  const way = [at(all, state)];
  for (let i = 0; i < 3; i++) { state = next(all, state, 2 + i); way.push(at(all, state)); }
  expect(way).toEqual(['c', 'b', 'a', 'b']);
  expect(at(all, startShow(all, 0, { slides: { show: '0' } }))).toBe('c');
});

test('a saved custom show can visit the same slide twice and resume there after a link', async () => {
  const plain = deck([{ title: 'A' }, { title: 'B', hidden: true }, { title: 'C' }, { title: 'D' }]);
  const show = (id: string, order: number[]) => ({ id, name: `Show ${id}`, slides: order.map((i) => plain.slides[i]!.id) });
  const customShows = [show('7', [0, 2, 0, 1, 3]), show('8', [2])];
  const all = await pptx.read!(await pptx.write!({ ...plain, customShows, show: { slides: { show: '7' } } }));
  expect(all.customShows).toEqual(customShows);
  const first = startShow(all, 0), middle = next(all, first, 1), again = next(all, middle, 2), last = next(all, again, 3);
  expect([first, middle, again, last, next(all, last, 4)].map((state) => at(all, state))).toEqual(['a', 'c', 'a', 'd', undefined]);
  expect(at(all, back(all, back(all, last, 4), 5))).toBe('c');
  const hidden = follow(all, again, { anchor: all.slides[1]!.id }, 3);
  expect(at(all, hidden)).toBe('b');
  expect(at(all, next(all, goTo(all, hidden, 'viewed', 4), 5))).toBe('d');
  const away = follow(all, again, { action: 'ppaction://customshow?id=8&return=true' }, 3);
  const returned = next(all, away, 4);
  expect([away, returned, next(all, returned, 5)].map((state) => at(all, state))).toEqual(['c', 'a', 'd']);
});

test('adjacent repetitions each get their own time and respect disabled clicks', () => {
  const transition = { type: 'none', after: 1, onClick: false } as const;
  const plain = deck([{ title: 'A', transition }, { title: 'B', transition }]);
  const [a, b] = plain.slides.map(({ id }) => id);
  const all = { ...plain, customShows: [{ id: '1', name: 'Again', slides: [a!, a!, b!, a!] }], show: { slides: { show: '1' } } };
  const first = startShow(all, 0);
  expect([...rehearse(all, first, environment)].length).toBeGreaterThan(0);
  expect(click(all, first, undefined, 0.5)).toBe(first);
  expect([0, 1, 2, 3, 4].map((time) => at(all, tick(all, first, time)))).toEqual(['a', 'a', 'b', 'a', undefined]);
  const last = goTo(all, first, 'last', 1);
  expect(at(all, goTo(all, last, 'previous', 2))).toBe('b');
  expect(at(all, goTo(all, last, 'next', 2))).toBeUndefined();
});

test('slides go on by themselves when their time is over, once everything on them has played', () => {
  const all = deck([{ ...fading(['one']), transition: { type: 'fade', duration: 2, after: 5 } }, { title: 'B', transition: { type: 'none', after: 3, onClick: false } }, { title: 'C' }]);
  const start = startShow(all, 0);
  expect([restsFor(all, start, 1), restsFor(all, start, 3)]).toEqual([0, 4]);
  expect(tick(all, start, 6.9)).toBe(start);
  const played = tick(all, start, 7.5);
  expect([at(all, played), played.clicks.length, texts(all, played, 8.5).includes('one')]).toEqual(['a', 1, true]);
  expect(at(all, tick(all, played, 8.1))).toBe('b');
  expect(tick(all, played, 8.1).began).toBeCloseTo(8);
  expect(at(all, tick(all, start, 60))).toBe('c'); // after a long sleep
  const second = tick(all, played, 8.1);
  expect(at(all, click(all, second, undefined, 9))).toBe('b');
  expect(at(all, tick(all, start, 100))).toBe('c');
  expect(tick({ ...all, show: { useTimings: false } }, start, 100)).toBe(start);
  // Standing still counts for nothing.
  const still = pause(start, 3);
  expect([tick(all, still, 50), at(all, tick(all, resume(still, 53), 56.9))]).toEqual([still, 'a']);
});

test('a black screen, and what a key does then', () => {
  const all = deck([{ title: 'A' }, { title: 'B' }]), start = startShow(all, 0), black = blank(start, 'black', 5);
  expect(paintShow(all, black, 6, environment)).toMatchObject([{ fill: { color: [0, 0, 0, 1] } }]);
  expect([at(all, next(all, black, 7)), next(all, black, 7).began, blank(black, 'black', 7).screen]).toEqual(['a', 2, undefined]);
});

test('transitions begin where the slide before was left, and a click ends them', () => {
  const all = deck([fading(['one', 'two']), { title: 'B', transition: { type: 'fade', duration: 2 } }]);
  let state = goTo(all, next(all, startShow(all, 0), 1), 'next', 2);
  expect([texts(all, state, 2.5).includes('one'), texts(all, state, 2.5).includes('two')]).toEqual([true, false]);
  expect(restsFor(all, state, 3)).toBe(0);
  state = next(all, state, 3);
  expect([at(all, state), restsFor(all, state, 3), texts(all, state, 3).includes('one')]).toEqual(['b', Infinity, false]);
});

test('links in text, on shapes and on what is behind the slide', () => {
  const plain = deck([{ title: 'A', content: [paragraph(['see ', link('there', '#c'), ' or not'])] }, { title: 'B' }, { title: 'C' }]);
  const button = { ...shape('rect', { x: 900, y: 500, width: 40, height: 30 }, { fill: { type: 'solid', color: { rgb: 'FF0000' } }, link: { action: 'nextslide' } }), id: '77' };
  const all: Presentation = { ...plain, masters: Object.fromEntries(Object.entries(plain.masters).map(([id, master]) => [id, { ...master, shapes: [...master.shapes, button] }])) }, start = startShow(all, 0);
  const slide = all.slides[0]!, frame = frameOf(slide.shapes[1]!, sheetOf(all, slide))!, line = frame.y + 20;
  const spots = Array.from({ length: 40 }, (_, i) => pointAt(all, start, frame.x + i * 10, line, 0, environment)?.link?.anchor);
  expect([spots[1], spots.filter((anchor) => anchor === all.slides[2]!.id).length > 3, spots.at(-1)]).toEqual([undefined, true, undefined]);
  expect(at(all, click(all, start, { link: { anchor: all.slides[2]!.id } }, 1))).toBe('c');
  expect(at(all, click(all, start, pointAt(all, start, 920, 515, 0, environment), 1))).toBe('b');
  expect(pointAt(all, start, 950, 20, 0, environment)).toBeUndefined();
});

test('a link of letters that is followed when they are pointed at', () => {
  const all = deck([{ title: 'A', content: [paragraph([run('over there', { hoverLink: { action: 'nextslide' } })])] }, { title: 'B' }]), start = startShow(all, 0);
  const slide = all.slides[0]!, frame = frameOf(slide.shapes[1]!, sheetOf(all, slide))!;
  expect(pointAt(all, start, frame.x + 40, frame.y + 20, 0, environment)).toMatchObject({ over: { action: 'nextslide' } });
  expect(pointAt(all, start, frame.x + frame.width - 5, frame.y + 20, 0, environment)?.over).toBeUndefined();
});

test('a shape that is clicked plays its own, again each time', () => {
  const all = deck([{ title: 'A', content: [shape('rect', BOX, { name: 'Button', fill: { type: 'solid', color: { rgb: 'FF0000' } } })] }]), slide = all.slides[0]!, id = slide.shapes[1]!.id;
  const spin: TimeNode = { type: 'rotate', duration: 1, fill: 'hold', by: 90, target: { shape: id } };
  const sequence: TimeNode = { type: 'sequence', nodeType: 'interactiveSeq', start: [{ event: 'onClick', target: { shape: id } }], children: [{ type: 'parallel', fill: 'hold', start: [{ delay: 'indefinite' }], children: [spin] }] };
  const own: Presentation = { ...all, slides: [{ ...slide, timing: { root: { type: 'parallel', nodeType: 'tmRoot', children: [sequence] } } }] };
  const spot = pointAt(own, startShow(own, 0), 150, 150, 0, environment);
  expect(spot).toEqual({ shape: id });
  let state = startShow(own, 0);
  for (const now of [1, 3, 5]) state = click(own, state, spot, now);
  expect([restsFor(own, state, 5.5), restsFor(own, state, 7), at(own, state)]).toEqual([0, Infinity, 'a']);
});

test('films start and stop when they are clicked, and are seen instead of their picture', () => {
  const film = { type: 'video/mp4', data: Uint8Array.of(1) }, all = deck([{ title: 'A', content: [picture(WIDE, { frame: BOX, plays: film })] }]), slide = all.slides[0]!, id = slide.shapes[1]!.id;
  let state = startShow(all, 0);
  expect(playing(all, state, 1)).toEqual([]);
  const spot = pointAt(all, state, 150, 150, 1, environment);
  expect(spot).toEqual({ shape: id });
  state = click(all, state, spot, 2);
  expect(playing(all, state, 5)).toMatchObject([{ kind: 'video', shape: id, at: 3, isPaused: false, volume: 0.8 }]);
  const { media, poster } = playing(all, state, 5)[0]!;
  expect([[...imagesIn(paintShow(all, startShow(all, 0), 5, environment))], [...imagesIn(paintShow(all, state, 5, environment))]]).toEqual([[poster], [media]]);
  state = click(all, state, spot, 6);
  expect(playing(all, state, 9)).toMatchObject([{ at: 4, isPaused: true }]);
  expect(playing(all, click(all, state, spot, 10), 11)).toMatchObject([{ at: 5, isPaused: false }]);
  expect(playing(all, blank(click(all, state, spot, 10), 'black', 12), 20)).toMatchObject([{ at: 6, isPaused: true }]);
});

test('what waits for a bookmark in a film begins there, by itself, and once for each time the film gets there', () => {
  const film = { type: 'video/mp4', data: Uint8Array.of(1) }, all = deck([{ title: 'A', content: [picture(WIDE, { frame: BOX, plays: film }), shape('rect', BOX, { name: 'Late' })] }]), slide = all.slides[0]!;
  const [title, player, late] = slide.shapes as [Shape, Picture, Shape], shapes = [title, { ...player, media: { ...player.media!, start: 1, bookmarks: [{ name: 'There', at: 4 }] } }, late];
  const appear: TimeNode = { type: 'set', duration: 0.001, fill: 'hold', attribute: ['style.visibility'], to: 'visible', target: { shape: late.id } };
  const sequence: TimeNode = {
    type: 'sequence', nodeType: 'interactiveSeq', start: [{ event: 'onMediaBookmark', delay: 0, target: { shape: player.id, bookmark: 'There' } }],
    children: [{ type: 'parallel', fill: 'hold', start: [{ delay: 0 }], children: [appear] }],
  };
  const own: Presentation = { ...all, slides: [{ ...slide, shapes, timing: { root: { type: 'parallel', nodeType: 'tmRoot', children: [sequence] } } }] }, clicked = { shape: player.id };
  let state = click(own, tick(own, startShow(own, 0), 1), clicked, 2);
  expect([restsFor(own, state, 3), tick(own, state, 4.9)]).toEqual([2, state]);      // from the second on, the fourth is there after three
  state = click(own, state, clicked, 4);                                             // stands after two of them,
  expect([restsFor(own, state, 50), tick(own, state, 50)]).toEqual([Infinity, state]);
  state = tick(own, click(own, state, clicked, 60), 61.5);                           // and has one to go
  expect(state.clicks.at(-1)).toEqual({ at: 61, shape: `${player.id} There` });
  expect(tick(own, state, 99)).toBe(state);
  const isThere = (seconds: number, one = state): boolean => slideAt(own, own.slides[0]!, 0, 0, environment, momentOf(own, one, seconds).triggered).shapes[late.id]?.visible ?? true;
  expect([isThere(1, startShow(own, 0)), isThere(62)]).toEqual([false, true]);
});

test('a film is as large as the screen, or not to be seen, if its slide says so', () => {
  const INSIDE = { x: 0, y: 0, width: 100, height: 50 };
  const film = { type: 'video/mp4', data: Uint8Array.of(1) }, all = deck([{ title: 'A', content: [picture(WIDE, { frame: BOX, plays: film })] }]), slide = all.slides[0]!, id = slide.shapes[1]!.id;
  const withMedia = (media: TimeNode['media'], length?: number): Presentation => ({ ...all, slides: [{ ...slide, timing: { root: { type: 'parallel', nodeType: 'tmRoot', children: [
    { type: 'video', duration: 'indefinite', target: { shape: id }, media: media! },
    ...(length ? [{ type: 'command', duration: length, command: { type: 'call', text: 'playFrom(0.0)' }, target: { shape: id } } as const] : []),
  ] } } }] });
  const large = withMedia({ fullScreen: true }, 5), hidden = withMedia({ showWhenStopped: false }), pictures = (own: Presentation, state: ShowState, now: number) => flat(paintShow(own, state, now, environment)).flatMap((item) => (item.type === 'image' ? [item.bounds] : []));
  expect([pictures(large, startShow(large, 0), 1), pictures(large, startShow(large, 0), 6)]).toEqual([[{ x: 0, y: 30, width: 960, height: 480 }], [INSIDE]]);
  expect([pictures(hidden, startShow(hidden, 0), 1), pictures(hidden, click(hidden, startShow(hidden, 0), { shape: id }, 1), 2)]).toEqual([[], [INSIDE]]);
});

test('beside a show, a film plays when it is clicked on', () => {
  const film = { type: 'video/mp4', data: Uint8Array.of(1) }, all = deck([{ title: 'A', content: [picture(WIDE, { frame: BOX, plays: film })] }]), slide = all.slides[0]!, shape = slide.shapes[1]!.id;
  expect(playingBeside(slide, [], 9)).toEqual([]);
  const now = playingBeside(slide, [{ at: 1, shape }], 4);
  expect(now).toMatchObject([{ kind: 'video', at: 3, isPaused: false }]);
  expect((withFilms(slide, now).shapes[1] as Picture).image.media).toBe(now[0]!.media);
  expect(playingBeside(slide, [{ at: 1, shape }, { at: 4, shape }], 9)).toMatchObject([{ at: 3, isPaused: true }]);
});

test('sounds of transitions go on until the next', () => {
  const plain = deck([{ title: 'A' }, { title: 'B', transition: { type: 'fade', sound: { media: 'wind', loop: true } } }, { title: 'C' }, { title: 'D', transition: { type: 'none', sound: 'stop' } }]);
  const all: Presentation = { ...plain, media: { ...plain.media, wind: { type: 'audio/wav', data: Uint8Array.of(1) } } };
  let state = next(all, startShow(all, 0), 10);
  expect(playing(all, state, 11)).toMatchObject([{ kind: 'audio', media: 'wind', at: 1, loop: true }]);
  state = next(all, state, 12);
  expect(playing(all, state, 21)).toMatchObject([{ media: 'wind', at: 11 }]);
  expect(playing(all, next(all, state, 22), 23)).toEqual([]);
});

test('what comes next, for whoever speaks', () => {
  const all = deck([fading(['one']), { title: 'Second' }]), start = startShow(all, 0), said = (state: ShowState): string => JSON.stringify(paintNext(all, state, environment));
  expect(said(start)).toContain('one');
  const one = next(all, start, 1);
  expect(said(one)).toContain('Second');
  expect(paintNext(all, next(all, one, 2), environment)).toBeUndefined();
});

test('a show can be told as text', () => {
  const all = deck([fading(['one']), { title: 'B' }]), state = next(all, startShow(all, 0), 1);
  expect(JSON.parse(JSON.stringify(state))).toEqual(state);
  const far = back(all, next(all, next(all, state, 2), 3), 4);
  expect(JSON.parse(JSON.stringify(far))).toEqual(far);
});

test('a random transition is another one each time, for all who watch the same', () => {
  const all = deck([{ title: 'A' }, { title: 'B', transition: { type: 'random', duration: 1 } }]);
  const seen = (started: number): string => texts(all, next(all, startShow(all, started), started + 5), started + 5.4);
  expect(seen(1)).toBe(seen(1));
  expect(new Set(Array.from({ length: 12 }, (_, i) => seen(i))).size).toBeGreaterThan(5);
});

// ---- for whoever presents ----

const thingsIn = (scene: Scene): Item[] => scene.flatMap((item) => (item.type === 'group' ? thingsIn(item.items) : [item]));

test('a slide without a transition is there at once, also when its file says how long one would take', () => {
  const all = deck([{ title: 'A', transition: { type: 'none', duration: 2 } }]);
  expect(restsFor(all, startShow(all, 0), 0.01)).toBe(Infinity);
});

test('a slide at rest is the same thing before, during and after a transition, with all that has come in by itself', () => {
  const own = animate(shape('rect', BOX, { text: 'Self' }), { effect: EFFECTS.entrance.fade, trigger: 'after', duration: 1 });
  const all = deck([{ title: 'A', content: [own] }, { title: 'B', transition: { type: 'push', duration: 1 } }]), begun = startShow(all, 0), gone = next(all, begun, 10);
  expect([[begun, 0], [begun, 5], [gone, 10.3], [gone, 12]].map(([state, now]) => texts(all, state as ShowState, now as number).includes('Self'))).toEqual([false, true, true, false]);
  const groupsIn = (scene: Scene): Item[] => scene.flatMap((item) => (item.type === 'group' ? [item, ...groupsIn(item.items)] : []));
  const during = groupsIn(paintShow(all, gone, 10.3, environment));
  for (const still of [paintShow(all, begun, 5, environment), paintShow(all, gone, 12, environment)]) expect(during).toContain(still[0]);
});

test('whoever has painted the rehearsal has painted everything that the next click shows', () => {
  const all = deck([fading(['one', 'two']), { title: 'B', content: bullets(['three']), transition: { type: 'push', duration: 1 } }]);
  let state = startShow(all, 0);
  for (const [name, length] of [['a', 1], ['a', 1], ['b', 1]] as const) {
    const scenes = [...rehearse(all, state, environment)], known = new Set(scenes.flatMap(thingsIn));
    state = next(all, state, state.began + 10 * (state.clicks.length + 1));
    expect(at(all, state)).toBe(name);
    const began = state.clicks.at(-1)?.at ?? state.began;
    for (const share of [0.1, 0.5, 0.9]) expect(thingsIn(paintShow(all, state, began + length * share, environment)).filter((item) => !known.has(item))).toEqual([]);
  }
  expect([...rehearse(all, state, environment)]).toHaveLength(0); // the end
});

test('all has settled when nothing moves any more but what goes on for ever', () => {
  const once = deck([{ title: 'A', content: animate(shape('rect', BOX), { effect: EFFECTS.emphasis.spin, duration: 1 }) }]);
  const turning = (node: TimeNode): TimeNode => (node.type === 'rotate' ? { ...node, repeat: 'indefinite' } : { ...node, ...(node.children && { children: node.children.map(turning) }) });
  const endless: Presentation = { ...once, slides: once.slides.map((slide) => ({ ...slide, timing: { ...slide.timing, root: turning(slide.timing!.root!) } })) };
  const at = (all: Presentation, seconds: number) => { const state = next(all, startShow(all, 0), 5); return [isSettled(all, state, 5 + seconds), restsFor(all, state, 5 + seconds)]; };
  expect([at(once, 0.5), at(once, 1.5), at(endless, 1.5), isSettled(endless, startShow(endless, 0), 1)]).toEqual([[false, 0], [true, Infinity], [true, 0], true]);
});

test('the state is all that another window needs to show the same', () => {
  const all = deck([fading(['one', 'two']), { title: 'B', notes: 'Slowly' }]);
  const state = point(next(all, startShow(all, 100), 103), { x: 200, y: 150 }), told = JSON.parse(JSON.stringify(state)) as ShowState;
  expect(texts(all, told, 103.5)).toBe(texts(all, state, 103.5));
  expect(progressOf(all, told, 163)).toEqual({ slide: 1, slides: 2, step: 1, steps: 2, seconds: 63 });
  const lights = (state: ShowState): number => thingsIn(paintShow(all, state, 104, environment)).filter((item) => item.type === 'path' && item.fill?.type === 'radial').length;
  expect([lights(told), lights(goTo(all, told, 'next', 104)), lights(blank(told, 'black', 104)), lights(point(told))]).toEqual([1, 1, 0, 0]);
  expect(progressOf(all, goTo(all, told, 'end', 104), 104)).toMatchObject({ slide: 0, step: 0, steps: 0 });
});

test('a show that is told to somebody whose clock is another is the same there', () => {
  const all = deck([fading(['one', 'two']), { title: 'End' }]), here = next(all, next(all, startShow(all, 100), 101), 102), by = -4096; // numbers that add up to the last bit
  const told: unknown = JSON.parse(JSON.stringify({ state: pause(here, 102.25), now: 103 }));
  expect(isToldShow(told)).toBe(true);
  for (const state of [here, pause(here, 102.25)]) expect(texts(all, shifted(state, by), 102.5 + by)).toBe(texts(all, state, 102.5));
});

test('what is no show is not taken for one', () => {
  const all = deck([{ title: 'T' }]), state = startShow(all, 100);
  for (const wrong of [undefined, 'show', { state }, { state, now: '1' }, { state: { ...state, clicks: 'x' }, now: 1 }, { state: { ...state, began: null }, now: 1 }, { state: { ...state, slide: 4 }, now: 1 }, { state: { ...state, sounds: [{}] }, now: 1 }, { state: { ...state, screen: 'red' }, now: 1 }]) expect(isToldShow(wrong)).toBe(false);
});
