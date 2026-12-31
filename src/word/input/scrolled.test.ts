import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import { blockStarts, paragraph, richText, textLength } from '../../core/text/text.ts';
import { caret } from '../layout/positions.ts';
import { bodyOf, wordDocument } from '../layout/testing.ts';
import type { WordDocument } from '../model.ts';
import { ScrolledPages, type ScrolledOptions } from './scrolled.ts';

const HEIGHT = 300;
const book = (count: number): WordDocument => wordDocument(Array.from({ length: count }, (_, i) => paragraph(`Text ${i}`, i % 7 ? {} : { spaceBefore: 5 })));
const withBlocks = (document: WordDocument, at: number, gone: number, ...texts: readonly string[]): WordDocument =>
  ({ ...document, body: richText(document.body.blocks.toSpliced(at, gone, ...texts.map((text) => paragraph(text)))) });
const opened = (document: WordDocument, options: Partial<ScrolledOptions> = {}): ScrolledPages => {
  const pages = new ScrolledPages(document, { fonts: fixedFonts(), scale: 1, gap: 10, ...options });
  pages.scroll(0, HEIGHT);
  return pages;
};
const positionOf = ({ shown: { layout: { document: { body } } } }: ScrolledPages, block: number) => ({ path: ['body'] as const, offset: blockStarts(body)[block]! });
// The lines that are seen, each with how far it is below the edge of the window.
const linesOf = ({ shown: { seen, scrolled, place } }: ScrolledPages): ReadonlyMap<string, number> => new Map(seen.flatMap((page) => bodyOf(page).flatMap((line) => {
  const [at, ...words] = line.split(' '), y = place({ page: page.index, x: 0, y: Number(at!.split(',')[1]) })[1] - scrolled;
  return y > -20 && y < HEIGHT ? [[words.join(' '), y] as const] : [];
})));

beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); });
afterEach(() => { vi.useRealTimers(); });

test('only what is seen is made at once, and the rest in the pauses', () => {
  const changed = vi.fn(), pages = opened(book(400), { changed });
  expect(pages.shown.layout.pages.length).toBeLessThan(4);
  expect(linesOf(pages).keys().next().value).toBe('Text 0');
  const guess = pages.shown.height;
  changed.mockClear();
  vi.runAllTimers();
  expect(changed).toHaveBeenCalled();
  const { layout, height } = pages.shown;
  expect(layout.complete).toBe(true);
  expect(Math.abs(guess - height) / height).toBeLessThan(0.2);
});

test('those that are not seen can be told to wait', () => {
  const pages = new ScrolledPages(book(400), { fonts: fixedFonts(), scale: 1, gap: 10 });
  pages.isHeld = true;
  pages.scroll(0, HEIGHT);
  vi.runAllTimers();
  expect(pages.shown.layout.complete).toBe(false);
  expect(linesOf(pages).keys().next().value).toBe('Text 0');
  pages.isHeld = false;
  vi.runAllTimers();
  expect(pages.shown.layout.complete).toBe(true);
});

test('whoever scrolls far ahead sees pages from there, which the real ones follow without a jump', () => {
  const pages = opened(book(400)), { height } = pages.shown;
  pages.scroll(height / 2, HEIGHT);
  const { layout, scrolled } = pages.shown, before = linesOf(pages);
  expect([layout.before > 10, layout.pages.length < 8, scrolled]).toEqual([true, true, height / 2]);
  expect(before.size).toBeGreaterThan(3);
  vi.runAllTimers();
  expect([pages.shown.layout.before, pages.shown.layout.complete]).toEqual([0, true]);
  const after = linesOf(pages), stayed = [...before].filter(([line, y]) => Math.abs((after.get(line) ?? NaN) - y) < 0.01);
  expect(stayed.length).toBeGreaterThan(before.size / 3); // another page may end between them
});

