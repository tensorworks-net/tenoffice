// Two versions of a document: what is different is seen in the one that is open, or in a file of its own.
import { readFile } from 'node:fs/promises';
import { read, write } from '../../src/index.ts';
import { createDocument } from '../../src/word/index.ts';
import type { WordDocument } from '../../src/word/model.ts';
import type { Trying } from '../ui.browser.ts';
import { fileName, pickWith } from './menus.ts';

const marked = ({ body }: WordDocument): unknown => body.blocks.flatMap((block) => ('content' in block ? (block.content as readonly { readonly text?: string; readonly props: { readonly inserted?: unknown; readonly deleted?: unknown } }[]).map(({ text, props }) => (props.inserted ? '+' : props.deleted ? '-' : '') + (text ?? '')) : []));

export async function compares(trying: Trying): Promise<void> {
  const { page, ask, check, press } = trying, dialog = page.locator('dialog'), bar = page.locator('.to-top'), toast = `document.querySelector('.to-toast')?.textContent`;
  const other = { name: 'Second.docx', data: await write(createDocument(['The quick brown fox leaps', 'And sleeps']), 'docx') }, runs = `(${marked})(ui.document)`;
  await ask('app.blank()');
  await ask('ui.focus()');
  await page.keyboard.type('The brown fox jumps');
  await press('Enter');
  await page.keyboard.type('And sleeps');

  await pickWith(trying, other, 'Review', 'Compare');
  await dialog.waitFor();
  await check('the other file is asked about by its name', ['Second.docx', 'This document'], `[...document.querySelectorAll('dialog select')[0].options].map(({ text }) => text)`);
  await dialog.getByRole('button', { name: 'Compare', exact: true }).click();
  await check('what is different is a tracked change', ['The ', '+quick ', 'brown fox ', '-jumps', '+leaps', 'And sleeps'], runs);
  await check('the first of which is selected, and how many there are is said', [4, 10, '3 changes'], `[ui.at.anchor.offset, ui.at.focus.offset, ${toast}]`);
  await check('changes are not tracked from now on', false, 'ui.tracks');
  await bar.getByRole('button', { name: 'Accept change', exact: true }).click();
  await check('one is accepted, and the next is there', [['The quick brown fox ', '-jumps', '+leaps', 'And sleeps'], true], `[${runs}, document.querySelector('.to-top [aria-label="Accept change"]').offsetParent !== null]`);
  await bar.getByRole('button', { name: 'Accept change', exact: true }).click();
  await bar.getByRole('button', { name: 'Reject change', exact: true }).click();
  await check('after the last the buttons for that are gone', [['The quick brown fox ', 'And sleeps'], false], `[${runs}, document.querySelector('.to-top [aria-label="Accept change"]')?.offsetParent != null]`);
  await press('Control+z', 'Control+z', 'Control+z', 'Control+z');
  await check('all of it is undone', ['The brown fox jumps', 'And sleeps'], runs);

  await pickWith(trying, other, 'Review', 'Compare');
  await dialog.waitFor();
  await dialog.getByLabel('The newer version').selectOption({ label: 'This document' });
  await dialog.locator('select').nth(2).selectOption({ label: 'A new file' });
  const [download] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'Compare', exact: true }).click()]);
  const made = await read(new Uint8Array(await readFile(await download.path())), { name: download.suggestedFilename() });
  await check('or a file of its own, the other way round', ['Document compared.docx', ['The ', '-quick ', 'brown fox ', '-leaps', '+jumps', 'And sleeps']], JSON.stringify([fileName(download), marked(made as WordDocument)]));
  await check('and nothing in this one', ['The brown fox jumps', 'And sleeps'], runs);

  await pickWith(trying, { name: 'Same.txt', data: new TextEncoder().encode('The brown fox jumps\nAnd sleeps\n') }, 'Review', 'Compare');
  await dialog.getByLabel('Changes in formatting').uncheck();
  await dialog.getByRole('button', { name: 'Compare', exact: true }).click();
  await check('of the same text nothing is marked', [true, ['The brown fox jumps', 'And sleeps']], `[/^(There are no differences|Nothing is different but )/.test(${toast}), ${runs}]`);
  await pickWith(trying, { name: 'Numbers.csv', data: new TextEncoder().encode('1,2\n') }, 'Review', 'Compare');
  await check('a file of another kind is not compared', [true, false], `[/^This is no text document/.test(${toast}), Boolean(document.querySelector('dialog'))]`);
}
