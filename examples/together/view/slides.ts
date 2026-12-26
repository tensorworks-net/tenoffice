// A presentation in an element: one slide to work on, and the names of all to choose from. What others have selected is seen
// if it is on the same slide.
import { shape } from '@tensorworks-net/tenoffice/core/drawing/edit';
import { canvasFonts } from '@tensorworks-net/tenoffice/core/fonts';
import { showPage } from '@tensorworks-net/tenoffice/core/paint';
import type { Presentation } from '@tensorworks-net/tenoffice/slides';
import { insertDrawing, sheetAt, toggleText } from '@tensorworks-net/tenoffice/slides/edit';
import { caretOf, isDrawn, isText, onText, selectedRects, slideInput, type PresentationSelection } from '@tensorworks-net/tenoffice/slides/input';
import { boundsOf, loadPainters, needsPainters, paintSlide, type SlideEnvironment } from '@tensorworks-net/tenoffice/slides/layout';
import type { Show } from '../kinds.ts';
import { caretMark, element, selectedMark, showTabs } from './marks.ts';

const fonts = canvasFonts(), MARGIN = 16;  // around the slide, in pixels

export const showSlides: Show<Presentation, PresentationSelection> = async (parent, editor, presence) => {
  let environment: SlideEnvironment = { fonts, ...await loadPainters(editor.document) }, id = editor.document.slides[0]?.id, scale = 1, frame = 0;
  const view = element('div', 'window', parent), all = element('div', 'all', view), canvas = element('canvas', '', all), marks = element('div', '', all);
  const tabs = element('nav', '', parent);
  // The slide is known by its id, for others may put one in before it. If it is gone, another is shown.
  const index = (): number => Math.max(0, editor.document.slides.findIndex((slide) => slide.id === id));

  const draw = (): void => {
    frame = 0;
    const { shown: { document }, caret } = input, { width, height } = document, now = index(), slide = document.slides[now], path = ['slides', now];
    scale = Math.max(0.1, Math.min((view.clientWidth - 2 * MARGIN) / width, (view.clientHeight - 2 * MARGIN) / height));
    Object.assign(all.style, { width: `${width * scale}px`, height: `${height * scale}px`, margin: `${MARGIN}px auto` });
    if (needsPainters(document, environment)) void loadPainters(document).then((painters) => { environment = { ...environment, ...painters }; soon(); });
    const sheet = slide && sheetAt(document, path);
    if (slide) void showPage(canvas, { width, height, scene: [...paintSlide(document, slide, environment), ...input.marks()] }, { scale, fonts, media: document.media });

    marks.replaceChildren();
    if (caret) {
      const { from: [x, y], to: [, bottom] } = caret, at = { x: x * scale, y: y * scale, height: (bottom - y) * scale };
      caretMark(marks, at);
      input.place(at.x, at.y, at.height);
    }
    for (const { color, name, selection } of presence?.others ?? []) {
      if (!sheet || !selection || 'slides' in selection) continue;
      if (isDrawn(selection)) for (const { path } of selection.drawings) {
        const box = path[1] === now ? boundsOf(sheet, path) : undefined;
        if (box) selectedMark(marks, [box], color, { scale });
      }
      else if (isText(selection) && selection.focus.path[1] === now) {
        const there = { sheet, environment }, caret = caretOf(there, selection);
        for (const { rects, matrix } of selectedRects(there, selection)) selectedMark(marks, rects, color, { scale, matrix });
        if (caret) caretMark(marks, { x: caret.from[0] * scale, y: caret.from[1] * scale, height: (caret.to[1] - caret.from[1]) * scale }, color, name);
      }
    }
    showTabs(tabs, document.slides.map((_, i) => `${i + 1}`), now, (index) => {
      id = editor.document.slides[index]?.id;
      editor.selection = { drawings: [] };
      presence?.update();
      soon();
    });
  };
  const soon = (): void => { frame ||= requestAnimationFrame(draw); };

  const input = slideInput({
    editor,
    label: 'Slide',
    sheet: () => ['slides', index()],
    environment: () => environment,
    zoom: () => scale,
    pointAt({ clientX, clientY }) {
      const { left, top } = all.getBoundingClientRect();
      return [(clientX - left) / scale, (clientY - top) / scale];
    },
    changed() {
      presence?.update();
      soon();
    },
  });
  const deaf = input.listen(all), quiet = presence?.subscribe(soon), stop = editor.on(soon), watch = new ResizeObserver(soon);
  watch.observe(view);
  return {
    buttons: {
      Bold: () => input.run(onText((document, selection, context) => toggleText(document, selection, { bold: true }, context))),
      Shape: () => input.run((document) => insertDrawing(document, ['slides', index(), 'shapes'], shape('ellipse', { x: 60, y: 60, width: 160, height: 100 }))),
    },
    stop() {
      deaf();
      quiet?.();
      stop();
      watch.disconnect();
      cancelAnimationFrame(frame);
      view.remove();
      tabs.remove();
    },
  };
};