test('a page is gone to by its number, on paper and in one column', () => {
  const real = opened(book(400));
  vi.runAllTimers();
  const { layout, place } = real.shown, starts = layout.pages.map((page) => bodyOf(page)[0]!.split(' ').slice(1).join(' '));
  const pages = opened(book(400));
  for (const page of [30, 2, 0, 9999]) {
    pages.goToPage(page);
    const index = Math.min(page, layout.pages.length - 1), { shown } = pages;
    expect([...linesOf(pages).keys()]).toContain(starts[index]);
    if (page < 9999) expect(shown.scrolled, `${page}`).toBe(place({ page, x: 0, y: 0 })[1] - 10);
  }
  const column = opened(book(400), { pageless: { width: 200, margin: 10 } });
  column.goToPage(30);
  expect([...linesOf(column).keys()].slice(0, 2)).toContain(starts[30]);
  vi.runAllTimers();
  expect([...linesOf(column).keys()].slice(0, 2)).toContain(starts[30]);
});

test('the end of the scroll bar is the end of the document', () => {
  const pages = opened(book(400));
  pages.scroll(pages.shown.height - HEIGHT, HEIGHT);
  expect(pages.shown.layout.before).toBeGreaterThan(20);
  expect([...linesOf(pages).keys()]).toContain('Text 399');
  expect(pages.shown.scrolled).toBeLessThanOrEqual(pages.shown.height - HEIGHT);
  pages.scroll(0, HEIGHT);
  expect([pages.shown.scrolled, pages.shown.layout.before]).toEqual([0, 0]);
  expect([...linesOf(pages).keys()]).toContain('Text 0');
});

test('a stack too high for a browser keeps the pages at full size and reaches either end', () => {
  const document = wordDocument(Array.from({ length: 1000 }, (_, i) => paragraph('Page ' + i, { pageBreakBefore: true })), { section: { height: 2000 } });
  const pages = opened(document, { scale: 10 });
  vi.runAllTimers();
  expect(pages.shown.layout.pages).toHaveLength(1000);
  const end = pages.shown.height - HEIGHT;
  expect(end).toBeLessThan(17_000_000);
  for (const [scroll, index] of [[end, 999], [end / 2, 500], [0, 0]] as const) {
    pages.scroll(scroll, HEIGHT);
    const { seen, scrolled, place, at } = pages.shown;
    expect(seen.map((page) => page.index)).toContain(index);
    expect(scrolled).toBeCloseTo(scroll);
    const [x, y] = place({ page: index, x: 10, y: 20 });
    expect(place({ page: index, x: 10, y: 30 })[1] - y).toBeCloseTo(100);
    expect(at(x, y)).toMatchObject({ page: index, x: 10, y: expect.closeTo(20) });
  }
  pages.goToPage(742);
  expect(pages.shown.seen[0]!.index).toBe(742);
  pages.update(document, positionOf(pages, 341));
  expect(pages.shown.seen.map(({ index }) => index)).toContain(341);
  pages.withOptions({ scale: 1 });
  expect(pages.shown.height).toBe(2_010_010);
  expect(pages.shown.seen.map(({ index }) => index)).toContain(341);
});

test('going back from there line by line leaves nothing out', () => {
  const pages = opened(book(400));
  pages.scroll(pages.shown.height / 2, HEIGHT);
  let last = linesOf(pages);
  for (let i = 0; i < 60; i++) {
    pages.scroll(pages.shown.scrolled - 60, HEIGHT);
    const now = linesOf(pages), numbers = [...now.keys()].map((line) => Number(line.split(' ')[1]));
    expect(numbers).toEqual(numbers.map((_, j) => numbers[0]! + j));
    expect([...now.keys()].some((line) => last.has(line))).toBe(true);
    last = now;
  }
});

