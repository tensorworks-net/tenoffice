// The toolbars that a Word document has as long as nobody wants others.
import type { Toolbars } from '../kit/toolbars.ts';

export const WORD_TOOLBARS: Toolbars = [
  { id: 'history', label: 'Undo', icon: 'undo', items: ['undo', 'redo'] },
  { id: 'zoom', label: 'Zoom', icon: 'zoom', items: ['zoom'] },
  { id: 'font', label: 'Style and font', icon: 'styles', items: ['style', 'font', 'size'] },
  { id: 'text', label: 'Text', icon: 'bold', items: ['bold', 'italic', 'underline', 'color', 'highlight'] },
  { id: 'paragraph', label: 'Paragraph', icon: 'align-start', items: ['align', 'bullets', 'numbers', 'outdent', 'indent', 'line-spacing'] },
  { id: 'insert', label: 'Insert', icon: 'picture', items: ['picture', 'table', 'shapes', 'link', 'comment'] },
  { id: 'in-merge', label: 'Mail merge', icon: 'mail-merge', when: 'merge', items: ['merge-field', 'merge-preview', 'merge-previous', 'merge-row', 'merge-next', 'merge-finish', 'merge-end'] },
  { id: 'in-table', label: 'Table', icon: 'table', when: 'table', items: ['table-insert', 'table-delete-menu', 'table-merge', 'table-align', 'table-fill', 'table-borders', 'table-style'] },
  { id: 'in-drawing', label: 'Picture and shape', icon: 'shapes', when: 'drawing', items: ['draw-fill', 'draw-line', 'draw-width', 'draw-crop', 'draw-wrap', 'draw-order', 'draw-turn', 'draw-size'] },
  { id: 'in-chart', label: 'Chart', icon: 'chart', when: 'chart', items: ['chart-kind', 'chart-data', 'chart-parts', 'chart-look'] },
  { id: 'in-tracking', label: 'Tracked changes', icon: 'track', when: 'tracking', items: ['track', 'previous-change', 'next-change', 'accept', 'reject', 'markup'] },
  { id: 'status', label: 'Status', row: -1, items: ['page-count'] },
  { id: 'zoom-reading', label: 'Zoom while reading', row: -1, when: 'reading', items: ['zoom'] }, // the toolbars above are away then
];
