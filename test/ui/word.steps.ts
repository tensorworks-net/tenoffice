import type { Trying } from '../ui.browser.ts';
import { asFiles } from './file.ts';
import { arrows } from './menus.ts';
import { opens } from './opening.ts';
import { turns } from './turning.ts';
import { zooms } from './zooming.ts';

export default async (trying: Trying): Promise<void> => {
  const { page, ask, check, act, press, settle } = trying;
  const { keyboard, mouse } = page, top = page.locator('.to-top'), button = (label: string) => top.getByRole('button', { name: label, exact: true });
  const flyout = page.locator('.to-flyout');

  // ---- writing, and what the buttons say of it ----
  await ask('app.blank()');
  await ask('ui.focus()');
  await keyboard.type('One ');
  await button('Bold').click();
  await keyboard.type('two');
  await check('bold is written', [['One ', false], ['two', true]], 'app.runs(0)');
  await check('its button says so', 'true', `document.querySelector('.to-top [aria-label=Bold]').getAttribute('aria-pressed')`);
  await press('Control+b');
  await check('keys and button are one', 'false', `document.querySelector('.to-top [aria-label=Bold]').getAttribute('aria-pressed')`);
  await button('Undo').click();
  await check('what was typed is undone at once', [['One ', false]], 'app.runs(0)');
  await button('Redo').click();
  await check('and done again', [['One ', false], ['two', true]], 'app.runs(0)');

  // ---- fields in the toolbar ----
  await press('Control+a');
  const [style, font, size] = [0, 1, 2].map((at) => top.getByRole('combobox').nth(at));
  await size!.click();
  await keyboard.type('31');
  await press('Enter');
  await check('a size that is in no list is typed', [31, 31], 'app.props(0).map(({ size }) => size)');
  await keyboard.press('ArrowRight');
  await keyboard.type('!');
  await check('writing goes on after that', 'One two!', 'app.text(0)');
  await font!.click();
  await keyboard.type('Georg');
  await press('Enter');
  await keyboard.type('?');
  await check('the first of the fonts that go with what was typed', 'Georgia', 'app.props(0).at(-1).font.latin');
  await style!.click();
  await flyout.getByRole('option', { name: 'Heading 1', exact: true }).click();
  await check('a style is chosen', 'Heading1', 'app.style(0)');
  await check('and is shown', 'Heading 1', `document.querySelector('.to-top input').value`);
  await press('Control+Alt+0');
  await check('or given by keys', 'Normal', `app.style(0) ?? 'Normal'`);

  // ---- colors ----
  await press('Control+a');
  await top.getByRole('button', { name: /Text color/ }).last().click();
  await flyout.getByRole('menuitemradio', { name: 'Red', exact: true }).click();
  await check('a color', 'FF0000', 'app.props(0)[0].color.rgb');
  await press('ArrowRight', 'Enter');
  await keyboard.type('Second');
  await press('Shift+Home');
  await button('Text color').click();
  await check('the last color again, by the button alone', 'FF0000', 'app.props(1)[0].color.rgb');

  // ---- paragraphs and lists ----
  await button('Alignment').click();
  await flyout.getByRole('menuitemradio', { name: /Center/ }).click();
  await check('centered', 'center', 'app.block(1).props.align');
  await press('Control+Shift+L');
  await check('and left again, by keys', 'start', `ui.formatting.paragraph.props.align ?? 'start'`);
  await button('Bullets').click();
  await check('a list', true, 'app.block(1).props.list !== undefined');

  // ---- tables ----
  await press('End', 'Enter', 'Enter');
  await button('Table').click();
  await page.locator('.to-sizes i').nth(11).click();
  await check('a table, and the caret in it', ['table', true], '[app.block(2).type, ui.cells !== undefined]');
  await check('its toolbar has come', true, `[...document.querySelectorAll('.to-top button')].some((one) => /Insert rows/.test(one.getAttribute('aria-label')))`);
  await keyboard.type('cell');
  const rows = await ask<number>('app.table().rows.length');
  await top.getByRole('button', { name: /Insert rows/ }).click();
  await flyout.getByRole('menuitem', { name: 'Insert row below' }).click();
  await check('a row more', 1, `app.table().rows.length - ${rows}`);
  await act('table-dialog');
  await page.locator('dialog').getByRole('button', { name: 'Close' }).click();
  await keyboard.type('!');
  await check('writing goes on after a dialog', '!', 'app.cell(1)');

  // ---- finding ----
  await ask('app.open()');
  await ask('ui.focus()');
  await page.waitForTimeout(300);
  await press('Control+f');
  await page.waitForTimeout(50);
  await keyboard.type('workshop');
  await check('all that are found', true, 'ui.found.length > 3');
  await page.getByRole('textbox', { name: 'Replace with' }).fill('studio');
  await page.getByRole('button', { name: 'Replace all' }).click();
  await check('are replaced', 'The studio in 2026', 'app.text(0)');
  await press('Escape', 'Control+z');
  await check('and undone in one step', 'The Workshop in 2026', 'app.text(0)');

  // ---- comments ----
  await press('Control+Home', 'Control+Shift+ArrowRight', 'Control+Alt+m');
  await page.getByRole('textbox', { name: 'Write a comment' }).fill('Why?');
  await press('Enter');
  await check('a comment', ['Ada', 'Why?'], 'Object.values(ui.document.comments ?? {}).map((one) => [one.author, app.plain(one.content)])[0]');
  await act('comments');

  // ---- drawings and charts ----
  await press('Control+End');
  await button('Shapes').click();
  await flyout.getByRole('button', { name: 'Ellipse', exact: true }).click();
  await settle();
  await page.waitForTimeout(200);
  await mouse.move(400, 300);
  await mouse.down();
  await mouse.move(560, 400, { steps: 4 });
  await mouse.up();
  await check('a shape is drawn and selected', 1, 'ui.drawn.length');
  await press('Delete');
  await check('and deleted', 0, 'ui.drawn.length');
  await press('Control+Home');
  await act('chart');
  await flyout.getByRole('button', { name: 'Columns', exact: true }).click();
  await check('a chart in the text, selected', true, 'ui.chart !== undefined');
  await press('Control+z');

  await arrows(trying);
  await opens(trying);
  await asFiles(trying, 'Document', [['PDF', 'pdf'], ['Word', 'docx'], ['OpenDocument', 'odt'], ['Rich text', 'rtf']]);

  // ---- toolbars as somebody wants them ----
  await act('customize');
  const dialog = page.locator('dialog');
  await dialog.getByRole('button', { name: 'Add toolbar' }).click();
  await press('Escape');
  await check('a toolbar was added and is kept', true, 'app.kept?.some(({ own }) => own) ?? false');

  // ---- only to be read ----
  await ask('app.open(undefined, { readOnly: true, page: 3 })');
  await check('it is opened at a page', [3, 0], '[ui.page, Math.round(ui.view.pages.shown.place({ page: 2, x: 0, y: 0 })[1] - ui.view.scroller.scrollTop - 16)]');
  await ask('void (ui.page = 2)');
  await check('and goes to another', 2, 'ui.page');
  await ask('ui.focus()');
  await press('ArrowRight');
  await check('an arrow goes on to the next page', 3, 'ui.page');
  await press('ArrowLeft');
  await press('ArrowLeft');
  await check('and back', 1, 'ui.page');
  await press('ArrowDown');
  await check('another moves what is read', 48, 'Math.round(ui.view.scroller.scrollTop)');
  await press('End');
  await check('to the end', [true, true], '[ui.page === ui.view.pages.shown.layout.count, document.querySelector(".to-office").textContent.includes(`Page ${ui.page} of ${ui.page}`)]');
  await press('Home');
  await check('and to the beginning', 0, 'ui.view.scroller.scrollTop');
  await ask('app.open(undefined, { readOnly: true })');
  await ask('ui.focus()');
  await keyboard.type('No');
  await press('Delete');
  await check('nothing is written in what is only to be read', 'The Workshop in 2026', 'app.text(0)');
  await turns(trying, 'word', ['works wörkshop', 27]);
  await keyboard.type('Yes ');
  await check('and then it is', 'Yes The Workshop in 2026', 'app.text(0)');
  await ask('void (ui.isReadOnly = true)');
  await keyboard.type('No');
  await press('Control+z');
  await check('and stays as it is once it is only to be read again', 'Yes The Workshop in 2026', 'app.text(0)');
  await zooms(trying, (options) => ask(`app.open(undefined, ${options})`));
};
