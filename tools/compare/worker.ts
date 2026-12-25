// The process that works for pool.ts, one task after another.
import { measure } from './measure.ts';
import { checkPdf } from './pdf.ts';
import type { Task } from './pool.ts';
import { show } from './show.ts';

process.on('message', async (task: Task) => {
  process.send!(await (task.type === 'measure' ? measure(task) : task.type === 'show' ? show(task) : checkPdf(task)));
});
process.on('disconnect', () => process.exit());
process.send!('ready');
