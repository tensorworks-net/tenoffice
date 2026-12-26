// A workbook of 50,000 rows: scrolled, and written in.
import type { Page } from 'playwright';
import { movePicture } from './picture.ts';
import { compose, profiled, scroll, type Trial } from './trial.ts';

export async function trySheet(trial: Trial): Promise<void> {
  const { name, check, picture } = trial, sheet = await trial.open('sales.xlsx');
  await sheet.waitForTimeout(1000);
  await picture(sheet, 'sheet');
  await writeCells(trial, sheet);
  await movePicture(trial, sheet, 'sheet');
  await sheet.keyboard.press('Escape');
  // As fast as a wheel is turned, and then so far each time that nothing of what was there can stay.
  const near = await scroll(sheet, 250, 60), far = await profiled(trial, sheet, () => scroll(sheet, 4000, 40));
  check(`${name}: a sheet scrolls`, far.end > 100_000 && near.median < 40 && far.median < 100, { near, far });
  const shown = await sheet.locator('.page').textContent() ?? '';
  check(`${name}: and shows what is there`, /\d{4,}/.test(shown), shown.slice(0, 80));
  await picture(sheet, 'sheet-scrolled');
  await sheet.close();
}

// Beside the table, and not right beside it, where it would grow by a column.
async function writeCells(trial: Trial, sheet: Page): Promise<void> {
  const { name, check, picture } = trial;
  const box = (await sheet.locator('.page').boundingBox())!, text = async (): Promise<string> => { await sheet.waitForTimeout(300); return await sheet.locator('.page').textContent() ?? ''; };
  const { keyboard } = sheet;
  await sheet.mouse.click(box.x + box.width - 120, box.y + 200);
  await keyboard.type('=6*7000001');
  const open = await sheet.locator('.cell').textContent();
  check(`${name}: what is being written stands over the cell`, open === '=6*7000001', open);
  await picture(sheet, 'sheet-writing');
  await keyboard.press('Enter');
  check(`${name}: a formula is entered and calculated`, (await text()).includes('42000006') && await sheet.locator('.cell').count() === 0, (await text()).slice(-80));
  await compose(sheet, trial, ['k', 'か', 'かん'], '漢字');
  await keyboard.press('Enter');
  check(`${name}: an input method writes in the cell below`, (await text()).includes('漢字'));
  await keyboard.press('Control+z');
  check(`${name}: undo takes back one cell`, !(await text()).includes('漢字') && (await text()).includes('42000006'));
  await keyboard.press('Control+z');
  check(`${name}: and the one before`, !(await text()).includes('42000006'));
  await keyboard.press('Control+Shift+z');
  check(`${name}: redo`, (await text()).includes('42000006'));
}
