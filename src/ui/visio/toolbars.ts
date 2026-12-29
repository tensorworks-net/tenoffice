// The toolbars that a drawing has as long as nobody wants others: few, for most of what there is stands behind the three dots.
import type { Toolbars } from '../kit/toolbars.ts';

export const VISIO_TOOLBARS: Toolbars = [
  { id: 'mode', label: 'Pointer', items: ['mode'] },
  { id: 'shapes', label: 'Shapes', icon: 'shape-rectangle', items: ['shape-rectangle', 'shape-ellipse', 'shape-diamond', 'shape-line', 'shape-arrow', 'shape-text'] },
  { id: 'library', label: 'More shapes', icon: 'shapes-panel', when: 'pages', items: ['shapes-panel'] },
  { id: 'style', label: 'Style', icon: 'stroke', items: ['stroke', 'fill', 'stroke-width', 'stroke-style', 'edges', 'connectors', 'arrowheads', 'text-size', 'opacity'] },
  { id: 'text', label: 'Text style', icon: 'larger', when: 'pages', folds: true, items: ['font', 'size', 'bold', 'italic', 'underline', 'color', 'align'] },
  { id: 'history', label: 'Undo', icon: 'undo', items: ['undo', 'redo'] },
  { id: 'zoom', label: 'Zoom', icon: 'zoom', items: ['zoom'] },
  { id: 'align', label: 'Align', icon: 'align-x-left', items: ['align-x-left', 'align-x-center', 'align-x-right', 'align-y-top', 'align-y-middle', 'align-y-bottom', 'spread-across', 'spread-down'] },
  { id: 'arrange', label: 'Arrange', icon: 'front', items: ['group', 'ungroup', 'front', 'back'] },
  { id: 'edit', label: 'Edit', icon: 'duplicate', items: ['duplicate', 'delete', 'select-all'] },
  { id: 'zoom-reading', label: 'Zoom while reading', row: -1, when: 'reading', items: ['zoom'] }, // the toolbars above are away then
];
