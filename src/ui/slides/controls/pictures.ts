// Small pictures to choose by, painted as the slide is: layouts, tables in a style, slides to go to. Each is painted once it is seen in
// a panel, a few in a frame, so that a panel with a hundred of them opens at once.
import type { Path } from '../../../core/document/op.ts';
import type { Scene } from '../../../core/paint/scene.ts';
import { showPage } from '../../../core/paint/show.ts';
import { sizeOfSheet } from '../../../slides/layout/environment.ts';
import { paintSheet } from '../../../slides/layout/paint.ts';
import { sheetAt } from '../../../slides/resolve/index.ts';
import { h, onPress } from '../../kit/dom.ts';
import type { SlidesUi } from '../ui.ts';

interface Waiting { readonly canvas: HTMLCanvasElement; paint(): void }
const waiting: Waiting[] = [];
let frame = 0;

function next(): void {
  frame = 0;
  const start = performance.now();
  while (waiting.length && performance.now() - start < 10) { const { canvas, paint } = waiting.shift()!; if (canvas.isConnected) paint(); }
  if (waiting.length) frame = requestAnimationFrame(next);
}

export function pictureOf(ui: SlidesUi, width: number, size: { readonly width: number; readonly height: number }, make: () => Scene): HTMLCanvasElement {
  const scale = width / size.width, canvas = h('canvas', { 'aria-hidden': 'true', style: { width: `${width}px`, height: `${size.height * scale}px`, background: '#fff', display: 'block' } });
  waiting.push({ canvas, paint: () => { void showPage(canvas, { ...size, scene: make() }, { media: ui.document.media, fonts: ui.view.environment.fonts, scale }); } });
  frame ||= requestAnimationFrame(next);
  return canvas;
}

export function pictureOfSheet(ui: SlidesUi, path: Path, width: number): HTMLCanvasElement {
  const sheet = sheetAt(ui.document, path);
  return pictureOf(ui, width, sheet ? sizeOfSheet(sheet) : ui.document, () => (sheet ? paintSheet(sheet, ui.view.environment) : []));
}

// One to choose, with its name below unless that is only told.
export function pictureTile(name: string, picture: Node, act: () => void, { on = false, isTold = false }: { readonly on?: boolean; readonly isTold?: boolean } = {}): HTMLElement {
  const tile = h('button', { class: 'to-tile', type: 'button', 'aria-label': name, title: isTold ? name : undefined, 'aria-checked': on ? 'true' : undefined, style: { 'flex-direction': 'column', gap: '4px', padding: '6px', 'min-width': '0' } }, picture,
    !isTold && h('span', { style: { width: '100%', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap', 'font-size': '12px' } }, name));
  onPress(tile, act, 'touch');
  return tile;
}

export const gallery = (columns: number, tiles: readonly Node[], height?: number): HTMLElement =>
  h('div', { class: 'to-gallery', style: { '--columns': `${columns}`, ...(height && { 'max-height': `${height}px`, overflow: 'auto' }) } }, ...tiles);
