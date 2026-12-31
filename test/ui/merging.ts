// Letters to the people in a workbook: fields for its columns, the letter to each of them on the page, and all as files.
import { readFile } from 'node:fs/promises';
import { read, write } from '../../src/index.ts';
import { readZip } from '../../src/core/package/zip.ts';
import { plainText } from '../../src/core/text/text.ts';
import { createWorkbook } from '../../src/sheets/index.ts';
import type { WordDocument } from '../../src/word/model.ts';
import type { Trying } from '../ui.browser.ts';
import { fileName, fromMenu, pickWith } from './menus.ts';

const PEOPLE = [['First name', 'Last name', 'City', 'Owes'], ['Ann', 'Lee', 'Oslo', 1200.5], ['Bo', 'Ek', 'Lund', 80], ['Cy', 'Moe', 'Bergen', 9.9]] as const;

export async function merges(trying: Trying): Promise<void> {
  const { page, ask, check, act, press } = trying, bar = page.locator('.to-top'), flyouts = page.locator('.to-flyout'), dialog = page.locator('dialog'), press1 = (label: string) => bar.getByRole('button', { name: label, exact: true }).click();
  const workbook = await write(createWorkbook({ sheets: [
    { name: 'Guests', rows: PEOPLE.map((row, i) => row.map((value, column) => (i && column === 3 ? { value, format: { number: '"$"#,##0.00' } } : value))) }, { name: 'Notes', rows: [['A', 'B'], [1, 2]] },
  ] }), 'xlsx'), list = { name: 'Guests.xlsx', data: workbook };
  const seen = `ui.shown.document.body.blocks.map(({ content }) => content.map(({ text }) => text ?? '').join(''))`, value = `document.querySelector('.to-top [aria-label=Recipient]').value`;
  const field = async (...labels: readonly string[]): Promise<void> => { await press1('Merge field'); await fromMenu(flyouts, labels); };

  await ask('app.blank()');
  await ask('ui.focus()');
  await check('there is nothing of a merge before', false, `document.querySelector('.to-top [aria-label="Merge field"]')?.offsetParent != null`);
  await pickWith(trying, list, 'Mail merge');
  await dialog.waitFor();
  await check('sheets are asked about if there are several', ['Guests (3)', 'Notes (1)'], `[...document.querySelectorAll('dialog select')[0].options].map(({ text }) => text)`);
  await dialog.getByRole('button', { name: 'Use' }).click();
  await check('the letter is written first', [false, '1 of 3'], `[ui.isReadOnly, ${value}]`);
  await field('Greeting');
  await press('Enter');
  await page.keyboard.type('You owe ');
  await field('Owes');
  await page.keyboard.type(' in ');
  await field('City');
  await check('fields say what they are for', ['«GreetingLine»', 'You owe «Owes» in «City»'], seen);

  await press1('Preview letters');
  await check('and in a letter what there is of somebody', ['Dear Ann,', 'You owe $1,200.50 in Oslo'], seen);
  await check('the document is what it was', [true, true, '«GreetingLine»'], `[ui.isReadOnly, ui.document !== ui.shown.document, app.text(0)]`);
  await check('and nobody writes in a letter', true, `document.querySelector('.to-top [aria-label=Bold]').disabled`);
  await page.locator('.to-page').first().click({ position: { x: 300, y: 200 }, force: true });
  await page.keyboard.type('No');
  await check('neither by clicking there first', ['Dear Ann,', 'You owe $1,200.50 in Oslo'], seen);
  await press1('Next letter');
  await check('the next one', ['Dear Bo,', '2 of 3'], `[${seen}[0], ${value}]`);
  await bar.getByRole('combobox', { name: 'Recipient' }).click();
  await flyouts.getByRole('option', { name: /Cy Moe/ }).click();
  await check('or one by the name', ['Dear Cy,', '3 of 3', true], `[${seen}[0], ${value}, document.querySelector('.to-top [aria-label="Next letter"]').disabled]`);
  await bar.getByRole('combobox', { name: 'Recipient' }).click();
  await page.keyboard.type('1');
  await press('Enter');
  await check('or the number', ['Dear Ann,', '1 of 3'], `[${seen}[0], ${value}]`);
  await press1('Preview letters');
  await ask('ui.focus()');
  await press('Control+End');
  await page.keyboard.type('.');
  await check('back in the document one goes on writing', 'You owe «Owes» in «City».', 'app.text(1)');

  const finish = async (label: string): Promise<{ readonly name: string; readonly data: Uint8Array }> => {
    await press1('Finish');
    const [download] = await Promise.all([page.waitForEvent('download'), fromMenu(flyouts, [label])]);
    return { name: fileName(download), data: new Uint8Array(await readFile(await download.path())) };
  };
  const lines = async (data: Uint8Array): Promise<string[]> => plainText((await read(data, { name: 'a.docx' }) as WordDocument).body).split('\n').filter(Boolean);
  const one = await finish('Word');
  await check('all letters in one file', ['Document letters.docx', ['Dear Ann,', 'You owe $1,200.50 in Oslo.', 'Dear Bo,', 'You owe $80.00 in Lund.', 'Dear Cy,', 'You owe $9.90 in Bergen.']], JSON.stringify([one.name, await lines(one.data)]));
  const each = await finish('Word files'), files = readZip(each.data);
  await check('or a file for each', ['Document letters.zip', ['1 Ann Lee.docx', '2 Bo Ek.docx', '3 Cy Moe.docx'], ['Dear Bo,', 'You owe $80.00 in Lund.']], JSON.stringify([each.name, [...files.keys()], await lines(files.get('2 Bo Ek.docx')!.read())]));
  const pdf = await finish('PDF');
  await check('or a PDF', ['Document letters.pdf', '%PDF'], JSON.stringify([pdf.name, String.fromCharCode(...pdf.data.subarray(0, 4))]));

  await press1('Preview letters');
  await ask('void (ui.isReadOnly = true)');
  await check('who goes on to read only sees the document', ['«GreetingLine»', true, true], `[${seen}[0], ui.isReadOnly, ui.merging === undefined]`);
  await ask('void (ui.isReadOnly = false)');
  await pickWith(trying, { name: 'Guests.csv', data: new TextEncoder().encode('First name,Town\nDi,Rome\n') }, 'Mail merge');
  await check('a letter is seen at once if there are fields, and what the list lacks is said', ['Dear Di,', 'The list has no “Owes” or “City”'], `[${seen}[0], document.querySelector('.to-toast')?.textContent]`);
  await press1('End mail merge');
  await check('ended, the document is there again', ['«GreetingLine»', false, false], `[${seen}[0], ui.isReadOnly, document.querySelector('.to-top [aria-label="Merge field"]')?.offsetParent != null]`);
  await act('undo');
}
