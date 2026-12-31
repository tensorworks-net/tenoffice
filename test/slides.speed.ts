// CPU time for slide numbering, lookup during a show, and placeholder matching. ./dev node test/slides.speed.ts [slides]
import { strict as assert } from 'node:assert';
import type { Drawing, Placeholder } from '../src/core/drawing/model.ts';
import { createPresentation } from '../src/slides/create.ts';
import { numberOf } from '../src/slides/layout/paint.ts';
import { onLayout, onMaster } from '../src/slides/resolve/index.ts';
import { currentSlide, slidesOfShow, startShow } from '../src/slides/show/state.ts';

const count = Number(process.argv[2] ?? 10_000);
const slides = Array.from({ length: count }, (_, i) => ({ id: String(i + 256), layout: '1', shapes: [], hidden: i % 19 === 0 }));
const presentation = { ...createPresentation(), slides }, show = startShow(presentation, 0);
function time(label: string, run: () => number): void {
  const expected = run(), times = Array.from({ length: 5 }, () => {
    const start = process.cpuUsage();
    assert.equal(run(), expected);
    const { user, system } = process.cpuUsage(start);
    return (user + system) / 1000;
  });
  console.log(`${label}: ${times.sort((a, b) => a - b)[2]!.toFixed(2)} ms`);
}
time(`number all ${count} slides`, () => slides.reduce((n, slide) => n + numberOf(presentation, slide), 0));
time(`find each of ${count} slides during a show`, () => slides.reduce((n, slide) => n + Number(currentSlide(presentation, { ...show, slide: slide.id })!.id), 0));
time('look up the show order 500 times', () => {
  let total = 0;
  for (let i = 0; i < 500; i++) total += slidesOfShow(presentation).length;
  return total;
});
const kinds: Placeholder['type'][] = ['body', 'object', 'chart', 'title', 'centeredTitle', 'slideImage', 'header', 'date', 'footer', 'slideNumber', 'media', 'table', 'picture', 'subtitle'];
const targets: Placeholder[] = Array.from({ length: 233 }, (_, i) => ({ type: kinds[(i * 13 + 2) % kinds.length]!, ...(i % 9 && { index: i * 7 % 380 }) }));
for (const length of [8, 480]) {
  const shapes: Drawing[] = Array.from({ length }, (_, i) => ({
    type: 'shape', id: String(i), ...((i % 2 || i % 9 === 0) && { placeholder: { type: kinds[(i * 17 + 1) % kinds.length]!, ...(i % 13 && { index: i % 277 }) } }),
  }));
  time(`resolve ${350 * targets.length} placeholders among ${length} shapes`, () => {
    let total = 0;
    for (let repeat = 0; repeat < 350; repeat++) for (const placeholder of targets) {
      total += Number(onLayout(placeholder, shapes)?.id ?? 0) + Number(onMaster(placeholder, shapes)?.id ?? 0);
    }
    return total;
  });
}
