// What is said of something on the sheet when the pointer rests on it: comments, where a link leads, what a filter shows.
import { commentAt, validationAt } from '../../sheets/layout/extras.ts';
import { tooltipOf } from '../../sheets/layout/tooltips.ts';
import { clamp, h, setStyle } from '../kit/dom.ts';
import { saidIn } from './sides/comments.ts';
import type { SheetsUi } from './ui.ts';

export function hovering(ui: SheetsUi): (event: MouseEvent | undefined) => void {
  let card: HTMLElement | undefined;
  return (event) => {
    card?.remove();
    card = undefined;
    if (!event || ui.input.editing || ui.kit.isOpen) return;
    const hit = ui.hitAt(event), { sheet, index, document } = ui, comment = hit?.type === 'cell' ? commentAt(sheet, hit.row, hit.column) : undefined, link = tooltipOf(document, index, hit), hint = hit?.type === 'cell' ? validationAt(sheet, hit.row, hit.column)?.prompt : undefined, asked = hint?.show === true ? hint.message : undefined;
    if (!comment && !link && !asked) return;
    const all = comment ? [comment, ...(sheet.comments ?? []).filter(({ parent }) => parent === comment.id)] : [];
    card = h('div', { class: 'to-tip', style: { 'max-width': '300px', 'white-space': 'pre-wrap', 'overflow-wrap': 'anywhere' } },
      ...all.map((one) => { const { author, text } = saidIn(document, one); return h('div', {}, h('b', { style: { 'font-weight': '600' } }, `${author}\n`), text); }), link && h('div', {}, link), asked && h('div', {}, asked));
    ui.shell.root.append(card);
    const { width, height } = card.getBoundingClientRect(), box = hit?.type === 'cell' ? ui.view.boxOf({ top: hit.row, bottom: hit.row, left: hit.column, right: hit.column }) : undefined, { left, top } = ui.view.seen.getBoundingClientRect();
    const x = box ? left + box.x + box.width + 6 : event.clientX + 12, y = box ? top + box.y : event.clientY + 14;
    setStyle(card, { left: `${clamp(x + width < window.innerWidth ? x : x - width - (box?.width ?? 0) - 12, 8, window.innerWidth - width - 8)}px`, top: `${clamp(y, 8, window.innerHeight - height - 8)}px` });
  };
}
