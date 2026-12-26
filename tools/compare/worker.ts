// The process that works for pool.ts, one task after another.
import { chartPairs } from '../charts/pairs.ts';
import { convert, judge } from './conversion.ts';
import { measure } from './measure.ts';
import { checkPdf } from './pdf.ts';
import type { Task } from './pool.ts';
import { show } from './show.ts';

process.on('message', async (task: Task) => {
  process.send!(await (task.type === 'measure' ? measure(task) : task.type === 'show' ? show(task) : task.type === 'convert' ? convert(task) : task.type === 'judge' ? judge(task) : task.type === 'charts' ? chartPairs(task) : checkPdf(task)));
});
process.on('disconnect', () => process.exit());
process.send!('ready');
