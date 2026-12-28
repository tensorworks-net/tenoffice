// A document as another file and on paper, the same in all three applications.
import { readFile } from 'node:fs/promises';
import { sniff } from '../../src/index.ts';
import type { Trying } from '../ui.browser.ts';

export async function asFiles({ page, ask, check, press, act }: Trying, title: string, wanted: readonly (readonly [label: string, format: string, seenAs?: string])[]): Promise<void> {
  const menu = page.locator('.to-flyout').last();
  for (const [label, format, seenAs = format] of wanted) {
    await act('download');
    const [download] = await Promise.all([page.waitForEvent('download'), menu.getByRole('menuitem', { name: label }).first().click()]), data = await readFile(await download.path());
    const is = [download.suggestedFilename(), (await sniff(new Uint8Array(data), download.suggestedFilename()))?.format];
    await check(`downloaded as ${format}`, [`${title}.${format}`, seenAs], JSON.stringify(is));
  }
  await ask('void (ui.options.onPrint = ({ name, data }) => { app.printed = [name, String.fromCharCode(...data.subarray(0, 4))]; })');
  await press('Control+p');
  await check('and printed by whoever opened it', [`${title}.pdf`, '%PDF'], 'app.printed');
}
