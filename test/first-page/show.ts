// What an application needs to show a Word document and nothing else: see test/first-page.browser.ts. As examples/svelte does it,
// it loads what a kind of document takes in a module of its own, and what is for screen readers when the page is painted.
import { open } from './open.ts';

const opened = await open(), layout = await (await import('./view.ts')).show(opened);
Object.assign(globalThis, { ready: true });
(await import('./speak.ts')).speak(layout);
Object.assign(globalThis, { spoken: true });
