import { run, type Task } from './check.ts';

process.on('message', async (task: Task) => {
  try { process.send!(await run(task)); }
  catch (error) { process.send!(String(error)); }
});
process.on('disconnect', () => process.exit());
process.send!('ready');
