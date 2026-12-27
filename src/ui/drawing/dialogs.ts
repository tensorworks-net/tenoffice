// Exact sizes and places, and what is said of a picture to those who do not see it.
import { place } from '../../core/drawing/edit/arrange.ts';
import { setProperties } from '../../core/drawing/edit/look.ts';
import { ask } from '../kit/form.ts';
import type { DrawingUi } from './ui.ts';

export async function sizeDialog(ui: DrawingUi): Promise<void> {
  const [first] = ui.drawn, frame = first && 'frame' in first ? first.frame : undefined, isOne = ui.drawn.length === 1, { width = 0, height = 0 } = frame ?? {};
  const given = await ask(ui.kit, 'Size and position', {
    fields: {
      width: { kind: 'number', label: 'Width', unit: 'length', value: frame?.width, min: 0, half: true, optional: true }, height: { kind: 'number', label: 'Height', unit: 'length', value: frame?.height, min: 0, half: true, optional: true },
      x: { kind: 'number', label: 'From the left', unit: 'length', value: isOne ? frame?.x : undefined, half: true, optional: true }, y: { kind: 'number', label: 'From the top', unit: 'length', value: isOne ? frame?.y : undefined, half: true, optional: true },
      rotation: { kind: 'number', label: 'Rotation', unit: '°', value: frame?.rotation ?? 0, half: true, optional: true }, keep: { kind: 'check', label: 'Keep proportions', value: first?.type === 'picture' },
    },
  });
  if (!given) return;
  let { width: across, height: down } = given;
  if (given.keep && width && height) {
    if (across !== undefined && across !== width) down = across * (height / width);
    else if (down !== undefined && down !== height) across = down * (width / height);
  }
  const to = { width: across, height: down, x: given.x, y: given.y, rotation: given.rotation };
  ui.draw((document, selection, options) => place(document, selection, Object.fromEntries(Object.entries(to).filter(([, value]) => value !== undefined)), options));
}

export async function altDialog(ui: DrawingUi): Promise<void> {
  const [first] = ui.drawn, given = await ask(ui.kit, 'Description', { fields: { description: { kind: 'text', label: 'What is to be seen', value: first?.description ?? '', long: true }, decorative: { kind: 'check', label: 'Only decoration', value: first?.decorative ?? false } } });
  if (given) ui.draw((document, selection) => setProperties(document, selection, { description: given.description || null, decorative: given.decorative || null }));
}
