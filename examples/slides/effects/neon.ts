// A neon sign that is switched on: outlines that glow, and animations that start each other without a click. `node neon.ts`
// writes neon.pptx.
import { writeFile } from 'node:fs/promises';
import { animate, createPresentation, font, paragraph, run, shape, textBox, write, type Effects, type Line, type NewDrawing } from '@tensorworks-net/tenoffice/slides';
import type { NewAnimation } from '@tensorworks-net/tenoffice/slides/edit';
import { EFFECTS } from '@tensorworks-net/tenoffice/slides/edit/effects';

const tube = (color: string, width = 4): { readonly line: Line; readonly effects: Effects } => ({
  line: { fill: { type: 'solid', color: { rgb: color, changes: [['lumMod', 0.45], ['lumOff', 0.55]] } }, width, cap: 'round', join: 'round' }, effects: { glow: { radius: 16, color: { rgb: color, changes: [['alpha', 0.6]] } } },
});
const words = (text: string, y: number, size: number, color: string, typeface: string): NewDrawing => textBox({ x: 230, y, width: 500, height: size * 1.3 }, paragraph(run(text, {
  font: font(typeface), size, color: { rgb: color, changes: [['lumMod', 0.35], ['lumOff', 0.65]] }, effects: { glow: { radius: 14, color: { rgb: color, changes: [['alpha', 0.55]] } } },
}), { align: 'center' }), { name: text });

const after = (effect: NewAnimation['effect'], duration: number, more: Partial<NewAnimation> = {}): NewAnimation => ({ effect, duration, trigger: 'after', ...more });
const { entrance, emphasis } = EFFECTS, NONE = { type: 'none' } as const, PINK = 'FF2E88', BLUE = '19D3FF', GOLD = 'FFB627';
const bricks = Array.from({ length: 18 }, (_, row) => Array.from({ length: 13 }, (_, i) => shape('rect', { x: i * 80 - (row % 2) * 40, y: row * 30, width: 77, height: 27 }, { name: 'Brick', fill: { type: 'solid', color: { rgb: (row * 7 + i * 5) % 3 ? '1B1622' : '211A2A' } }, line: { fill: NONE } }))).flat();

// Light on the wall around a tube, and one that points to the door.
const light = (x: number, y: number, width: number, height: number, color: string): NewDrawing => shape('ellipse', { x, y, width, height }, { name: 'Light', line: { fill: NONE }, fill: {
  type: 'gradient', path: 'circle', focus: { left: 0.5, top: 0.5, right: 0.5, bottom: 0.5 }, stops: [{ at: 0, color: { rgb: color, changes: [['alpha', 0.34]] } }, { at: 0.5, color: { rgb: color, changes: [['alpha', 0.1]] } }, { at: 1, color: { rgb: color, changes: [['alpha', 0]] } }],
} });
const arrow = (x: number): NewDrawing => shape({ custom: { paths: [{ width: 2, height: 4, fill: 'none', commands: [['moveTo', 0, 0], ['lineTo', 2, 2], ['lineTo', 0, 4]] }] } }, { x, y: 350, width: 32, height: 60 }, { name: 'Arrow', fill: NONE, ...tube(BLUE) });
const flicker = [0.1, 0.07, 0.16].map((duration, i) => after(emphasis.blink, duration, { delay: [0.15, 0.05, 0.5][i]! }));
const glowing = (delay: number): NewAnimation => ({ effect: entrance.fade, duration: 0.5, trigger: 'with', delay });

export const neon = createPresentation({
  design: { background: '0D0A12', drawings: bricks },
  slides: [{
    layout: 'Blank',
    content: [
      animate(light(60, 0, 840, 540, BLUE), { ...glowing(0.5), duration: 1.4 }),
      animate(shape('roundRect', { x: 190, y: 80, width: 580, height: 380 }, { name: 'Frame', fill: NONE, ...tube(BLUE, 5) }), { effect: entrance.wheel, duration: 1.2, trigger: 'with', delay: 0.5 }),
      animate(words('OPEN', 104, 118, PINK, 'Montserrat Black'), after(entrance.appear, 0.01, { letters: { by: 'letter', delay: 0.18 } }), ...flicker),
      animate(light(200, 70, 560, 250, PINK), glowing(0)),
      animate(words('all night long', 250, 50, GOLD, 'Montserrat Medium'), after(entrance.wipe, 1, { direction: 'left' })),
      animate(light(230, 210, 500, 170, GOLD), glowing(0.4)),
      ...[0, 1, 2].map((i) => animate(arrow(404 + i * 60), { effect: entrance.fade, duration: 0.2, trigger: i ? 'with' : 'after', delay: i * 0.2 }, ...[0, 1, 2, 3].map((turn): NewAnimation => ({ effect: emphasis.blink, duration: 0.25, trigger: 'with', delay: 0.8 + turn * 0.75 + i * 0.25 })))),
    ],
    transition: { type: 'fade', duration: 0.5, after: 5 },
  }],
  properties: { title: 'Neon' },
});

if (import.meta.main) await writeFile('neon.pptx', await write(neon));
