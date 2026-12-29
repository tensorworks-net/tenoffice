// The toolbars that a presentation has as long as nobody wants others.
import type { Toolbars } from '../kit/toolbars.ts';

export const SLIDES_TOOLBARS: Toolbars = [
  { id: 'history', label: 'Undo', icon: 'undo', items: ['undo', 'redo'] },
  { id: 'zoom', label: 'Zoom', icon: 'zoom', items: ['zoom'] },
  { id: 'slide', label: 'Slide', icon: 'new-slide', items: ['new-slide'] },
  { id: 'font', label: 'Font', icon: 'larger', items: ['font', 'size'] },
  { id: 'text', label: 'Text', icon: 'bold', items: ['bold', 'italic', 'underline', 'color'] },
  { id: 'paragraph', label: 'Paragraph', icon: 'align-start', items: ['align', 'bullets', 'numbers', 'line-spacing'] },
  { id: 'insert', label: 'Insert', icon: 'shapes', items: ['text-box', 'shapes', 'picture', 'table', 'chart', 'line'] },
  { id: 'in-table', label: 'Table', icon: 'table', when: 'table', items: ['table-insert', 'table-delete-menu', 'table-merge', 'table-align', 'table-fill', 'table-borders', 'table-style'] },
  { id: 'in-drawing', label: 'Picture and shape', icon: 'draw-fill', when: 'drawing', items: ['draw-fill', 'draw-line', 'draw-width', 'draw-crop', 'draw-order', 'draw-align', 'draw-turn', 'draw-size'] },
  { id: 'in-chart', label: 'Chart', icon: 'chart', when: 'chart', items: ['chart-kind', 'chart-data', 'chart-parts', 'chart-look'] },
  { id: 'in-standing', label: 'Slide master', icon: 'master', when: 'standing', items: ['master-placeholder', 'master-layout', 'master-rename', 'master-delete', 'master-close'] },
  { id: 'status', label: 'Status', row: -1, items: ['slide-count', 'notes', 'present'] },
  { id: 'zoom-reading', label: 'Zoom while reading', row: -1, when: 'reading', items: ['zoom'] }, // the toolbars above are away then
];
