// The look of one thing for others: of text for the text that is selected next, of a shape for the shape that is clicked next.
import { isCaret } from '../../core/text/edit/selection.ts';
import { applyLook, copyLook } from '../../core/text/edit/painter.ts';
import { applyFormat, formatOf } from '../../core/drawing/edit/look.ts';
import { isDrawn } from '../../slides/input/selection.ts';
import type { SlidesUi } from './ui.ts';

export interface Painter { paint(ui: SlidesUi): void }

export function pickLook(ui: SlidesUi): void {
  ui.painter = ui.painter ? undefined : take(ui);
  ui.shell.done();
}

function take(ui: SlidesUi): Painter | undefined {
  const { at, isWriting, context, drawn: [first] } = ui, done = (): void => { ui.painter = undefined; ui.shell.done(); };
  if (isWriting && at) {
    const look = copyLook(ui.document, at, context);
    return look && { paint(ui) { if (ui.at && !(ui.isWriting && isCaret(ui.at))) ui.text((document, at, context) => applyLook(document, at, context, look)); done(); } };
  }
  const format = first && formatOf(first);
  return format && { paint(ui) { if (isDrawn(ui.selection)) ui.drawings((document, selection) => applyFormat(document, selection, format)); done(); } };
}
