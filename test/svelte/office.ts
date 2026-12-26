// The page around a document: a file of one's own, one behind a password, undo and redo by buttons, every format that there is, and a
// second window with the same document.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Page } from 'playwright';
import { read, write, type AnyDocument } from '../../src/index.ts';
import type { Trial } from './trial.ts';

const WORD = 'Zebra';
// Where a click leads to where something can be written, as parts of the page.
const FILES: Readonly<Record<string, { readonly at: readonly [x: number, y: number]; readonly clicks: number }>> = {
  'letter.docx': { at: [0.5, 0.35], clicks: 1 }, 'budget.xlsx': { at: [0.8, 0.8], clicks: 1 }, 'company.pptx': { at: [0.35, 0.45], clicks: 2 },
};

const textOf = async (document: AnyDocument): Promise<string> => (document.kind === 'sheets' ? new TextDecoder().decode(await write(document, 'csv')) : JSON.stringify(document));
const shows = (page: Page, text: string, isThere = true): Promise<boolean> =>
  page.waitForFunction(([text, isThere]) => (document.querySelector('.page')?.textContent ?? '').includes(text) === isThere, [text, isThere] as const, { timeout: 10_000 }).then(() => true, () => false);

export async function tryOffice(trial: Trial, directory: string, { everyFormat }: { readonly everyFormat: boolean }): Promise<void> {
  const { name, check, picture } = trial;
  for (const [file, { at: [x, y], clicks }] of Object.entries(FILES)) {
    const page = await trial.open(), what = `${name}, ${file}`, kind = file.split('.')[0]!;
    await page.setInputFiles('input[type=file]', join(directory, file));
    await page.waitForSelector('.page canvas');
    check(`${what}: a file of one's own is open`, await page.title() === file, await page.title());
    const box = (await page.locator('.page').first().boundingBox())!;
    await page.mouse.click(box.x + box.width * x, box.y + box.height * y, { clickCount: clicks });
    await page.keyboard.type(`${WORD} `);
    if (kind === 'budget') await page.keyboard.press('Enter');
    check(`${what}: something is written in it`, await shows(page, WORD));
    await picture(page, `office-${kind}`);
    await page.click('text=Undo');
    check(`${what}: which the button takes back`, await shows(page, WORD, false));
    await page.click('text=Redo');
    check(`${what}: and brings back`, await shows(page, WORD));
    if (everyFormat) await saveAll(trial, page, what);

    const [second] = await Promise.all([page.context().waitForEvent('page'), page.click('text=Second window')]);
    await second.waitForSelector('.page canvas');
    check(`${what}: a second window has what the first has`, await shows(second, WORD));
    await second.mouse.click(box.x + box.width * x, box.y + box.height * y, { clickCount: clicks });
    if (kind === 'budget') await second.keyboard.press('ArrowRight');
    await second.keyboard.type('Quagga ');
    if (kind === 'budget') await second.keyboard.press('Enter');
    check(`${what}: what is written there is in the first`, await shows(page, 'Quagga'));
    await second.click('text=Undo');
    check(`${what}: and undone there only that is gone`, await shows(page, 'Quagga', false) && await shows(page, WORD));
    await second.close();
    await page.close();
  }

  const page = await trial.open();
  page.once('dialog', (dialog) => void dialog.accept('secret'));
  await page.setInputFiles('input[type=file]', join(directory, 'secret.docx'));
  check(`${name}: a file behind a password`, await page.waitForSelector('.page canvas').then(() => true, () => false));
  await page.close();
}

async function saveAll({ check, say }: Trial, page: Page, what: string): Promise<void> {
  await page.waitForFunction(() => document.querySelector('option') !== null);
  const formats = await page.locator('option').allTextContents(), wrong: string[] = [], start = performance.now();
  for (const format of formats) {
    await page.selectOption('select', { label: format });
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('text=Save')]), data = new Uint8Array(await readFile(await download.path())), name = download.suggestedFilename();
    const isRight = format === 'pdf' ? new TextDecoder('latin1').decode(data.subarray(0, 5)) === '%PDF-' : await read(data, { name }).then(textOf).then((text) => text.includes(WORD), (error: Error) => { wrong.push(error.message); return false; });
    if (!isRight) wrong.push(`${format} (${name}, ${data.length} bytes)`);
  }
  check(`${what}: saved in ${formats.length} formats, and read again: ${formats.join(', ')}`, formats.length > 10 && wrong.length === 0, wrong);
  say(`       ${what}: ${Math.round((performance.now() - start) / formats.length)} ms for each. ${await page.locator('output').textContent()}`);
}
