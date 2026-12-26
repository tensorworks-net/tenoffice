// Charts with everything that some of them need, at once: for those who write a file and cannot wait. Whoever shows documents
// has it loaded as they need it (core/drawing/paint/load.ts).
import type { Scene } from '../../paint/scene.ts';
import type { Chart } from '../model.ts';
import type { ChartEnvironment } from './environment.ts';
import * as libreOffice from './libreoffice/index.ts';
import { paintChart } from './paint.ts';
import * as maps from './regions.ts';

export const paintAnyChart = (chart: Chart, width: number, height: number, environment: ChartEnvironment): Scene => paintChart(chart, width, height, { ...environment, libreOffice, maps });
