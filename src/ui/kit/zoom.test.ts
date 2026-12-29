import { expect, test } from 'vitest';
import { percent, Zoom, zoomControls, type Zoomed, type ZoomState } from './zoom.ts';

function begun(wish?: number, usual?: 'page' | 'width') {
  const sizes: number[] = [], told: ZoomState[] = [], zoom = new Zoom(wish, (now) => { sizes.push(now); }, (state) => { told.push(state); }, usual);
  return { zoom, sizes, told };
}

test('without a wish a page is as wide as there is room for, but not larger than on paper, and a slide fills the window', () => {
  const { zoom, sizes } = begun(), slide = begun(undefined, 'page');
  for (const width of [0.8, 1.6, 0.5]) zoom.fits = { page: 0.4, width };
  expect(sizes).toEqual([0.8, 1, 0.5]);
  slide.zoom.fits = { page: 1.7, width: 2 };
  expect(slide.zoom.now).toBe(1.7);
});

test('what is to fit goes on fitting, and what was given a size keeps that', () => {
  const { zoom, sizes } = begun(1);
  zoom.fits = { page: 0.7, width: 1.4 };
  zoom.set('width');
  zoom.fits = { page: 0.6, width: 1.2 };
  zoom.set('page');
  zoom.set(2);
  zoom.fits = { page: 0.5, width: 0.9 };
  expect(sizes).toEqual([1.4, 1.2, 0.6, 2]);
  zoom.set('width');
  zoom.hold();
  zoom.fits = { page: 0.4, width: 0.8 };
  expect(zoom.now).toBe(0.9);
});

test('whoever shows it is told to begin with, and then only what is new', () => {
  const { zoom, told } = begun(1);
  for (let i = 0; i < 3; i++) zoom.fits = { page: 0.7, width: 1 };
  zoom.fits = { page: 0.7, width: 1.2 };   // as large as before, but it is not all of the width any more
  zoom.set('page');
  expect(told).toEqual([
    { now: 1, least: 0.1, fits: { page: false, width: true } }, { now: 1, least: 0.1, fits: { page: false, width: false } }, { now: 0.7, least: 0.1, fits: { page: true, width: false } },
  ]);
});

test('it goes in steps to both ends, and a slide that fits only below them is seen whole', () => {
  const { zoom } = begun(1), all = (by: 1 | -1): string[] => { const seen: string[] = []; for (let last = NaN; last !== zoom.now; zoom.step(by)) seen.push(percent(last = zoom.now)); return seen; };
  expect(all(1)).toEqual(['100%', '110%', '125%', '150%', '175%', '200%', '300%', '400%', '600%', '800%', '1000%']);
  expect(all(-1).slice(-5)).toEqual(['50%', '33%', '25%', '17%', '10%']);
  zoom.fits = { page: 0.06, width: 0.1 };
  zoom.set('page');
  expect(zoom.state).toMatchObject({ now: 0.06, least: 0.06 });
});

test('its menu offers what would change something', () => {
  const { zoom } = begun(1), on = { zoom } as Zoomed, off = (): string[] => zoomControls('zoom-actual').filter((control) => control.look?.(on).off).map(({ id }) => id);
  zoom.fits = { page: 0.7, width: 1 };
  expect(off()).toEqual(['zoom-actual', 'zoom-width']);
  zoom.set(10);
  expect(off()).toEqual(['zoom-in']);
  zoom.set(0);
  expect(off()).toEqual(['zoom-out']);
  const home = (...as: Parameters<typeof zoomControls>): string[] => zoomControls(...as).filter(({ keys }) => keys === 'Mod+0').map(({ id }) => id);
  expect([home('zoom-page'), home('zoom-actual'), home()]).toEqual([['zoom-page'], ['zoom-actual'], []]);
});

test('what was moved away from where it fitted can be fitted again, though it gets no larger', () => {
  const { zoom, sizes, told } = begun(1);
  zoom.fits = { page: 0.7, width: 1.4 };
  zoom.set('page');
  zoom.stray();
  zoom.stray();
  expect([zoom.state.fits.page, told.length, sizes]).toEqual([false, 3, [0.7]]);
  zoom.set('page');
  expect([zoom.state.fits.page, told.length, sizes]).toEqual([true, 4, [0.7, 0.7]]);
  zoom.set('page');
  expect(sizes).toEqual([0.7, 0.7]);
});
