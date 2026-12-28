// What is only to be read may be changed the next moment, and the other way round: in the same place, with the toolbars there or away.
import type { Trying } from '../ui.browser.ts';

// `words`: some that are in it, and how often one of them is there.
export async function turns({ page, ask, check }: Trying, what: string, [words, times]: readonly [string, number]): Promise<void> {
  await check(`${what} that are only to be read have no tools`, [true, true], `[ui.isReadOnly, document.querySelector('.to-top').offsetParent === null]`);
  await ask('ui.focus()');
  await check('Escape is for what is around them, when there is nothing to let go of', false, `[0, 1].map(() => {
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    document.activeElement.dispatchEvent(event);
    return event.defaultPrevented;
  })[1]`);
  await ask('void (app.before = ui.selection)');
  await ask(`ui.find({ text: ${JSON.stringify(words)}, anyWord: true, isQuiet: true })`);
  await check('any of some words is found, and the keyboard stays where it is', [`1 of ${times}`, false], `[document.querySelector('.to-float .to-saying').textContent, document.activeElement.matches('.to-float *')]`);
  await page.locator('.to-float').getByRole('button', { name: 'Close' }).click();
  await ask('ui.select(app.before)');
  // How long it takes until all of it is seen as it stays, in the frame that comes after.
  const took = await page.evaluate(`(async () => {
    const { ui } = globalThis.app, look = () => [...document.querySelectorAll('.to-top, .to-view')].map((one) => { const { y, height } = one.getBoundingClientRect(); return y + ' ' + height; }).join();
    const painted = () => new Promise((done) => requestAnimationFrame(() => { const channel = new MessageChannel(); channel.port1.onmessage = done; channel.port2.postMessage(0); }));
    await painted();
    const start = performance.now();
    ui.isReadOnly = false;
    await painted();
    const end = performance.now(), then = look();
    await new Promise((done) => setTimeout(done, 300));
    globalThis.turned = then === look();
    return end - start;
  })()`);
  console.log(`${what}: ${(took as number).toFixed(0)} ms until they may be changed`);
  await check('and with one step they may be changed, with the tools', [false, true, true], `[ui.isReadOnly, document.querySelectorAll('.to-top button').length > 10 && document.querySelector('.to-top').offsetParent !== null, globalThis.turned]`);
  await ask('ui.focus()');
}
