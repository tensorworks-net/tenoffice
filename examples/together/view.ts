// A Word document in an element, to write in, with what others have selected in it. Only the pages in sight are drawn, and
// those after them are laid out in the pauses.
import type { Editor, Presence } from '@tensorworks-net/tenoffice/core/edit';
import { canvasFonts } from '@tensorworks-net/tenoffice/core/fonts';
import { PIXELS_PER_POINT, showPage, stackPages, type Scene } from '@tensorworks-net/tenoffice/core/paint';
import type { WordDocument } from '@tensorworks-net/tenoffice/word';
import { select } from '@tensorworks-net/tenoffice/word/edit';
import { isDrawn, placeOf, selectedRects, wordInput, type WordInputOptions, type WordSelection } from '@tensorworks-net/tenoffice/word/input';
import { layoutDocument, loadPainters, paintPage, type LaidPage } from '@tensorworks-net/tenoffice/word/layout';

const fonts = canvasFonts();

// What comes back puts an end to it. `through` is for changes that are to be tracked.
export async function showDocument(parent: HTMLElement, editor: Editor<WordDocument, WordSelection>, presence: Presence<WordSelection> | undefined, { through }: Pick<WordInputOptions, 'through'> = {}): Promise<() => void> {
  let layout = layoutDocument(editor.document, { fonts, ...await loadPainters(editor.document) });
  const view = element('div', 'window', parent), all = element('div', 'all', view), pages = element('div', '', all), marks = element('div', '', all);
  const canvases = new Map<number, { readonly page: LaidPage; readonly grips: Scene; readonly canvas: HTMLCanvasElement }>(); // by the number of the page
  let stack = stackPages(layout.expected), frame = 0, stop = (): void => {};
  editor.selection ??= select(['body'], 0);

  const draw = (): void => {
    frame = 0;
    stack = stackPages(layout.expected);
    Object.assign(all.style, { width: `${stack.width}px`, height: `${stack.height}px` });
    const seen = stack.seen(view.scrollTop, view.scrollTop + view.clientHeight).flatMap((index) => layout.pageAt(index) ?? []);
    for (const [index, { canvas }] of canvases) if (!seen.some((page) => page.index === index)) {
      canvas.remove();
      canvases.delete(index);
    }
    for (const page of seen) {
      const known = canvases.get(page.index), grips = input.marks(page.index), canvas = known?.canvas ?? element('canvas', 'page', pages), place = stack.places[page.index]!;
      Object.assign(canvas.style, { left: `${place.x}px`, top: `${place.y}px` });
      if (known?.page !== page || grips.length || known.grips.length) {
        const painted = paintPage(layout.context, page);
        void showPage(canvas, { ...painted, scene: [...painted.scene, ...grips] }, { fonts, media: editor.document.media });
      }
      canvases.set(page.index, { page, grips, canvas });
    }
    marks.replaceChildren();
    const { selection } = input.shown;
    mark(selection, seen, '#000000');
    for (const other of presence?.others ?? []) if (other.selection) mark(other.selection, seen, other.color, other.name);
  };
  const soon = (): void => { frame ||= requestAnimationFrame(draw); };

  // What somebody has selected, and where they write, with their name if it is not oneself.
  const mark = (selection: WordSelection, seen: readonly LaidPage[], color: string, name?: string): void => {
    for (const { page, matrix, rects } of selectedRects(layout, selection, seen)) {
      const { x, y } = stack.places[page]!, box = element('div', 'marks', marks);
      box.style.cssText = `left:${x}px;top:${y}px;transform:scale(${PIXELS_PER_POINT}) matrix(${matrix.join()})`;
      box.style.setProperty('--color', name ? color : '#5a9bf5');
      for (const { x, y, width, height } of rects) element('i', '', box).style.cssText = `left:${x}px;top:${y}px;width:${width}px;height:${height}px`;
    }
    const at = placeOf(layout, selection);
    if (!at) return;
    const [x, y] = stack.place(at), height = at.height * PIXELS_PER_POINT, line = element('div', 'caret', marks);
    line.style.cssText = `left:${x}px;top:${y}px;height:${height}px;rotate:${at.angle}deg`;
    line.hidden = isDrawn(selection) && !name; // drawings that one has selected oneself have handles
    line.style.setProperty('--color', color);
    if (name) element('b', '', line).textContent = name;
    else input.place(x, y, height);
  };

  const input = wordInput({
    editor,
    label: 'Document',
    layout: () => layout,
    ...(through && { through }),
    pointAt({ clientX, clientY }) {
      const { left, top } = all.getBoundingClientRect();
      return stack.at(clientX - left, clientY - top);
    },
    changed() {
      const { document } = input.shown;    // with what is being dragged where the pointer has it
      if (document !== layout.document) {
        layout = layout.update(document);
        stop();
        stop = layout.finishLater(soon);
      }
      presence?.update();                  // what one has selected may be all that is new
      soon();
    },
  });
  stop = layout.finishLater(soon);
  const deaf = input.listen(all), quiet = presence?.subscribe(soon), watch = new ResizeObserver(soon);
  view.addEventListener('scroll', soon);
  watch.observe(view);
  return () => {
    stop();
    deaf();
    quiet?.();
    watch.disconnect();
    cancelAnimationFrame(frame);
    view.remove();
  };
}

export function element<K extends keyof HTMLElementTagNameMap>(name: K, className: string, parent: HTMLElement): HTMLElementTagNameMap[K] {
  return parent.appendChild(Object.assign(document.createElement(name), { className }));
}