test('writing goes to the caret if that is far away, and leaves the window alone if not', () => {
  const pages = opened(book(400));
  pages.update(withBlocks(pages.shown.layout.document, 1, 1, 'other'), positionOf(pages, 1));
  expect([pages.shown.scrolled, linesOf(pages).has('other')]).toEqual([0, true]);
  const next = withBlocks(pages.shown.layout.document, 380, 1, 'far');
  pages.update(next, { path: ['body'], offset: blockStarts(next.body)[380]! });
  expect(linesOf(pages).get('far')).toBeCloseTo(HEIGHT / 3);
  const { layout, scrolled } = pages.shown;
  pages.update(withBlocks(next, 380, 1, 'far, more'), positionOf(pages, 380));
  expect([pages.shown.layout.before, pages.shown.scrolled, linesOf(pages).has('far, more')]).toEqual([layout.before, scrolled, true]);
  expect(pages.shown.layout.pages.length).toBeLessThan(10);
});

test('so does the caret alone, in the same document', () => {
  const pages = opened(book(400)), { document } = pages.shown.layout;
  pages.update(document, positionOf(pages, 399));
  expect([...linesOf(pages).keys()]).toContain('Text 399');
  pages.update(document, positionOf(pages, 0));
  expect([linesOf(pages).get('Text 0') !== undefined, pages.shown.layout.before]).toEqual([true, 0]);
});

test('the caret stays at the same height when the real last page replaces the provisional one', () => {
  // The first book leaves less space at the foot of the page, the other gains a break above the caret.
  for (const count of [355, 451]) {
    const blocks = Array.from({ length: count }, (_, i) =>
      paragraph('Text ' + i + (i % 9 === 0 ? ' plus words repeated four times for each such line.' : ''), i % 7 ? {} : { spaceBefore: 5 }));
    const document = wordDocument(blocks, { section: { height: 600 } }), pages = opened(document), last = { path: ['body'], offset: textLength(document.body) - 1 };
    const line = (): number => {
      const { layout, place, scrolled } = pages.shown;
      return place(caret(layout, last, 1, undefined, layout.pages)!)[1] - scrolled;
    };
    pages.update(document, last);
    const before = line();
    expect(before).toBeGreaterThan(0);
    expect(pages.shown.layout.before).toBeGreaterThan(0);
    vi.runAllTimers();
    expect(pages.shown.layout.before).toBe(0);
    expect(line()).toBeCloseTo(before);
    pages.scroll(0, HEIGHT);
    expect(pages.shown.height).toBe(pages.shown.layout.pages.length * 610 + 10);
  }
});

test('what others write before it does not move what is seen', () => {
  for (const isDone of [false, true]) {
    const pages = opened(book(400));
    if (isDone) vi.runAllTimers();
    pages.scroll(pages.shown.height / 2, HEIGHT);
    const [[line, y]] = [...linesOf(pages)].filter(([, y]) => y > 0) as [[string, number]];
    pages.update(withBlocks(pages.shown.layout.document, 3, 0, 'one', 'two', 'three'));
    expect(linesOf(pages).get(line)).toBeCloseTo(y);
  }
});

test('with other fonts what is seen is still seen', () => {
  const pages = opened(book(400));
  vi.runAllTimers();
  pages.scroll(pages.shown.height / 2, HEIGHT);
  const [[line, y]] = [...linesOf(pages)].filter(([, y]) => y > 0) as [[string, number]];
  pages.withOptions({ fonts: fixedFonts() });
  expect(linesOf(pages).get(line)).toBeCloseTo(y);
  expect(pages.shown.layout.pages.length).toBeLessThan(10);
});

test('a document without pages has none before or after', () => {
  const pages = opened(book(400), { pageless: { width: 300, margin: 10 } });
  pages.scroll(pages.shown.height / 2, HEIGHT);
  expect(linesOf(pages).size).toBeGreaterThan(3);
  vi.runAllTimers();
  expect(linesOf(pages).size).toBeGreaterThan(3);
});

test('stopped, it makes nothing more', () => {
  const pages = opened(book(400)), { length } = pages.shown.layout.pages;
  pages.stop();
  vi.runAllTimers();
  expect(pages.shown.layout.pages.length).toBe(length);
});
