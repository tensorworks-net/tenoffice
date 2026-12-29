// The toolbars that a workbook has as long as nobody wants others.
import type { Toolbars } from '../kit/toolbars.ts';

export const SHEETS_TOOLBARS: Toolbars = [
  { id: 'history', label: 'Undo', icon: 'undo', items: ['undo', 'redo'] },
  { id: 'zoom', label: 'Zoom', icon: 'zoom', items: ['zoom'] },
  { id: 'font', label: 'Font', icon: 'larger', items: ['font', 'size'] },
  { id: 'text', label: 'Text', icon: 'bold', items: ['bold', 'italic', 'underline', 'color', 'cell-fill', 'borders'] },
  { id: 'align', label: 'Alignment', icon: 'align-start', items: ['align', 'vertical-align', 'wrap', 'merge'] },
  { id: 'numbers', label: 'Numbers', icon: 'percent', items: ['number-format', 'fewer-decimals', 'more-decimals'] },
  { id: 'data', label: 'Data', icon: 'sum', items: ['sum', 'sort', 'filter'] },
  { id: 'insert', label: 'Insert', icon: 'chart', items: ['chart', 'picture', 'link', 'comment'] },
  { id: 'in-table', label: 'Table', icon: 'table', when: 'table', items: ['table-style', 'table-totals', 'slicer'] },
  { id: 'in-pivot', label: 'Pivot table', icon: 'pivot', when: 'pivot', items: ['pivot', 'pivot-refresh'] },
  { id: 'in-drawing', label: 'Picture and shape', icon: 'shapes', when: 'drawing', items: ['draw-fill', 'draw-line', 'draw-width', 'draw-crop', 'draw-order', 'draw-turn', 'draw-size'] },
  { id: 'in-chart', label: 'Chart', icon: 'chart', when: 'chart', items: ['chart-kind', 'chart-data', 'chart-parts', 'chart-look'] },
  { id: 'sums', label: 'Sum', row: -1, when: 'numbers', items: ['sums-of'] },
  { id: 'zoom-reading', label: 'Zoom while reading', row: -1, when: 'reading', items: ['zoom'] }, // the toolbars above are away then
];
