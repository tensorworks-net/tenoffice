import type { Trying } from '../ui.browser.ts';

// How large the document is seen: chosen under one button above it, or where that is not there while one only reads, below it; and by an
// application that has a button of its own. `open`: opens it with more options. `page` is whether it has pages that can fill the window.
export async function zooms({ page, ask, check, act, settle }: Trying, open: (options: string) => Promise<unknown>, { hasPages = true } = {}): Promise<void> {
  const { mouse } = page, button = page.locator('.to-top .to-value'), below = page.locator('.to-foot .to-value'), row = (name: string) => page.locator('.to-flyout').getByRole('menuitem', { name });
  const pick = async (name: string): Promise<void> => { await button.click(); await row(name).click(); await settle(); };
  const off = `[...document.querySelectorAll('.to-flyout .to-item:disabled > span')].map(({ textContent }) => textContent)`, name = `document.querySelector('.to-top .to-value').getAttribute('aria-label')`;
  // One that takes room, as on most computers, and what it is to be scrolled by.
  const bars = `(({ scrollWidth, clientWidth, scrollHeight, clientHeight }) => [scrollWidth - clientWidth, scrollHeight - clientHeight])(document.querySelector('.to-view'))`;
  await open('{}');
  await pick('Zoom in');
  await ask('ui.focus()');
  if (hasPages) {
    await page.keyboard.press('Control+0');
    await check('as it is usually, by keys', true, "ui.zoom.state.fits.page || ui.zoom.now === 1");
  } else await check('no keys that a workbook has for something else', '', `ui.shell.controls.get('zoom-actual').keys ?? ''`);
  const { width } = (await button.boundingBox())!;
  await act('zoom-actual');
  await button.click();
  await check('what would change nothing is off', true, `${off}.includes('Actual size') && !${off}.includes('Zoom in')`);
  await row('Zoom in').click();
  await check('a step larger', 'Zoom, 110%', name);
  await check('with a button as wide as before', width, `document.querySelector('.to-top .to-value').offsetWidth`);
  await act('zoom-width');
  await check('all of the width', [true, 0], `[ui.zoom.state.fits.width, ${hasPages ? `${bars}[0]` : 0}]`);
  for (const [wide, high] of [[1000, 700], [1280, 800]] as const) {
    await page.setViewportSize({ width: wide, height: high });
    await check(`also in a window of ${wide} pixels`, [true, 'width'], '[ui.zoom.state.fits.width, ui.zoom.wish]');
  }
  await act('zoom-page');
  await check('all of it', true, 'ui.zoom.state.fits.page');
  // At the sizes at which a bar could come and go without end, it is at rest.
  const restless: unknown[] = [];
  for (const wish of ['width', 'page']) for (let high = 480; high < 800; high += 29) {
    await ask(`void ui.zoom.set('${wish}')`);
    await page.setViewportSize({ width: 1000, height: high });
    await settle();
    await settle();
    const sizes = await ask<readonly string[]>(`(async () => { const all = new Set(); for (let i = 0; i < 6; i++) { await new Promise((done) => requestAnimationFrame(done)); all.add([ui.zoom.now, ...${bars}].join()); } return [...all]; })()`);
    if (sizes.length > 1 || (hasPages && sizes.some((size) => Number(size.split(',')[1]) > 0))) restless.push([wish, high, sizes]);
  }
  await check('and at rest in a window of any height', [], JSON.stringify(restless));
  await page.setViewportSize({ width: 1280, height: 800 });
  await act('zoom-actual');
  await ask('void (ui.isReadOnly = true)');
  await below.click();
  await row('Zoom out').click();
  await check('who only reads has it below', ['Zoom, 90%', 0], `[document.querySelector('.to-foot .to-value').getAttribute('aria-label'), document.querySelectorAll('.to-top .to-value').length]`);
  await ask('void (ui.isReadOnly = false)');
  await check('and above again afterwards', [1, 0], `['.to-top', '.to-foot'].map((where) => document.querySelectorAll(where + ' .to-value').length)`);

  // As the toolbars were kept that had it as three buttons.
  await open(`{ hasZoom: false, onZoom: (zoom) => { app.zoomed = zoom; }, toolbars: [{ id: 'history', label: 'Undo', items: ['undo', 'zoom'] }, { id: 'status', label: 'Status', row: -1, items: ['zoom-out', 'zoom', 'zoom-in'] }] }`);
  await check('an application with a button of its own has none here', [0, 0], `[document.querySelectorAll('.to-value').length, document.querySelectorAll('.to-office :is([aria-label="Zoom in"], [aria-label="Zoom out"])').length]`);
  await check('and is told', [true, false], '[app.zoomed.now === ui.zoom.now, app.zoomed.now === 1.5]');
  await ask('void ui.zoom.set(1.5)');
  await check('each time', { now: 1.5, page: false }, '({ now: app.zoomed.now, page: app.zoomed.fits.page })');
  await mouse.move(600, 400);
  await page.keyboard.down('Control');
  await mouse.wheel(0, -60);
  await page.keyboard.up('Control');
  await check('also of what the wheel does', true, 'app.zoomed.now > 1.5 && app.zoomed.now === ui.zoom.now');
}
