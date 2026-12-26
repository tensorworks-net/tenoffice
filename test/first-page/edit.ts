// And what it needs beyond that for somebody to write in it.
import { open } from './open.ts';

const opened = await open(), layout = await (await import('./view.ts')).show(opened);
(await import('./write.ts')).write(layout);
Object.assign(globalThis, { ready: true });
(await import('./speak.ts')).speak(layout);
Object.assign(globalThis, { spoken: true });
