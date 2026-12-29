// All that there are buttons and menus for in a drawing.
import { FILE_CONTROLS } from '../../file/controls.ts';
import type { Control } from '../../kit/control.ts';
import { zoomControls } from '../../kit/zoom.ts';
import { PARAGRAPH_CONTROLS, TEXT_CONTROLS } from '../../text/controls.ts';
import type { ChartUi } from '../ui.ts';
import { ARRANGE_CONTROLS } from './arrange.ts';
import { DIAGRAM_CONTROLS } from './diagram.ts';
import { PAGE_CONTROLS } from './page.ts';
import { STYLE_CONTROLS } from './style.ts';
import { TOOL_CONTROLS } from './tools.ts';

const ALL: readonly Control<ChartUi>[] = [...TOOL_CONTROLS, ...STYLE_CONTROLS, ...ARRANGE_CONTROLS, ...DIAGRAM_CONTROLS, ...PAGE_CONTROLS, ...(TEXT_CONTROLS as readonly Control<ChartUi>[]), ...(PARAGRAPH_CONTROLS as readonly Control<ChartUi>[]), ...(zoomControls('zoom-page') as readonly Control<ChartUi>[]), ...(FILE_CONTROLS as readonly Control<ChartUi>[])];
export const CHART_CONTROLS = ALL;
