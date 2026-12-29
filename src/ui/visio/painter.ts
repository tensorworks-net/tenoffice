// The look of one shape for others: of the shape that is selected for the one that is clicked next.
import { applyLook, copyLook } from '../../visio/edit/index.ts';
import type { ChartUi } from './ui.ts';

export interface Painter { paint(ui: ChartUi): void }

export function pickLook(ui: ChartUi): void {
  const look = ui.painter ? undefined : ui.picked[0] && copyLook(ui.picked[0].view), from = ui.picked[0]?.shape;
  ui.painter = look && { paint(ui) {
    if (ui.picked[0]?.shape === from) return;
    if (ui.picked.length) ui.shapes((document, selection) => applyLook(document, selection, look));
    ui.painter = undefined;
    ui.shell.done();
  } };
  ui.shell.done();
}
