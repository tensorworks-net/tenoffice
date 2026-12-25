// Measures documents as it is told to, one after another, in a process of its own that may be killed.
import { measure } from './measure.ts';
import type { Task } from './run.ts';

process.on('message', async ({ file, about, options }: Task) => process.send!(await measure(file, about, options)));
process.on('disconnect', () => process.exit());
process.send!('ready');
