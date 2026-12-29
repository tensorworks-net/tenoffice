// Diagrams in lanes: who does what, and in which phase. A pool is a list, which keeps its lanes side by side, and each lane is
// a container for the steps in it.
import { shape, span, stencil } from './build.ts';
import { container, list, type Frame } from './frame.ts';

const HEAD = 24, LANE: Frame = { high: HEAD, label: 'Role', data: { Function: '' }, points: '', about: { msvShapeCategories: 'Swimlane;DoNotContain' } };
const POOL: Frame = { high: HEAD, label: 'Process', points: '', head: { fill: 'soft' }, about: { msvSDListRequiredCategories: 'Swimlane', msvSDContainerRequiredCategories: 'Swimlane', msvShapeCategories: 'DoNotContain' } };

export default stencil('swimlanes', [
  container('Horizontal lane', 'swimlane,cross-functional,row,role,department', [324, 84], { ...LANE, side: 'left' }),
  container('Vertical lane', 'swimlane,cross-functional,column,role,department', [108, 288], LANE),
  list('Horizontal pool', 'swimlane,cross-functional,process,title,lanes', [348, 168], 2, { ...POOL, side: 'left' }),
  list('Vertical pool', 'swimlane,cross-functional,process,title,lanes', [216, 312], 0, POOL),
  shape('Phase across lanes', 'separator,stage,milestone,vertical line,swimlane', [108, 252], [`-M108 0V252`, `-M0 ${HEAD}H108`], { fill: 'none', dash: 2, keep: [0, HEAD, 0, 0], at: [0, 0, 108, HEAD], label: 'Phase', size: 10, points: '', data: { Phase: '' } }),
  shape('Phase down lanes', 'separator,stage,milestone,horizontal line,swimlane', [324, 108], ['-M0 108H324', `-M${HEAD} 0V108`], { fill: 'none', dash: 2, keep: [HEAD, 0, 0, 0], at: [0, 0, HEAD, 108], turned: true, label: 'Phase', size: 10, points: '', data: { Phase: '' } }),
  span('Separator', 'line,divide,swimlane', [216, 0], '-M0 0H216', { fill: 'none', dash: 2, margin: [0, 8, 0, 8] }),
]);
