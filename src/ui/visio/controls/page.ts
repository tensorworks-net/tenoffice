// The page and what is put on it as a whole: its lines, its color, pictures.
import type { Media } from '../../../core/document/document.ts';
import { chooseFile, pictureFile } from '../../drawing/controls.ts';
import type { Control } from '../../kit/control.ts';
import { h, isTouched, onPress } from '../../kit/dom.ts';
import { search } from '../../kit/icons/base.ts';
import { picture } from '../../kit/icons/insert.ts';
import * as icons from '../../kit/icons/visio.ts';
import type { ChartUi } from '../ui.ts';

const CANVASES = [['FFFFFF', 'White'], ['F8F9FA', 'Gray'], ['F5FAFF', 'Blue'], ['FFFCE8', 'Yellow'], ['FDF8F6', 'Brown'], ['F8F0FC', 'Purple']] as const;

async function picturesOf(files: readonly File[]): Promise<Media[]> {
  const { pictureFrom } = await import('../../../core/drawing/edit/media.ts');
  return Promise.all(files.map(async (file) => pictureFrom(new Uint8Array(await file.arrayBuffer()), file.type, file.name)));
}

function canvasPanel(ui: ChartUi, close: () => void): Node {
  const now = ui.sheet?.board?.color.toUpperCase();
  return h('div', { class: 'to-swatches', style: { 'grid-template-columns': `repeat(${CANVASES.length}, 28px)`, gap: '6px', padding: '6px' } }, ...CANVASES.map(([color, label]) => {
    const button = h('button', { class: 'to-swatch', type: 'button', role: 'menuitemradio', 'aria-label': label, title: label, 'aria-checked': color === now ? 'true' : undefined, style: { '--color': `#${color}`, width: '28px', height: '28px' } });
    onPress(button, () => { close(); ui.change(() => ({ ops: [{ path: [...ui.path, 'board'], set: { ...ui.sheet?.board, color } }] })); }, 'touch');
    return button;
  }));
}

export const PAGE_CONTROLS: readonly Control<ChartUi>[] = [
  { id: 'picture', label: 'Insert image', icon: picture, group: 'Insert', words: 'picture photo file', picks: true, run: async (ui) => { const file = await chooseFile(pictureFile); if (file) await ui.putPictures(await picturesOf([file])); } },
  { id: 'import', label: 'Import', icon: icons.diagram, kind: 'menu', group: 'Insert', words: 'open visio excalidraw mermaid flowchart file', entries: () => ['import-file', 'import-mermaid'] },
  { id: 'import-file', label: 'Drawing from a file', icon: icons.diagram, group: 'Insert', words: 'import visio excalidraw vsdx', picks: true, run: async (ui) => (await import('../import.ts')).importFile(ui) },
  { id: 'import-mermaid', label: 'Mermaid flowchart', icon: icons.connector, group: 'Insert', words: 'import text diagram', opens: true, run: async (ui) => (await import('../import.ts')).importMermaid(ui) },
  { id: 'grid', label: 'Show grid', icon: icons.grid, group: 'View', keys: "Mod+'", words: 'lines snap', look: (ui) => ({ on: ui.grid }), run: (ui) => { ui.grid = !ui.grid; } },
  { id: 'rulers', label: 'Show rulers', icon: icons.ruler, group: 'View', words: 'scale size guides', look: (ui) => ({ gone: ui.isSketch, on: ui.rulers.shown }), run: (ui) => { ui.rulers.shown = !ui.rulers.shown; } },
  { id: 'guides', label: 'Show guides', icon: icons.guides, group: 'View', words: 'rulers align snap', look: (ui) => ({ gone: ui.isSketch, on: ui.rulers.guides }), run: (ui) => { ui.rulers.guides = !ui.rulers.guides; } },
  { id: 'canvas', label: 'Canvas background', icon: icons.canvas, kind: 'panel', group: 'View', words: 'color', look: (ui) => ({ gone: !ui.isSketch }), panel: canvasPanel },
  { id: 'find', label: 'Find and replace', icon: search, group: 'Edit', keys: 'Mod+F', words: 'search', opens: true, run: (ui) => ui.find() },
  { id: 'shortcuts', label: 'Keyboard shortcuts', icon: icons.keys, group: 'View', keys: '?', typed: true, words: 'keys help', opens: true, look: () => ({ gone: isTouched() }), run: async (ui) => { (await import('../shortcuts.ts')).showShortcuts(ui); } },
];
