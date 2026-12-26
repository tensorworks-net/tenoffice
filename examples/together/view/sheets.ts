// A workbook in an element, to write in, with the cells that others have selected. The browser scrolls an element as large as the
// sheet, and what is seen of it is drawn on a canvas that stays in sight.
import { canvasFonts } from '@tensorworks-net/tenoffice/core/fonts';
import { PIXELS_PER_POINT, showPage } from '@tensorworks-net/tenoffice/core/paint';
import { parseCell, parseRanges, type Workbook } from '@tensorworks-net/tenoffice/sheets';
import { addSums, select, toggleText } from '@tensorworks-net/tenoffice/sheets/edit';
import { areCells, onCells, sheetInput, sheetOf, type WorkbookSelection } from '@tensorworks-net/tenoffice/sheets/input';
import {
  cellRect, extentOf, geometryOf, loadPainters, needsPainters, paintWindow, prepare, scrollAt, SheetTiles, visibleParts, windowOf, type SheetWindow,
} from '@tensorworks-net/tenoffice/sheets/layout';
import type { Show } from '../kinds.ts';
import { caretMark, element, make, selectedMark, showTabs } from './marks.ts';

const fonts = canvasFonts(), SCALE = PIXELS_PER_POINT;

export const showSheets: Show<Workbook, WorkbookSelection> = async (parent, editor, presence) => {
  let environment = await prepare(editor.document, { fonts, ...await loadPainters(editor.document) });
  const { cells: calculation } = environment;
  const view = element('div', 'window', parent), all = element('div', 'all sheet', view), seen = element('div', 'seen', all);
  const canvas = element('canvas', '', seen), marks = element('div', '', seen), tabs = element('nav', '', parent);
  const tiles = new SheetTiles();
  let window: SheetWindow, frame = 0;
  editor.selection ??= select(0, 'A1');

  // What is seen, by how far the element is scrolled.
  const look = (): SheetWindow => {
    const { document } = editor, { sheet: index } = input, sheet = document.sheets[index]!;
    const scroll = scrollAt(geometryOf(document, sheet, fonts), sheet, view.scrollLeft / SCALE, view.scrollTop / SCALE);
    return (window = windowOf(document, index, scroll, { width: view.clientWidth / SCALE, height: view.clientHeight / SCALE }, environment));
  };
  const inPixels = ({ x, y, width, height }: { x: number; y: number; width: number; height: number }) => ({ x: x * SCALE, y: y * SCALE, width: width * SCALE, height: height * SCALE });

  const draw = (): void => {
    frame = 0;
    look();
    const { shown: { document, selection }, sheet: index, editing, cell, caret } = input, sheet = document.sheets[index]!, extent = extentOf(sheet, window);
    const chosen = areCells(selection) && sheetOf(selection) === index ? selection : undefined, active = chosen && parseCell(chosen.active)!;
    Object.assign(all.style, { width: `${extent.width * SCALE}px`, height: `${extent.height * SCALE}px` });
    const page = paintWindow(document, index, window, environment, {
      tiles, over: input.marks(), ...(chosen && { active: active!, selection: parseRanges(chosen.ranges) }), ...(active && editing && { editing: active }),
    });
    if (needsPainters(document, environment)) void loadPainters(document).then((painters) => { environment = { ...environment, ...painters }; soon(); }); // for a chart that was pasted, say
    void showPage(canvas, page, { fonts, media: document.media });

    marks.replaceChildren();
    for (const { color, name, selection } of presence?.others ?? []) {
      if (!selection || !areCells(selection) || sheetOf(selection) !== index) continue;
      for (const [i, { rect }] of parseRanges(selection.ranges).flatMap((range) => visibleParts(window, range)).entries()) {
        const place = inPixels(rect);
        selectedMark(marks, [place], color);
        if (!i) caretMark(marks, { x: place.x, y: place.y, height: 0 }, color, name);
      }
    }
    if (caret) caretMark(marks, { x: caret.from[0] * SCALE, y: caret.from[1] * SCALE, height: (caret.to[1] - caret.from[1]) * SCALE });
    // A cell that is written in is not in the workbook yet, so it is shown over it.
    if (editing && active) for (const { rect } of visibleParts(window, { top: active.row, bottom: active.row, left: active.column, right: active.column })) {
      const { x, y, width, height } = inPixels(rect), box = element('div', 'cell', marks);
      box.style.cssText = `left:${x}px;top:${y}px;min-width:${width}px;min-height:${height}px`;
      box.append(editing.text.slice(0, editing.to), make('i'), editing.text.slice(editing.to));
    }
    showTabs(tabs, document.sheets.map(({ name }) => name), index, (index) => { input.show(index); view.scrollTo(0, 0); });
    // The field that takes the keys is where the cell is on the sheet, so the browser scrolls there when that is out of sight.
    if (caret) input.place(view.scrollLeft + caret.from[0] * SCALE, view.scrollTop + caret.from[1] * SCALE, (caret.to[1] - caret.from[1]) * SCALE);
    if (cell) {
      const at = cellRect(window.geometry, cell.row, cell.column), { x, y } = window.cells, main = window.panes.at(-1)!.rect;
      input.place((x + at.x) * SCALE, (y + at.y) * SCALE, at.height * SCALE, { left: main.x * SCALE, top: main.y * SCALE, right: at.width * SCALE + 20, bottom: 20 });
    }
  };
  const soon = (): void => { frame ||= requestAnimationFrame(draw); };

  const input = sheetInput({
    editor,
    label: 'Cell',
    view: () => ({ window: window ?? look(), environment }),
    pointAt({ clientX, clientY }) {
      const { left, top } = seen.getBoundingClientRect();
      return [(clientX - left) / SCALE, (clientY - top) / SCALE];
    },
    context: { calculation },
    changed() {
      presence?.update();
      soon();
    },
  });
  // What is calculated from what somebody has changed, whoever that was: first what is in sight. Some functions have to be loaded first.
  calculation.sight = () => (window ?? look()).panes.map(({ cells }) => ({ sheet: input.sheet, ...cells }));
  const show = (): void => { tiles.refresh(); soon(); };
  const deaf = editor.on(({ document, ops }) => {
    calculation.update(document, ops);
    void calculation.finish(undefined, show).then(show);
  });
  const stop = input.listen(all), quiet = presence?.subscribe(soon), watch = new ResizeObserver(soon);
  view.addEventListener('scroll', soon);
  watch.observe(view);
  draw();
  return {
    buttons: {
      Bold: () => input.run(onCells((workbook, selection) => toggleText(workbook, selection, 'bold'))),
      Sum: () => input.run(onCells((workbook, selection) => addSums(workbook, selection, { calculation }))),
    },
    stop() {
      deaf();
      stop();
      quiet?.();
      watch.disconnect();
      cancelAnimationFrame(frame);
      view.remove();
      tabs.remove();
    },
  };
};
