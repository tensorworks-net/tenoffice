// The process that works for pool.ts, one task after another.
import { measure } from './measure.ts';
import type { Task } from './pool.ts';
import { show } from './show.ts';

process.on('message', async (task: Task) => {
  process.send!(task.type === 'measure' ? await measure(task) : await show(task));
});
process.on('disconnect', () => process.exit());
process.send!('ready');
