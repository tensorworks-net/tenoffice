import { readFile } from 'node:fs/promises';
import { read, type AnyDocument, type Workbook } from '../../src/index.ts';
import type { VisioDocument } from '../../src/visio/model.ts';
import type { Trying } from '../ui.browser.ts';

// The example as somebody uses it: something new of each kind, saved, and opened again.
export default async ({ page, check }: Trying): Promise<void> => {
  const { keyboard } = page, button = (name: string) => page.locator('header').getByRole('button', { name, exact: true }), name = 'document.querySelector("#name").textContent';
  page.on('dialog', (dialog) => { void dialog.accept(); });
  const saved = async (): Promise<{ readonly path: string; readonly document: AnyDocument }> => {
    const [download] = await Promise.all([page.waitForEvent('download'), button('Save').click()]), path = await download.path();
    return { path, document: await read(await readFile(path), { name: download.suggestedFilename() }) };
  };
  await check('it begins with a document', 'Document.docx', name);
  await keyboard.type('Written here');
  await check('which is not saved yet', 'Document.docx •', name);
  const { document: written, path } = await saved();
  await check('and then is', 'Document.docx', name);
  await check('with what was written', true, String(JSON.stringify(written).includes('Written here')));

  await button('New spreadsheet').click();
  await check('a spreadsheet instead', 'Spreadsheet.xlsx', name);
  await page.locator('.to-top button').first().waitFor();
  for (const entry of ['2', '3', '=A1*A2']) { await keyboard.type(entry); await keyboard.press('Enter'); }
  const { document: workbook } = await saved();
  await check('is saved with its formula and the result', { formula: 'A1*A2', value: 6 }, JSON.stringify((workbook as Workbook).sheets[0]!.grid.cell(2, 0)));

  await button('New slideshow').click();
  await check('a slideshow instead', 'Slideshow.pptx', name);
  await page.locator('.to-thumb').first().waitFor();
  await page.locator('.to-top').getByRole('button', { name: 'New slide', exact: true }).click();
  await check('has another slide', 2, 'document.querySelectorAll(".to-thumb").length');

  await button('New drawing').click();
  await check('a drawing instead', 'Drawing.vsdx', name);
  await page.locator('.to-top').getByRole('button', { name: 'Rectangle', exact: true }).click();
  await page.mouse.click(600, 400);
  const { document: drawing } = await saved();
  await check('is saved with its shape', 1, String((drawing as VisioDocument).pages[0]!.shapes.length));

  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button('Open…').click()]);
  await chooser.setFiles({ name: 'Again.docx', mimeType: '', buffer: await readFile(path) });
  await check('and the first is opened again', 'Again.docx', name);
  await check('in one interface', 1, 'document.querySelectorAll(".to-office").length');
};
