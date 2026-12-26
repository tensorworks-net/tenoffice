// A workbook of 50,000 rows: scrolled, and written in.
import type { Page } from 'playwright';
import { movePicture } from './picture.ts';
import { click, compose, profiled, scroll, type Trial } from './trial.ts';

export async function trySheet(trial: Trial): Promise<void> {
  const { name, check, picture } = trial, sheet = await trial.open('sales.xlsx');
  await sheet.waitForTimeout(1000);
  await picture(sheet, 'sheet');
  await writeCells(trial, sheet);
  await holdPast(trial, sheet);
  await movePicture(trial, sheet, 'sheet');
  await sheet.keyboard.press('Escape');
  // As fast as a wheel is turned, and then so far each time that nothing of what was there can stay.
  const near = await scroll(sheet, 250, 60), far = await profiled(trial, sheet, () => scroll(sheet, 4000, 40));
  check(`${name}: a sheet scrolls`, far.end > 100_000 && near.median < (trial.browser === 'chromium' ? 40 : 100) && far.median < 100, { near, far });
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
  await click(sheet, box.x + box.width - 120, box.y + 200);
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

// Who selects more than is seen holds the pointer past the edge, and the sheet goes on under it.
async function holdPast({ name, check, picture }: Trial, sheet: Page): Promise<void> {
  const seen = (await sheet.locator('.window').boundingBox())!, { mouse } = sheet, scrolled = (): Promise<readonly [number, number]> => sheet.evaluate(() => { const { scrollLeft, scrollTop } = document.querySelector('.window')!; return [Math.round(scrollLeft), Math.round(scrollTop)] as const; });
  const right = seen.x + seen.width, bottom = seen.y + seen.height;
  for (const [edge, x, y, which] of [['lower', 300, bottom + 8, 1], ['right', right - 1, 300, 0]] as const) {
    await sheet.evaluate(() => { document.querySelector('.window')!.scrollTo(0, 0); });
    await sheet.waitForTimeout(200);
    await mouse.move(200, 200);
    await mouse.down();
    await mouse.move(x, y, { steps: 4 });
    await sheet.waitForTimeout(1500);
    const there = (await scrolled())[which];
    await sheet.waitForTimeout(500);
    const further = (await scrolled())[which];
    check(`${name}: held past the ${edge} edge the sheet goes on`, further > there && there > 150, [there, further]);
    if (which) {
      await picture(sheet, 'sheet-held');
      await mouse.move(200, 300, { steps: 4 });
      await sheet.waitForTimeout(200);
      const [, back] = await scrolled();
      await sheet.waitForTimeout(400);
      check(`${name}: and stands still when it is back`, (await scrolled())[1] === back);
    }
    await mouse.up();
  }
  await sheet.evaluate(() => { document.querySelector('.window')!.scrollTo(0, 0); });
}
