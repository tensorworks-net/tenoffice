import type { Trying } from '../ui.browser.ts';
import { asFiles } from './file.ts';
import { arrows, switches } from './menus.ts';
import { opens } from './opening.ts';
import { turns } from './turning.ts';
import { zooms } from './zooming.ts';

export default async (trying: Trying): Promise<void> => {
  const { page, ask, check, act, press, settle } = trying;
  const { keyboard, mouse } = page, top = page.locator('.to-top'), button = (label: string) => top.getByRole('button', { name: label, exact: true });
  const flyout = page.locator('.to-flyout'), dialog = page.locator('dialog'), slides = page.locator('.to-thumb');
  const at = async (x: number, y: number): Promise<readonly [number, number]> => { await settle(); return await ask(`app.place(${x}, ${y})`); };
  const click = async (x: number, y: number, { button: which = 'left', held }: { readonly button?: 'left' | 'right'; readonly held?: 'Shift' | 'ControlOrMeta' } = {}): Promise<void> => {
    const place = await at(x, y);
    if (held) await keyboard.down(held);
    await mouse.click(...place, { button: which });
    if (held) await keyboard.up(held);
    await settle();
  };
  const drag = async (from: readonly [number, number], to: readonly [number, number]): Promise<void> => {
    const [a, b] = await at(...from), [c, d] = await at(...to);
    await mouse.move(a, b);
    await mouse.down();
    await mouse.move((a + c) / 2, (b + d) / 2, { steps: 3 });
    await mouse.move(c, d, { steps: 3 });
    await settle();
    await mouse.up();
    await settle();
  };

  // ---- writing in the places of a layout ----
  await ask('app.blank()');
  await click(480, 160);
  await keyboard.type('The plan');
  await check('a title is written where it says so', ['The plan', ''], 'app.texts()');
  await press('Control+a', 'Control+b');
  await check('bold, by keys', [true], 'app.props(0).map(({ bold }) => bold)');
  await button('Undo').click();
  await check('and undone', [false], 'app.props(0).map(({ bold }) => bold ?? false)');
  await press('Escape');
  await check('the shape is selected instead of its text', 'drawings 0', 'app.chosen()');
  await button('Italic').click();
  await check('and its text can be changed as well', [true], 'app.props(0).map(({ italic }) => italic)');

  // ---- slides ----
  await button('New slide').click();
  await check('a slide more, which is seen', [2, 1], '[ui.document.slides.length, ui.index]');
  await check('with the layout that comes after a title', 'Title and Content', 'ui.document.layouts[app.slide().layout].name');
  await click(300, 90);
  await keyboard.type('Why');
  await press('Control+Enter');
  await keyboard.type('One');
  await press('Enter', 'Tab');
  await keyboard.type('Two');
  await check('from place to place, and level to level', ['Why', 'One\nTwo'], 'app.texts()');
  await top.getByRole('button', { name: 'New slide with layout' }).click();
  await flyout.getByRole('button', { name: 'Two Content' }).click();
  await check('one with a layout that was chosen', [3, 'Two Content'], '[ui.document.slides.length, ui.document.layouts[app.slide(2).layout].name]');
  await act('slide-layout');
  await flyout.getByRole('button', { name: 'Title Only' }).click();
  await check('and with another then', 'Title Only', 'ui.document.layouts[app.slide(2).layout].name');

  // ---- the list ----
  await ask('app.open()');
  await slides.nth(2).click();
  await check('a slide is chosen in the list', ['slides 2', 2], '[app.chosen(), ui.index]');
  await press('ArrowDown');
  await check('or by keys', 3, 'ui.index');
  await slides.nth(4).click({ modifiers: ['ControlOrMeta'] });
  await check('several', 'slides 3,4', 'app.chosen()');
  await press('Control+d');
  await check('are duplicated', ['By product', 'How it is made', 'By product', 'How it is made'], 'app.titles().slice(3, 7)');
  await press('Delete');
  await check('and deleted', 6, 'ui.document.slides.length');
  await slides.nth(1).click();
  const [from, to] = await Promise.all([slides.nth(1).boundingBox(), slides.nth(3).boundingBox()]);
  await mouse.move(from!.x + 90, from!.y + 40);
  await mouse.down();
  await mouse.move(to!.x + 90, to!.y + 60, { steps: 6 });
  await mouse.move(to!.x + 90, to!.y + to!.height - 8, { steps: 2 });
  await settle();
  await mouse.up();
  await check('one is dragged below others', ['Sales', 'By product', 'What made the difference'], 'app.titles().slice(1, 4)');
  await press('Control+z');
  await check('and is back', 'What made the difference', 'app.titles()[1]');
  await act('hide-slide');
  await check('hidden in the show', [true, true], `[app.slide(1).hidden, document.querySelectorAll('.to-thumb')[1].hasAttribute('data-hidden')]`);
  await slides.nth(5).click({ button: 'right' });
  await flyout.getByRole('menuitem', { name: 'Delete slide' }).click();
  await check('by the menu of a slide', 5, 'ui.document.slides.length');

  // ---- drawings ----
  await ask('app.open()');
  await ask('ui.go(4)');
  await click(110, 235);
  await check('a shape is selected, and its toolbar comes', ['drawings 1', true], `[app.chosen(), document.querySelector('.to-top [aria-label="Fill"], .to-top [aria-label^="Fill"]') !== null]`);
  await drag([110, 235], [110, 335]);
  await check('it is dragged', [90, 320], 'app.frames()[1].slice(0, 2)');
  await press('Control+z');
  await click(110, 235);
  await click(400, 235, { held: 'Shift' });
  await check('two', 'drawings 1,2', 'app.chosen()');
  await button('Align').click();
  await flyout.getByRole('menuitem', { name: 'Align left', exact: true }).click();
  await check('are aligned to each other', true, 'app.frames()[1][0] === app.frames()[2][0]');
  await press('Control+z');
  await press('Control+g');
  await check('grouped, by keys', 1, `app.types().filter((type) => type === 'group').length`);
  await act('draw-ungroup');
  await check('and taken apart', 0, `app.types().filter((type) => type === 'group').length`);
  await press('Escape', 'Escape');
  await click(700, 235);
  await act('draw-align-center');
  await check('one alone is aligned to the slide', 380, 'app.frames().at(app.chosen().split(" ")[1])[0]');
  await press('Control+z');
  await click(480, 235, { button: 'right' });
  await check('the other button selects what is under it', 'Bend', 'app.words(ui.drawn[0])');
  await flyout.getByRole('menuitem', { name: 'Duplicate' }).click();
  await check('and has a menu for it', 2, `app.texts().filter((text) => text === 'Bend').length`);
  await press('Escape');
  await act('shapes');
  await flyout.getByRole('button', { name: 'Ellipse', exact: true }).click();
  await page.waitForTimeout(200);
  await drag([100, 400], [220, 480]);
  await check('a shape is drawn', [[100, 400, 120, 80]], 'app.frames().slice(-1)');
  await keyboard.type('New');
  await check('and written in', 'New', 'app.texts().at(-1)');

  // ---- tables and charts ----
  await ask('ui.go(5)');
  await button('Table').click();
  await page.locator('.to-sizes i').nth(11).click();
  await check('a table, and its toolbar', [['table'], true], '[app.types(), ui.cells !== undefined]');
  const [tx, ty] = await ask<readonly [number, number]>('[app.frames()[0][0] + 20, app.frames()[0][1] + 12]');
  await click(tx, ty);
  await keyboard.type('cell');
  const rows = await ask<number>('ui.cells.table.rows.length');
  await top.getByRole('button', { name: /Insert rows/ }).click();
  await flyout.getByRole('menuitem', { name: 'Insert row below' }).click();
  await check('a row more', 1, `ui.cells.table.rows.length - ${rows}`);
  await top.getByRole('button', { name: 'Table style' }).click();
  await flyout.getByRole('button', { name: 'Medium Style 2 - Accent 3', exact: true }).click();
  await check('a style for it', true, `ui.cells.table.style !== undefined && ui.isWriting`);
  await act('chart');
  await flyout.getByRole('button', { name: 'Columns', exact: true }).click();
  await check('a chart, selected', [true, 'chart'], '[ui.chart !== undefined, app.types().at(-1)]');

  // ---- notes ----
  await ask('ui.go(1)');
  const notes = page.getByRole('textbox', { name: 'Notes for the speaker' });
  await notes.click();
  await keyboard.type('Say hello');
  await press('Enter');
  await keyboard.type('and wait');
  await check('notes are written', 'Say hello\nand wait', 'app.notes()');
  await press('Control+z');
  await check('and undone as one', ['', ''], `[app.notes(), document.querySelector('.to-notes').value]`);
  await ask('ui.go(0)');
  await check('those of another slide are seen with it', 'Welcome everybody, and wait for the last of them.', `document.querySelector('.to-notes').value`);

  // ---- motion ----
  await ask('ui.go(4)');
  await act('transition');
  await flyout.getByRole('button', { name: 'Push', exact: true }).click();
  await check('a transition', 'push', 'app.slide().transition?.type');
  await press('Escape');
  await click(110, 235);
  await act('animate');
  await flyout.getByRole('menuitem', { name: 'Entrance' }).click();
  await flyout.getByRole('menuitem', { name: 'Fly in', exact: true }).click();
  await check('an animation', ['1 click entrance'], 'app.effects()');
  await click(480, 235);
  await act('animations');
  await page.locator('.to-side').getByRole('button', { name: 'Add' }).click();
  await flyout.getByRole('menuitem', { name: 'Exit' }).click();
  await flyout.getByRole('menuitem', { name: 'Fade', exact: true }).click();
  await check('and another, from the panel', ['1 click entrance', '2 click exit'], 'app.effects()');
  await page.locator('.to-side').getByLabel('Begins').selectOption('after');
  await check('which begins after the first', ['1 click entrance', '2 after exit'], 'app.effects()');
  await page.locator('.to-step').nth(1).click();
  await press('Alt+ArrowUp');
  await check('and comes before it', '2', 'app.effects()[0][0]');
  await press('Delete');
  await check('and is gone', ['1 click entrance'], 'app.effects()');
  await act('animations');

  // ---- comments, links, finding ----
  await click(110, 235);
  await press('Control+Alt+m');
  await page.getByRole('textbox', { name: 'Write a comment' }).fill('Why?');
  await press('Enter');
  await check('a comment on a shape', [['Ada', true]], 'app.slide().comments.map((one) => [ui.document.commentAuthors[one.author].name, one.shape === app.slide().shapes[1].id])');
  await act('comments');
  await click(110, 235);
  await press('Control+k');
  await dialog.getByLabel('Or a place in this presentation').selectOption({ index: 7 });
  await dialog.getByRole('button', { name: 'Add link' }).click();
  await check('a link to a slide', true, 'app.slide().shapes[1].link?.anchor === app.slide(1).id');
  await click(110, 235, { held: 'ControlOrMeta' });
  await check('is followed', 1, 'ui.index');
  await press('Control+f');
  await page.waitForTimeout(80);
  await keyboard.type('product');
  await check('what is found is gone to', [3, 'text 3-10'], '[ui.index, app.chosen()]');
  await page.getByRole('textbox', { name: 'Replace with' }).fill('piece');
  await page.getByRole('button', { name: 'Replace all' }).click();
  await check('all are replaced', 'By piece', 'app.titles()[3]');
  await page.locator('.to-float').press('Escape');

  // ---- what slides stand on ----
  await act('master');
  await check('the layout of the slide', 'layouts', 'ui.standing?.list');
  await page.getByRole('option', { name: 'Master', exact: true }).or(page.getByRole('option', { name: /Office Theme/ })).first().click();
  await check('the master', 'masters', 'ui.standing?.list');
  await click(300, 90);
  await press('Escape');
  await check('its title is selected', 1, 'ui.drawn.length');
  await ask('void (ui.isReadOnly = true)');
  await check('who only reads sees slides', [false, true], `[ui.standing !== undefined, document.querySelector('.to-thumb[aria-selected=true] .to-slide-number').textContent === String(ui.page)]`);
  await ask('void (ui.isReadOnly = false)');
  await act('master');
  await page.getByRole('option', { name: 'Master', exact: true }).or(page.getByRole('option', { name: /Office Theme/ })).first().click();
  await click(300, 90);
  await press('Escape');
  await press('Control+b');
  await button('Back to the slides').click();
  await check('back at a slide, whose title is bold now', [false, true], '[ui.standing !== undefined, (ui.select({ drawings: [{ path: ["slides", ui.index, "shapes", 0] }] }), ui.isOn("bold"))]');
  await act('theme-colors');
  await flyout.getByRole('button', { name: 'Blue Warm', exact: true }).click();
  await check('other colors', 'Blue Warm', 'ui.theme.colorsName');

  // ---- the show ----
  await ask('app.open()');
  await ask('ui.go(1)');
  await act('present');
  await page.waitForSelector('.to-show canvas');
  await press('ArrowRight');
  await page.waitForTimeout(100);
  await press('ArrowRight');
  await page.waitForTimeout(100);
  await press('Escape');
  await check('the show ends where it was left', [3, false], `[ui.index, document.querySelector('.to-show') !== null]`);
  await act('present');
  await page.waitForSelector('.to-show canvas');
  await ask('app.open()');
  await check('or with the interface', false, `document.querySelector('.to-show') !== null`);

  await arrows(trying);
  await switches(trying, async () => { await page.locator('.to-top').getByRole('button', { name: 'More', exact: true }).click(); }, ['notes', 'Notes'], ['slide-list', 'List of slides']);
  await opens(trying);
  await asFiles(trying, 'Slideshow', [['PDF', 'pdf'], ['PowerPoint', 'pptx'], ['OpenDocument', 'odp'], ['This slide as a picture', 'png', 'picture']]);

  // ---- pictures beside each other, and what hangs over the edge ----
  await ask('app.open()');
  const even = 'app.margins().flat().every((margin, _, [first]) => margin === first && margin > 0)';
  await check('all pictures in the list have as much around them on each side', true, even);
  await check('each slide number sits inside the lower right corner of its picture', true, 'app.numbered()');
  await page.locator('.to-thumb').nth(0).click();
  await page.locator('.to-thumb').nth(2).click({ modifiers: ['Shift'] });
  await check('from one to another', 'slides 0,1,2', 'app.chosen()');
  // (the name of a section stands between the first and the second)
  await check('those that touch are one shape', ['6px', '6px 6px 0px 0px', '0px 0px 6px 6px', '6px'], `[...document.querySelectorAll('.to-thumb')].slice(0, 4).map((row) => getComputedStyle(row).borderRadius)`);
  await page.locator('.to-thumb').nth(0).click();
  await page.setViewportSize({ width: 1280, height: 480 });
  await check('and beside a bar to scroll with', [true, true], `[document.querySelector('.to-slides').scrollHeight > document.querySelector('.to-slides').clientHeight, ${even}]`);
  // At this width the fitted slide measures a fraction of a pixel more than the room for it.
  await page.setViewportSize({ width: 641, height: 700 });
  const fitted = 'ui.view.scroller.scrollWidth === ui.view.scroller.clientWidth && ui.view.page.clientWidth === ui.view.scroller.clientWidth - 52';
  await check('the slide fits the width of a half page without a scrollbar', true, fitted);
  await act('zoom-in');
  await check('a larger slide can still be scrolled', true, 'ui.view.scroller.scrollWidth > ui.view.scroller.clientWidth');
  await act('zoom-page');
  await check('and fits again when asked', true, fitted);
  await ask('app.open({ ...ui.document, width: 4032, height: 2268 })');
  await check('a large slide fits even below 10% zoom', true, `ui.zoom.now === ui.view.fits.page && ui.zoom.now < 0.1 && ${fitted}`);
  await page.setViewportSize({ width: 1280, height: 800 });
  await ask(`app.open(app.hanging())`);
  await check('what reaches over the edge is seen there, for it can be taken by that', [true, false], '[app.isMarked(480, 560), app.isMarked(100, 560)]');
  await ask('void (ui.isReadOnly = true)');
  await check('but not when it is only to be read', false, 'app.isMarked(480, 560)');
  await ask('void (ui.isReadOnly = false)');
  await check('and again when it may be changed', true, 'app.isMarked(480, 560)');
  await check('what is cut out has soft edges', true, 'app.softPixels() > 60');

  // ---- a phone, and nobody who may change it ----
  await page.setViewportSize({ width: 390, height: 780 });
  await check('the list is a strip', true, 'ui.view.list.isAcross');
  await ask('app.open()');                 // Safari counts what is in the row only then
  await check('in which each slide is beside the one before', [0, 92], `(() => {
    const boxes = [...document.querySelectorAll('.to-thumb > div')].map((thumb) => thumb.getBoundingClientRect());
    return [boxes.slice(1).filter(({ left }, before) => left < boxes[before].right).length, Math.round(boxes[0].width)];
  })()`);
  await page.setViewportSize({ width: 1280, height: 800 });
  await ask('app.open(undefined, { readOnly: true, page: 4 })');
  await check('it is opened at a slide', [4, 'true'], `[ui.page, document.querySelectorAll('.to-thumb')[3].getAttribute('aria-selected')]`);
  await slides.nth(2).click();
  await press('Delete');
  await check('nothing is deleted when it is only to be read', [6, 2], '[ui.document.slides.length, ui.index]');
  await turns(trying, 'slides', ['works wörkshop', 1]);
  await slides.nth(2).click();
  await press('Delete');
  await check('and then it is', 5, 'ui.document.slides.length');
  await ask('void (ui.isReadOnly = true)');
  await press('Control+z');
  await check('and does not come back while it is only to be read', 5, 'ui.document.slides.length');
  await ask('void (ui.isReadOnly = false)');
  await press('Control+z');
  await check('but after that', 6, 'ui.document.slides.length');
  await zooms(trying, (options) => ask(`app.open(undefined, ${options})`));

  // ---- two people ----
  await page.setViewportSize({ width: 1440, height: 800 });
  await ask('app.together()');
  await ask('ui.select({ drawings: [{ path: ["slides", 0, "shapes", 0] }] })');
  await check('what one has selected is framed for the other', ['Ada i span'], `[...document.querySelectorAll('#Bo .to-others [role=img]')].map((one) => [one.getAttribute('aria-label'), ...[...one.children].map(({ tagName }) => tagName.toLowerCase())].join(' '))`);
  await ask('ui.select({ anchor: { path: ["slides", 0, "shapes", 0, "text"], offset: 0 }, focus: { path: ["slides", 0, "shapes", 0, "text"], offset: 3 } })');
  await check('and where they write', ['Ada b i u span'], `[...document.querySelectorAll('#Bo .to-others [role=img]')].map((one) => [one.getAttribute('aria-label'), ...[...one.children].map(({ tagName }) => tagName.toLowerCase())].join(' '))`);
  await ask('ui.go(1)');
  await check('the other goes along to the next slide', 1, 'app.both[1].index');

  // ---- a show for somebody else ----
  await ask('ui.present(true)');
  await page.waitForSelector('#Bo .to-show canvas');
  await check('whoever speaks has the notes, what comes next and the time', ['Welcome everybody, and wait for the last of them.', 'Slide 1 of 6', 2], `[document.querySelector('#Ada .to-speaks pre').textContent, document.querySelector('#Ada .to-speaks header span').textContent, document.querySelectorAll('#Ada .to-speaks canvas').length]`);
  await check('and the others nothing but the slide', [1, ''], `[document.querySelector('#Bo .to-show').children.length, document.querySelector('#Bo .to-show').textContent]`);
  await check('who gives the keyboard to the slides gives it to the show over them', ['Bo', 'Ada'], `[app.both[1], ui].map((one) => (one.focus(), document.activeElement.closest('.to-show')?.closest('[id]').id))`);
  const first = await ask<string>(`app.look('#Bo .to-show canvas')`);
  await press('ArrowRight');
  await check('they go along', [true, true], `[app.both[1].showing === undefined, app.look('#Bo .to-show canvas') !== '${first}']`);
  await check('to the same slide', 'Slide 2 of 6', `document.querySelector('#Ada .to-speaks header span').textContent`);
  const second = await ask<string>(`(await new Promise((done) => setTimeout(done, 400)), app.look('#Bo .to-show canvas'))`);
  await ask('app.both[1].change((document) => ({ ops: [{ path: ["slides", 1, "background"], set: { fill: { type: "solid", color: { rgb: "228833" } } } }] }))');
  await check('what somebody changes meanwhile is seen in the show', true, `app.look('#Bo .to-show canvas') !== '${second}'`);
  await press('b');
  await check('a black screen is black for all', true, `(({ width, height }, context) => context.getImageData(width / 2, height / 2, 1, 1).data.slice(0, 3).every((value) => value === 0))(document.querySelector('#Bo .to-show canvas'), document.querySelector('#Bo .to-show canvas').getContext('2d'))`);
  await press('b');
  await ask('app.both[1].watch({ state: { slide: 5, clicks: "none" }, now: "soon" })');
  await check('what is no show ends it, and nothing else', [false, true], `[document.querySelector('#Bo .to-show') !== null, document.querySelector('#Ada .to-show') !== null]`);
  await press('ArrowRight');
  await page.waitForSelector('#Bo .to-show canvas');
  await press('Escape');
  await check('it ends for all, where it was left', [0, 2, 2], `[document.querySelectorAll('.to-show').length, ui.index, app.both[1].index]`);
  await check('and the slides have the keyboard again', true, `document.activeElement.closest('#Ada') !== null && document.activeElement !== document.body`);
};
