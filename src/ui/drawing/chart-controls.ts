// What is done to the chart that is selected.
import type { Control, Look } from '../kit/control.ts';
import * as icons from '../kit/icons/sheet.ts';
import { palette } from '../kit/icons/sheet.ts';
import type { DrawingUi } from './ui.ts';

const some = ({ chart }: DrawingUi): Look => (chart ? {} : { off: true }), charts = () => import('./charts.ts');

export const CHART_CONTROLS: readonly Control<DrawingUi>[] = [
  { id: 'chart-kind', label: 'Kind of chart', icon: icons.chart, kind: 'panel', group: 'Chart', width: 300, words: 'type change', look: some, panel: async (ui, close) => (await charts()).chartKindPanel(ui, close) },
  { id: 'chart-data', label: 'Edit data', icon: icons.table, group: 'Chart', words: 'numbers values', look: some, run: async (ui) => { (await charts()).dataDialog(ui); } },
  { id: 'chart-parts', label: 'Parts of the chart', icon: icons.sheetAdd, kind: 'menu', group: 'Chart', words: 'title legend axes labels gridlines', look: some, entries: async (ui) => (await charts()).partEntries(ui) },
  { id: 'chart-look', label: 'Style and colors', icon: palette, kind: 'panel', group: 'Chart', width: 220, look: some, panel: async (ui, close) => (await charts()).lookPanel(ui, close) },
];
